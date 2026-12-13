/**
 * Clay 渲染任务支撑：payload 校验、资产匹配、错误映射、媒体/revison 写入端口默认实现与生产适配器。
 *
 * 从 `render-job.ts` 拆出（单文件 ≤800 行约束）：本文件只放可独立测试的纯函数/装配工厂，
 * 不包含任务主流程（主流程在 `render-job.ts#executeClayRenderJob`）。
 *
 * 约束：
 * - `file_refs` 默认实现为过渡直写（media 模块尚未支持 `owner_revision`）；迁移 0016 与 media 端口
 *   落地后应改为调用 media 服务（见 `createClayRenderJobStore` TODO）；
 * - 单测通过注入 fake 端口，不触达本文件默认实现（默认实现仅在组合根使用）。
 */

import { JobExecutionError } from '../../jobs/errors.js';
import type { MediaDerivativeService } from '../media/derivative-assets.js';
import type { FileRow } from '../media/types.js';
import { insertClayAudit } from './audit.js';
import { isClayDomainError } from './errors.js';
import {
  ClayRenderClientError,
  type ClayIrLike,
  type ClayRenderClient,
  type ClayRenderOverrides,
} from './render-client.js';
import type {
  ClayRenderIdentity,
  ClayRenderJobDeps,
  ClayRenderJobPayload,
  ClayRenderJobRenderer,
  ClayRenderJobRevisions,
  ClayRenderJobStore,
} from './render-job.js';
import { updateClayRevisionDerived } from './repository.js';

/** 缩略图字节上限（200KB；超限显式失败转人工，不降质）。 */
export const CLAY_RENDER_THUMB_MAX_BYTES = 200 * 1024;

/** `file_refs.owner_type`（Clay revision 资产归属）。 */
export const CLAY_RENDER_OWNER_TYPE = 'clay_model_revision' as const;

/**
 * 读取并校验 payload（fail-closed，缺字段显式死信）。
 *
 * @param raw 未信任 payload。
 * @returns 校验后的 payload。
 * @throws {JobExecutionError} `CLAY_RENDER_PAYLOAD_INVALID`（不可重试）。
 */
export function readClayRenderJobPayload(raw: unknown): ClayRenderJobPayload {
  const invalid = (detail: string): JobExecutionError =>
    new JobExecutionError({
      code: 'CLAY_RENDER_PAYLOAD_INVALID',
      message: `clay.render payload 非法：${detail}`,
      retryable: false,
      stage: 'payload',
    });
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    throw invalid('必须是对象');
  }
  const record = raw as Record<string, unknown>;
  const modelId = record['modelId'];
  if (typeof modelId !== 'string' || modelId.length === 0) {
    throw invalid('modelId 必须是非空字符串');
  }
  const revision = record['revision'];
  if (typeof revision !== 'number' || !Number.isInteger(revision) || revision < 1) {
    throw invalid('revision 必须是正整数');
  }
  const force = record['force'];
  if (force !== undefined && typeof force !== 'boolean') {
    throw invalid('force 必须是布尔值');
  }
  const deadlineMs = record['deadlineMs'];
  if (
    deadlineMs !== undefined &&
    (typeof deadlineMs !== 'number' || !Number.isFinite(deadlineMs) || deadlineMs <= 0)
  ) {
    throw invalid('deadlineMs 必须是正数');
  }
  const overrides = record['overrides'];
  if (overrides !== undefined) {
    if (typeof overrides !== 'object' || overrides === null || Array.isArray(overrides)) {
      throw invalid('overrides 必须是对象');
    }
    const fields = overrides as Record<string, unknown>;
    if (
      fields['primaryColor'] !== undefined &&
      (typeof fields['primaryColor'] !== 'string' || !/^#[0-9a-fA-F]{6}$/u.test(fields['primaryColor']))
    ) {
      throw invalid('overrides.primaryColor 必须是 #rrggbb');
    }
    for (const key of ['scale', 'rotationY'] as const) {
      const value = fields[key];
      if (value !== undefined && (typeof value !== 'number' || !Number.isFinite(value) || value <= 0)) {
        throw invalid(`overrides.${key} 必须是正数`);
      }
    }
  }
  return {
    modelId,
    revision,
    ...(force === undefined ? {} : { force }),
    ...(deadlineMs === undefined ? {} : { deadlineMs }),
    ...(overrides === undefined ? {} : { overrides: overrides as ClayRenderOverrides }),
  };
}

/** 从 FileRow 的 meta 读取视角名。 */
function fileView(file: FileRow): string | null {
  const view = file.meta['view'];
  return typeof view === 'string' ? view : null;
}

/** 既有资产匹配结果。 */
export interface MatchedAssets {
  readonly thumb: FileRow;
  readonly hero: FileRow | null;
  readonly previews: readonly FileRow[];
}

/**
 * 在既有文件列表中匹配完整资产集（thumb + 4 技术视角；hero 可选）。
 *
 * @param files 按 derivativeKey 查到的文件行。
 * @returns 完整资产集；不完整返回 null（需要重渲/补写）。
 */
export function matchRenderAssets(files: readonly FileRow[]): MatchedAssets | null {
  const byView = new Map<string, FileRow>();
  for (const file of files) {
    const view = fileView(file);
    if (view !== null && !byView.has(view)) {
      byView.set(view, file);
    }
  }
  const thumb = byView.get('thumb');
  if (thumb === undefined || thumb.kind !== 'model_thumb') {
    return null;
  }
  const previews: FileRow[] = [];
  for (const view of ['front', 'right', 'back', 'left'] as const) {
    const file = byView.get(view);
    if (file === undefined) return null;
    previews.push(file);
  }
  const hero = byView.get('hero') ?? null;
  return { thumb, hero, previews };
}

/** 渲染错误 → 任务错误（retryable 决定重试/死信）。 */
export function mapClayRenderError(error: unknown): JobExecutionError {
  if (error instanceof JobExecutionError) return error;
  if (error instanceof ClayRenderClientError) {
    const retryable =
      error.code === 'RENDER_QUEUE_FULL' ||
      error.code === 'RENDER_TIMEOUT' ||
      error.code === 'RENDER_DEADLINE_EXCEEDED' ||
      error.code === 'RENDER_INTERNAL' ||
      error.code === 'RENDER_WEBGL_UNAVAILABLE' ||
      error.code === 'RENDER_NETWORK';
    const requestId = error.requestId === null ? '' : `（requestId=${error.requestId}）`;
    return new JobExecutionError({
      code: error.code,
      message: `渲染失败：${error.message}${requestId}`,
      retryable,
      stage: 'render',
      cause: error,
    });
  }
  if (isClayDomainError(error)) {
    // revision/IR 缺失/损坏等业务前置失败：不可重试，转人工或修复数据后重投。
    return new JobExecutionError({
      code: error.code,
      message: `渲染前置失败：${error.detail}`,
      retryable: false,
      stage: 'load_revision',
      cause: error,
    });
  }
  const message = error instanceof Error ? error.message : String(error);
  return new JobExecutionError({
    code: 'CLAY_RENDER_EXECUTION_FAILED',
    message: `渲染任务执行失败：${message}`,
    retryable: true,
    stage: 'render',
    cause: error,
  });
}

/** 默认 store 实现（repository + audit；file_refs 为过渡直写，待 media 端口）。 */
export function createClayRenderJobStore(): ClayRenderJobStore {
  return {
    async updateRevisionAssets(tx, modelId, revision, patch) {
      await updateClayRevisionDerived(tx, modelId, revision, {
        renderKey: patch.renderKey,
        thumbFileId: patch.thumbFileId,
        previewFileIds: patch.previewFileIds,
      });
    },
    async ensureFileRef(tx, input) {
      // TODO(media I2 slice)：迁移 0016 落地 + FileAccessService.attachRef 支持 ownerRevision 后改走 media 端口。
      await tx.query(
        `INSERT INTO file_refs (file_id, owner_type, owner_id, owner_revision)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (file_id, owner_type, owner_id, owner_revision) DO NOTHING`,
        [input.fileId, CLAY_RENDER_OWNER_TYPE, input.modelId, input.revision],
      );
    },
    async audit(tx, input) {
      await insertClayAudit(tx, {
        familyId: input.familyId,
        actorUserId: null,
        action: input.action,
        entityType: 'clay_model_revision',
        entityId: input.modelId,
        requestId: input.requestId,
        summary: { ...input.summary, revision: input.revision },
      });
    },
  };
}

/** 生产渲染器适配器（ClayRenderClient → 任务端口）。 */
export function createClayRenderJobRenderer(client: ClayRenderClient): ClayRenderJobRenderer {
  return {
    render(ir, options) {
      return client.render(ir as unknown as ClayIrLike, {
        purpose: options.purpose,
        views: options.views,
        ...(options.overrides === undefined ? {} : { overrides: options.overrides }),
        ...(options.deadlineMs === undefined ? {} : { deadlineMs: options.deadlineMs }),
      });
    },
    async resolveIdentity(): Promise<ClayRenderIdentity> {
      const version = await client.version();
      return {
        rendererVersion: version.rendererVersion,
        platform: version.platform,
        presetVersion: version.presetVersion,
        viewSetVersion: version.viewSetVersion,
      };
    },
  };
}

/** 生产依赖装配选项。 */
export interface CreateClayRenderJobDepsOptions {
  readonly revisions: ClayRenderJobRevisions;
  readonly renderer: ClayRenderClient;
  readonly derivatives: MediaDerivativeService;
  readonly store?: ClayRenderJobStore;
}

/**
 * 装配生产依赖（不含事务运行器；worker handler 补 `run`）。
 *
 * @param options 服务实例（revision/渲染客户端/媒体派生）。
 * @returns 任务依赖（store 缺省用 repository/audit 实现）。
 */
export function createClayRenderJobDeps(
  options: CreateClayRenderJobDepsOptions,
): Omit<ClayRenderJobDeps, 'run'> {
  return {
    revisions: options.revisions,
    renderer: createClayRenderJobRenderer(options.renderer),
    derivatives: options.derivatives,
    store: options.store ?? createClayRenderJobStore(),
  };
}
