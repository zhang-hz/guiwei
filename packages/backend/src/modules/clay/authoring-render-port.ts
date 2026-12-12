/**
 * Authoring 渲染端口生产实现：`ClayRenderPort` → `ClayRenderClient` + 媒体派生资产（`files` 行）。
 *
 * 职责：把 authoring 工具的渲染请求（hero/technical 自检）落到媒体存储，并返回 fileId 给
 * 生成管线（随后由 `attachAssets` 绑定 revision 资产列）；同一派生键/同内容的既有文件复用，
 * 不重复落盘。
 *
 * 权威设计：`implementation/06-generation-ai.md` §5/§6（authoring 自检与审查证据）、
 * `implementation/04-render-and-client.md` §7（资产规格/缓存键）、`implementation/02-data-and-api.md` §6.2/§8。
 *
 * 约束：
 * - 本文件只写「新文件」：不改 authoring 端口契约（`authoring/ports.ts`）与 render-job；两者共用
 *   `ClayRenderClient` / `MediaDerivativeService`，但用途不同（authoring 预览 vs `clay.render` 正式资产）；
 * - 渲染网络调用在事务外；`files` 行写入在 `uow.runSystem` 短事务内（媒体模块不直接暴露事务）；
 * - 不写 revision 资产列（由 generation-adapters 的 `attachAssets` 在生成成功事务内统一绑定）；
 * - 失败统一抛 `ClayAuthoringError`（可读中文 + retryable），由 generation-job 映射 `MODEL_GENERATION_FAILED`。
 */
import type { SqlExecutor } from '../../db/query.js';
import type { SystemTx, UnitOfWork, UoWOptions } from '../../db/uow.js';
import type { AppLogger } from '../../observability/logger.js';
import type { MediaDerivativeService, StagedDerivative } from '../media/derivative-assets.js';
import type { FileRow } from '../media/types.js';
import {
  CLAY_AUTHORING_VIEWS,
  ClayAuthoringError,
  type ClayAuthoringView,
  type ClayRenderImage,
  type ClayRenderPort,
  type ClayRenderRequest,
  type ClayRenderResult,
} from './authoring/index.js';
import {
  ClayRenderClientError,
  type ClayIrLike,
  type ClayRenderClient,
  type ClayRenderImage as RendererImage,
} from './render-client.js';

/** authoring 渲染端口依赖。 */
export interface AuthoringRenderPortDeps {
  /** 渲染服务 HTTP 客户端（`RENDERER_URL` 配置）。 */
  readonly client: Pick<ClayRenderClient, 'render'>;
  /** 媒体派生资产服务（stage/persist/findByDerivativeKey）。 */
  readonly derivatives: Pick<MediaDerivativeService, 'stage' | 'persist' | 'findByDerivativeKey'>;
  /** 单元工作（系统作用域事务；媒体 `files` 表写入）。 */
  readonly uow: Pick<UnitOfWork, 'runSystem'>;
  /** 任务所属家庭；系统目录生成时为 null。 */
  readonly familyId: string | null;
  /** 模型 id（资产 meta/审计）。 */
  readonly modelId: string;
  /** revision 号（资产 meta/审计）。 */
  readonly revision: number;
  /** 生产 Run id（资产 meta/审计）。 */
  readonly runId: string;
  /** 日志器（渲染/落盘失败诊断；不含源码正文）。 */
  readonly logger?: AppLogger;
  /** 事务关联 id（缺省 `clay.render.authoring:<modelId>:<revision>:<runId>`）。 */
  readonly requestId?: string;
}

/** 一次渲染中需要落盘的图片（requested view 或服务端派生的 thumb）。 */
interface PersistTarget {
  readonly view: ClayAuthoringView | 'thumb';
  readonly image: RendererImage;
  readonly kind: 'model_thumb' | 'model_preview';
}

/** 允许的 background 取值（记录到资产 meta；渲染服务按视图决定实际背景）。 */
const BACKGROUNDS: ReadonlySet<string> = new Set(['opaque', 'transparent']);

/** 校验请求（视图/背景/purpose）。 */
function assertRenderRequest(request: ClayRenderRequest): readonly ClayAuthoringView[] {
  if (!Array.isArray(request.views) || request.views.length === 0) {
    throw new ClayAuthoringError('CLAY_RENDER_REQUEST_INVALID', '渲染请求 views 不能为空', { retryable: false });
  }
  const allowed = new Set<string>(CLAY_AUTHORING_VIEWS);
  for (const view of request.views) {
    if (!allowed.has(view)) {
      throw new ClayAuthoringError('CLAY_RENDER_REQUEST_INVALID', `渲染请求包含未知视图：${String(view)}`, {
        retryable: false,
        details: { view },
      });
    }
  }
  if (request.background !== undefined && !BACKGROUNDS.has(request.background)) {
    throw new ClayAuthoringError('CLAY_RENDER_REQUEST_INVALID', '渲染请求 background 必须是 opaque/transparent', {
      retryable: false,
      details: { background: request.background },
    });
  }
  return request.views;
}

/** 渲染客户端错误 → authoring 领域错误（retryable 沿用渲染客户端分类）。 */
function mapRenderFailure(error: unknown, viewCount: number): ClayAuthoringError {
  if (error instanceof ClayAuthoringError) return error;
  if (error instanceof ClayRenderClientError) {
    return new ClayAuthoringError('CLAY_RENDER_FAILED', `渲染服务失败（${error.code}）：${error.message}`, {
      retryable: error.retryable,
      details: {
        code: error.code,
        status: error.status,
        requestId: error.requestId,
        views: viewCount,
      },
    });
  }
  const message = error instanceof Error ? error.message : String(error);
  return new ClayAuthoringError('CLAY_RENDER_FAILED', `渲染/落盘失败：${message}`, {
    retryable: true,
    details: { views: viewCount },
  });
}

/** 读取资产 meta 的视图名。 */
function metaView(file: FileRow): string | null {
  const view = file.meta['view'];
  return typeof view === 'string' ? view : null;
}

/** 内容寻址 sha 十六进制。 */
function fileSha(file: FileRow): string {
  return file.sha256.toString('hex');
}

/**
 * 创建 authoring 渲染端口（每个生成任务/调用会话构造一次；不可跨家庭复用）。
 *
 * @param deps 渲染客户端、媒体派生、UoW 与任务作用域信息。
 * @returns `ClayRenderPort` 实现（供 authoring 工具与生成管线注入）。
 */
export function createAuthoringRenderPort(deps: AuthoringRenderPortDeps): ClayRenderPort {
  const requestId = deps.requestId ?? `clay.render.authoring:${deps.modelId}:${deps.revision}:${deps.runId}`;
  const transactionOptions: UoWOptions = { requestId, statementTimeoutMs: 3_000 };

  /** 系统作用域事务内写媒体文件行。 */
  async function persistImages(
    targets: readonly PersistTarget[],
    staged: ReadonlyMap<string, StagedDerivative>,
    derivativeKey: string,
    purpose: string,
    versions: {
      readonly rendererVersion?: string;
      readonly presetVersion?: string;
      readonly viewSetVersion?: string;
    },
    background: string | undefined,
  ): Promise<Map<string, string>> {
    const ids = new Map<string, string>();
    await deps.uow.runSystem(transactionOptions, async (tx: SystemTx) => {
      for (const target of targets) {
        const stagedItem = staged.get(target.view);
        if (stagedItem === undefined) continue;
        const meta: Readonly<Record<string, unknown>> = {
          view: target.view,
          purpose,
          renderedBy: 'server',
          background: background ?? (target.view === 'hero' ? 'opaque' : 'transparent'),
          derivativeKey,
          modelId: deps.modelId,
          revision: deps.revision,
          runId: deps.runId,
          width: target.image.width,
          height: target.image.height,
          sha256: target.image.sha256,
          ...(versions.rendererVersion === undefined ? {} : { rendererVersion: versions.rendererVersion }),
          ...(versions.presetVersion === undefined ? {} : { presetVersion: versions.presetVersion }),
          ...(versions.viewSetVersion === undefined ? {} : { viewSetVersion: versions.viewSetVersion }),
        };
        const file = await deps.derivatives.persist(tx as unknown as SqlExecutor, stagedItem, {
          familyId: deps.familyId,
          kind: target.kind,
          mime: 'image/webp',
          source: 'worker',
          meta,
        });
        ids.set(target.view, file.id);
      }
    });
    return ids;
  }

  return {
    async render(request: ClayRenderRequest): Promise<ClayRenderResult> {
      const startedAt = Date.now();
      const views = assertRenderRequest(request);
      let rendered: Awaited<ReturnType<ClayRenderClient['render']>>;
      try {
        rendered = await deps.client.render(request.ir as unknown as ClayIrLike, {
          purpose: request.purpose,
          views,
          ...(request.overrides === undefined ? {} : { overrides: request.overrides }),
          ...(request.signal === undefined ? {} : { signal: request.signal }),
        });
      } catch (error: unknown) {
        const mapped = mapRenderFailure(error, views.length);
        deps.logger?.warn(
          { modelId: deps.modelId, revision: deps.revision, runId: deps.runId, code: mapped.code, retryable: mapped.retryable, durationMs: Date.now() - startedAt },
          'authoring 渲染失败',
        );
        throw mapped;
      }

      // 请求视图必须齐全；hero 请求时服务端会附带 thumb（用于派生缩略图，结果不返回 thumb）。
      const byName = new Map<string, RendererImage>();
      for (const image of rendered.images) byName.set(image.name, image);
      const missing = views.filter((view) => !byName.has(view));
      if (missing.length > 0) {
        throw new ClayAuthoringError('CLAY_RENDER_FAILED', `渲染结果缺少视角：${missing.join(',')}`, {
          retryable: true,
          details: { missing, expected: views },
        });
      }
      const thumb = byName.get('thumb');
      const targets: PersistTarget[] = views.map((view) => ({
        view,
        image: byName.get(view) as RendererImage,
        kind: 'model_preview',
      }));
      if (thumb !== undefined) {
        targets.push({ view: 'thumb', image: thumb, kind: 'model_thumb' });
      }

      // 同 derivativeKey/同内容复用既有文件（authoring 预览可能多次渲染同一 IR）。
      let existing: readonly FileRow[] = [];
      if (rendered.derivativeKey.length > 0) {
        try {
          existing = await deps.uow.runSystem(transactionOptions, (tx) =>
            deps.derivatives.findByDerivativeKey(tx, deps.familyId, rendered.derivativeKey),
          );
        } catch (error: unknown) {
          deps.logger?.warn(
            { modelId: deps.modelId, revision: deps.revision, err: error instanceof Error ? error.message : String(error), durationMs: Date.now() - startedAt },
            'authoring 渲染资产查重失败（继续重新落盘）',
          );
          existing = [];
        }
      }
      const reusable = new Map<string, string>();
      for (const file of existing) {
        const view = metaView(file);
        if (view === null) continue;
        // 内容寻址判等：同派生键下同 sha 才可复用（避免 opaque/transparent 同视角串用）。
        const match = targets.find((target) => target.view === view && target.image.sha256 === fileSha(file));
        if (match !== undefined && !reusable.has(view)) {
          reusable.set(view, file.id);
        }
      }

      const toPersist = targets.filter((target) => !reusable.has(target.view));
      const staged = new Map<string, StagedDerivative>();
      try {
        for (const target of toPersist) {
          staged.set(
            target.view,
            await deps.derivatives.stage(target.image.buffer, {
              width: target.image.width,
              height: target.image.height,
            }),
          );
        }
      } catch (error: unknown) {
        const mapped = mapRenderFailure(error, views.length);
        deps.logger?.warn(
          { modelId: deps.modelId, revision: deps.revision, runId: deps.runId, code: mapped.code, durationMs: Date.now() - startedAt },
          'authoring 渲染资产落盘失败',
        );
        throw mapped;
      }
      let persistedIds = new Map<string, string>();
      if (staged.size > 0) {
        try {
          persistedIds = await persistImages(
            toPersist,
            staged,
            rendered.derivativeKey,
            request.purpose,
            {
              rendererVersion: rendered.receipt.versions.rendererVersion,
              presetVersion: rendered.receipt.versions.presetVersion,
              viewSetVersion: rendered.receipt.versions.viewSetVersion,
            },
            request.background,
          );
        } catch (error: unknown) {
          const mapped = mapRenderFailure(error, views.length);
          deps.logger?.warn(
            { modelId: deps.modelId, revision: deps.revision, runId: deps.runId, code: mapped.code, durationMs: Date.now() - startedAt },
            'authoring 渲染资产入库失败',
          );
          throw mapped;
        }
      }

      const images: ClayRenderImage[] = views.map((view) => {
        const image = byName.get(view) as RendererImage;
        const fileId = reusable.get(view) ?? persistedIds.get(view);
        if (fileId === undefined) {
          throw new ClayAuthoringError('CLAY_RENDER_FAILED', `渲染资产未生成：${view}`, {
            retryable: true,
            details: { view },
          });
        }
        return {
          view,
          fileId,
          width: image.width,
          height: image.height,
          sha256: image.sha256,
        };
      });
      deps.logger?.debug(
        {
          modelId: deps.modelId,
          revision: deps.revision,
          runId: deps.runId,
          views,
          persisted: persistedIds.size,
          reused: reusable.size,
          renderMs: rendered.receipt.renderMs,
          durationMs: Date.now() - startedAt,
          renderedBy: 'server',
        },
        'authoring 渲染完成',
      );
      return {
        images,
        derivativeKey: rendered.derivativeKey,
        renderedBy: 'server',
        renderMs: rendered.receipt.renderMs,
        versions: {
          rendererVersion: rendered.receipt.versions.rendererVersion,
          presetVersion: rendered.receipt.versions.presetVersion,
          viewSetVersion: rendered.receipt.versions.viewSetVersion,
          kitVersion: rendered.receipt.versions.kitVersion,
          irVersion: rendered.receipt.versions.irVersion,
        },
      };
    },
  };
}
