/**
 * Clay 渲染任务编排（`clay.render`）：revision IR → `apps/renderer` → 媒体资产 → revision 资产列。
 *
 * 职责：
 * 1. 从 job payload `{modelId, revision, force?, overrides?, deadlineMs?}` 读取 revision/IR 文档
 *    （`ClayRevisionService#getMany/getDocument`，经注入端口）；
 * 2. 调 `ClayRenderClient` 渲染 hero+thumb+4 技术视角（`purpose='model_render'`）；
 * 3. 把 6 张图经 media 派生服务落盘/建行（`files` 内容寻址、`file_refs` 引用保护），
 *    `meta` 含 width/height/sha256/derivativeKey/view 等；再更新 revision 的
 *    `render_key/thumb_file_id/preview_file_ids` 并写审计；
 * 4. 幂等：同 `derivativeKey` 已有完整资产时直接复用（不重复渲染/落盘），`force` 忽略复用；
 * 5. 失败分类：`ClayRenderClientError`/媒体/领域错误 → `JobExecutionError`（retryable 决定任务重试或死信）。
 *
 * 权威文档：`implementation/10-i2-integration-plan.md` §3.3/§4（渲染幂等与媒体端口）、
 * `implementation/04-render-and-client.md` §7（资产规格/缓存键）、`implementation/02-data-and-api.md` §6.2/§8（owner/file_refs）。
 *
 * 约束：
 * - 渲染在事务外（网络/子进程），媒体写行与 revision 更新在同一短事务；
 * - 本文件只做 Clay 渲染任务；旧模型域 render-service 已随 I3 硬切删除；
 * - media 模块当前 `attach` 尚无 `owner_revision` 参数（迁移 0016 未落盘），默认 store 先以
 *   `file_refs(owner_type='clay_model_revision', owner_revision)` 显式 SQL 兼容；
 *   迁移与 media 端口落地后应改用 media 服务（见 `render-job-store.ts` 的 TODO）。
 */

import type { ClayIR, ClayRevisionDocument } from '@guiwei/shared';
import type { JobType } from '@guiwei/shared';

import type { SqlExecutor } from '../../db/query.js';
import { JobExecutionError } from '../../jobs/errors.js';
import type { FileRow } from '../media/types.js';
import {
  canonicalJson,
  computeDerivativeKey,
  computeRenderKey,
  sha256Hex,
  type ClayRenderImage,
  type ClayRenderOverrides,
  type ClayRenderResult,
  type ClayRenderViewId,
} from './render-client.js';
import {
  CLAY_RENDER_THUMB_MAX_BYTES,
  mapClayRenderError,
  matchRenderAssets,
  readClayRenderJobPayload,
  type MatchedAssets,
} from './render-job-store.js';
import type { ClayRevisionRow } from './types.js';

export * from './render-job-store.js';

/**
 * `clay.render` 任务类型（共享 `JobType` 枚举尚未加入 `clay.*` 时用窄化强制；与生成任务同一约定）。
 *
 * @remarks 共享枚举补齐后应改为直接引用 `JobType`。
 */
export const CLAY_RENDER_JOB_TYPE = 'clay.render' as unknown as JobType;

/** 渲染任务请求的 5 个视角（服务端 hero 存在时附带 thumb）。 */
export const CLAY_RENDER_JOB_VIEWS: readonly ClayRenderViewId[] = ['hero', 'front', 'right', 'back', 'left'];

/** revision 的 preview_file_ids 顺序（4 技术视角；hero 大图单独保留在资产 meta）。 */
export const CLAY_RENDER_PREVIEW_VIEWS: readonly ClayRenderViewId[] = ['front', 'right', 'back', 'left'];

/** 渲染任务 payload（`jobs.payload`；只放 ID 与最小参数）。 */
export interface ClayRenderJobPayload {
  /** 模型 ID。 */
  readonly modelId: string;
  /** revision 号。 */
  readonly revision: number;
  /** 强制重渲（忽略 derivativeKey 复用）。 */
  readonly force?: boolean;
  /** 渲染覆盖参数（物品换色/缩放/朝向；模型默认渲染不传）。 */
  readonly overrides?: ClayRenderOverrides;
  /** 单次渲染总预算（毫秒；缺省渲染客户端配置）。 */
  readonly deadlineMs?: number;
}

/** 任务输入（由 worker handler 从 `JobHandlerContext` 映射）。 */
export interface ClayRenderJobInput {
  /** 任务 payload（未信任，函数内校验）。 */
  readonly payload: unknown;
  /** 任务所属家庭；系统任务为 null。 */
  readonly familyId: string | null;
  /** 任务 ID（审计/日志）。 */
  readonly jobId?: string;
  /** 取消信号（透传给渲染客户端总预算/取消）。 */
  readonly signal?: AbortSignal;
  /** 阶段进度（0–100；缺省不上报）。 */
  readonly progress?: (percent: number, stage: string) => Promise<void>;
}

/** 单张资产结果。 */
export interface ClayRenderJobImage {
  /** 视角（thumb/hero/front/right/back/left）。 */
  readonly view: 'thumb' | ClayRenderViewId;
  /** `files.id`。 */
  readonly fileId: string;
  /** 宽（像素）。 */
  readonly width: number;
  /** 高（像素）。 */
  readonly height: number;
  /** 内容 sha256（小写十六进制）。 */
  readonly sha256: string;
}

/** 渲染任务结果（写入 jobs done 事件摘要）。 */
export interface ClayRenderJobResult {
  readonly modelId: string;
  readonly revision: number;
  /** 渲染内容键。 */
  readonly renderKey: string;
  /** 派生资产键。 */
  readonly derivativeKey: string;
  /** revision.thumb_file_id。 */
  readonly thumbFileId: string;
  /** revision.preview_file_ids（front/right/back/left 顺序）。 */
  readonly previewFileIds: readonly string[];
  /** hero 1024 资产（不在 revision 列；供预览/证据复用）。 */
  readonly heroFileId: string | null;
  /** 是否复用既有资产（未重新渲染/落盘）。 */
  readonly reused: boolean;
  /** 渲染器版本（回执）。 */
  readonly rendererVersion: string;
  /** 视图集版本（回执）。 */
  readonly viewSetVersion: string;
  /** 渲染平台（回执）。 */
  readonly platform: string;
  /** 渲染耗时（复用时为 0）。 */
  readonly renderMs: number;
  /** 6 张资产。 */
  readonly images: readonly ClayRenderJobImage[];
  /** revision 资产列是否本次写入。 */
  readonly assetsUpdated: boolean;
  /** 实际渲染来源（服务端 renderer；客户端任务完成写 client）。 */
  readonly renderedBy?: 'client' | 'server';
}

/** 渲染器身份（用于渲染前算 derivativeKey 做幂等复用）。 */
export interface ClayRenderIdentity {
  readonly rendererVersion: string;
  readonly platform: string;
  readonly presetVersion: string;
  readonly viewSetVersion: string;
}

/** 渲染调用选项（端口层，避免依赖 render-client 的具体参数类型）。 */
export interface ClayRenderCallOptions {
  readonly purpose: 'model_render';
  readonly views: readonly ClayRenderViewId[];
  readonly overrides?: ClayRenderOverrides;
  readonly deadlineMs?: number;
}

/** revision 读取端口（生产=ClayRevisionService；测试=假实现）。 */
export interface ClayRenderJobRevisions {
  /** 读 IR 文档（IR/paletteRemap/versions/stats）。 */
  getDocument(tx: SqlExecutor, modelId: string, revision: number): Promise<ClayRevisionDocument>;
  /** 按键批量读 revision 行（含资产列/哈希/版本）。 */
  getMany(
    tx: SqlExecutor,
    keys: readonly { readonly modelId: string; readonly revision: number }[],
  ): Promise<readonly ClayRevisionRow[]>;
}

/** 渲染器端口（生产=ClayRenderClient 适配器；测试=假实现）。 */
export interface ClayRenderJobRenderer {
  /** 渲染 IR（失败抛 `ClayRenderClientError`）。 */
  render(ir: ClayIR, options: ClayRenderCallOptions): Promise<ClayRenderResult>;
  /** 渲染器身份（用于渲染前幂等查重；缺省则仅渲染后查重）。 */
  resolveIdentity?(): Promise<ClayRenderIdentity>;
}

/** 媒体派生端口（生产=MediaDerivativeService；测试=假实现）。 */
export interface ClayRenderJobDerivatives {
  /** 按派生键查既有资产（同归属）。 */
  findByDerivativeKey(
    executor: SqlExecutor,
    familyId: string | null,
    derivativeKey: string,
  ): Promise<readonly FileRow[]>;
  /** 事务外落盘（内容寻址）。 */
  stage(buffer: Buffer, dimensions: { readonly width: number; readonly height: number }): Promise<{
    readonly storageKey: string;
    readonly sha256Hex: string;
    readonly sizeBytes: number;
    readonly width: number;
    readonly height: number;
  }>;
  /** 事务内建行（同内容复用既有行）。 */
  persist(
    tx: SqlExecutor,
    staged: {
      readonly storageKey: string;
      readonly sha256Hex: string;
      readonly sizeBytes: number;
      readonly width: number;
      readonly height: number;
    },
    input: {
      readonly familyId: string | null;
      readonly kind: 'model_thumb' | 'model_preview';
      readonly mime: string;
      readonly meta: Readonly<Record<string, unknown>>;
      readonly source: string;
    },
  ): Promise<FileRow>;
}

/** revision 资产写入端口（生产=repository+audit；测试=内存假实现）。 */
export interface ClayRenderJobStore {
  /** 更新 revision 派生列（render_key/thumb_file_id/preview_file_ids）。 */
  updateRevisionAssets(
    tx: SqlExecutor,
    modelId: string,
    revision: number,
    patch: {
      readonly renderKey: string;
      readonly thumbFileId: string;
      readonly previewFileIds: readonly string[];
    },
  ): Promise<void>;
  /** 登记 `file_refs`（owner_type='clay_model_revision'，owner_revision=revision）。 */
  ensureFileRef(
    tx: SqlExecutor,
    input: { readonly fileId: string; readonly modelId: string; readonly revision: number },
  ): Promise<void>;
  /** 写审计（成功/复用/失败）。 */
  audit(
    tx: SqlExecutor,
    input: {
      readonly familyId: string | null;
      readonly action: string;
      readonly modelId: string;
      readonly revision: number;
      readonly requestId: string | null;
      readonly summary: Readonly<Record<string, unknown>>;
    },
  ): Promise<void>;
}

/** 渲染任务依赖（全部可注入；worker 组合根装配生产实现）。 */
export interface ClayRenderJobDeps {
  readonly revisions: ClayRenderJobRevisions;
  readonly renderer: ClayRenderJobRenderer;
  readonly derivatives: ClayRenderJobDerivatives;
  readonly store: ClayRenderJobStore;
  /** 短事务运行器（读 revision / 媒体落库/revision 更新）。 */
  run<T>(work: (tx: SqlExecutor) => Promise<T>): Promise<T>;
}

/** 判断任务是否已取消（signal 为外部状态，用函数隔离 TS 的控制流收窄）。 */
function isCanceled(input: ClayRenderJobInput): boolean {
  return input.signal?.aborted === true;
}

/** 解析视角集合：按名称索引图片，缺视角抛不可重试错误。 */
function indexImages(images: readonly ClayRenderImage[]): ReadonlyMap<string, ClayRenderImage> {
  const map = new Map<string, ClayRenderImage>();
  for (const image of images) {
    map.set(image.name, image);
  }
  const missing = CLAY_RENDER_JOB_VIEWS.filter((view) => !map.has(view));
  if (missing.length > 0) {
    throw new JobExecutionError({
      code: 'CLAY_RENDER_ASSET_MISSING',
      message: `渲染结果缺少视角：${missing.join(',')}`,
      retryable: false,
      stage: 'render',
    });
  }
  const thumb = map.get('thumb');
  if (thumb === undefined) {
    throw new JobExecutionError({
      code: 'CLAY_RENDER_ASSET_MISSING',
      message: '渲染结果缺少 thumb（服务端应由 hero 派生）',
      retryable: false,
      stage: 'render',
    });
  }
  return map;
}

/** 校验 revision 行存在且可用。 */
function requireRevisionRow(row: ClayRevisionRow | undefined, payload: ClayRenderJobPayload): ClayRevisionRow {
  if (row === undefined) {
    throw new JobExecutionError({
      code: 'CLAY_REVISION_NOT_FOUND',
      message: `revision 不存在：${payload.modelId}@${payload.revision}`,
      retryable: false,
      stage: 'load_revision',
    });
  }
  if (row.status !== 'available') {
    throw new JobExecutionError({
      code: 'CLAY_REVISION_UNAVAILABLE',
      message: `revision 状态不可渲染：${row.status}`,
      retryable: false,
      stage: 'load_revision',
    });
  }
  return row;
}

/** 渲染前按身份预计算键。 */
function computeExpectedKeys(input: {
  readonly row: ClayRevisionRow;
  readonly ir: ClayIR;
  readonly identity: ClayRenderIdentity;
}): { readonly renderKey: string; readonly derivativeKey: string } {
  const irHash = input.row.ir_hash.toString('hex');
  const paletteHash = sha256Hex(canonicalJson(input.ir.palette));
  const renderKey = computeRenderKey({
    irHash,
    irVersion: input.row.clay_ir_version,
    kitVersion: input.row.kit_version,
    presetVersion: input.identity.presetVersion,
    paletteHash,
  });
  const derivativeKey = computeDerivativeKey({
    renderKey,
    viewSetVersion: input.identity.viewSetVersion,
    rendererVersion: input.identity.rendererVersion,
    platform: input.identity.platform,
  });
  return { renderKey, derivativeKey };
}

/** 读取 meta 字符串。 */
function readMetaString(file: FileRow, key: string): string | null {
  const value = file.meta[key];
  return typeof value === 'string' && value.length > 0 ? value : null;
}

/** 把既有资产集的结果组装为任务结果。 */
function buildResultFromAssets(input: {
  readonly payload: ClayRenderJobPayload;
  readonly matched: MatchedAssets;
  readonly identity: ClayRenderIdentity | null;
  readonly render: ClayRenderResult | null;
  readonly assetsUpdated: boolean;
}): ClayRenderJobResult {
  const { matched, render, identity, payload } = input;
  const imageOf = (view: 'thumb' | ClayRenderViewId, file: FileRow): ClayRenderJobImage => ({
    view,
    fileId: file.id,
    width: file.width ?? 0,
    height: file.height ?? 0,
    sha256: file.sha256.toString('hex'),
  });
  const heroImage = matched.hero === null ? null : imageOf('hero', matched.hero);
  const previewImages = matched.previews.map((file, index) =>
    imageOf(CLAY_RENDER_PREVIEW_VIEWS[index] as ClayRenderViewId, file),
  );
  const thumbImage = imageOf('thumb', matched.thumb);
  const renderKey = render?.renderKey ?? readMetaString(matched.thumb, 'renderKey') ?? '';
  const derivativeKey = render?.derivativeKey ?? readMetaString(matched.thumb, 'derivativeKey') ?? '';
  return {
    modelId: payload.modelId,
    revision: payload.revision,
    renderKey,
    derivativeKey,
    thumbFileId: matched.thumb.id,
    previewFileIds: matched.previews.map((file) => file.id),
    heroFileId: matched.hero?.id ?? null,
    reused: render === null,
    rendererVersion: render?.receipt.versions.rendererVersion ?? identity?.rendererVersion ?? '',
    viewSetVersion: render?.receipt.versions.viewSetVersion ?? identity?.viewSetVersion ?? '',
    platform: render?.receipt.platform ?? identity?.platform ?? '',
    renderMs: render?.receipt.renderMs ?? 0,
    images: [thumbImage, ...(heroImage === null ? [] : [heroImage]), ...previewImages],
    assetsUpdated: input.assetsUpdated,
  };
}

/** 安全执行失败审计（审计失败不掩盖原始错误）。 */
async function auditFailure(
  deps: ClayRenderJobDeps,
  input: ClayRenderJobInput,
  payload: ClayRenderJobPayload,
  error: JobExecutionError,
): Promise<void> {
  try {
    await deps.run(async (tx) => {
      await deps.store.audit(tx, {
        familyId: input.familyId,
        action: 'clay.render.failed',
        modelId: payload.modelId,
        revision: payload.revision,
        requestId: input.jobId ?? null,
        summary: { code: error.code, message: error.message, retryable: error.retryable, stage: error.stage },
      });
    });
  } catch {
    // 审计失败不改变任务失败分类（原始错误优先）。
  }
}

/** 在事务内绑定既有资产（补 file_refs + 更新 revision 列）。 */
async function bindMatchedAssets(
  tx: SqlExecutor,
  deps: ClayRenderJobDeps,
  payload: ClayRenderJobPayload,
  matched: MatchedAssets,
  renderKey: string,
): Promise<void> {
  const files = [matched.thumb, ...(matched.hero === null ? [] : [matched.hero]), ...matched.previews];
  for (const file of files) {
    await deps.store.ensureFileRef(tx, {
      fileId: file.id,
      modelId: payload.modelId,
      revision: payload.revision,
    });
  }
  await deps.store.updateRevisionAssets(tx, payload.modelId, payload.revision, {
    renderKey: readMetaString(matched.thumb, 'renderKey') ?? renderKey,
    thumbFileId: matched.thumb.id,
    previewFileIds: matched.previews.map((file) => file.id),
  });
}

/** 构造落盘选择（thumb/hero/4 技术视角）。 */
function selectPersistImages(
  images: ReadonlyMap<string, ClayRenderImage>,
): ReadonlyArray<{
  readonly view: 'thumb' | ClayRenderViewId;
  readonly image: ClayRenderImage;
  readonly kind: 'model_thumb' | 'model_preview';
}> {
  const thumb = images.get('thumb');
  const hero = images.get('hero');
  if (thumb === undefined || hero === undefined) {
    throw new JobExecutionError({
      code: 'CLAY_RENDER_ASSET_MISSING',
      message: '渲染结果缺少 thumb/hero',
      retryable: false,
      stage: 'render',
    });
  }
  const selected: Array<{
    view: 'thumb' | ClayRenderViewId;
    image: ClayRenderImage;
    kind: 'model_thumb' | 'model_preview';
  }> = [
    { view: 'thumb', image: thumb, kind: 'model_thumb' },
    { view: 'hero', image: hero, kind: 'model_preview' },
  ];
  for (const view of CLAY_RENDER_PREVIEW_VIEWS) {
    const image = images.get(view);
    if (image === undefined) {
      throw new JobExecutionError({
        code: 'CLAY_RENDER_ASSET_MISSING',
        message: `渲染结果缺少视角：${view}`,
        retryable: false,
        stage: 'render',
      });
    }
    selected.push({ view, image, kind: 'model_preview' });
  }
  return selected;
}

/**
 * 执行一次 `clay.render` 任务（幂等、可重试分类、审计）。
 *
 * @param deps 注入依赖（revision 读、渲染客户端、媒体派生、资产写入、事务运行器）。
 * @param input 任务输入（payload/familyId/取消信号/进度）。
 * @returns 任务结果（资产 ID/键/渲染回执摘要）。
 * @throws {JobExecutionError} payload 非法/revision 不可用/渲染/媒体/超限失败（retryable 已分类）。
 */
export async function executeClayRenderJob(
  deps: ClayRenderJobDeps,
  input: ClayRenderJobInput,
): Promise<ClayRenderJobResult> {
  const payload = readClayRenderJobPayload(input.payload);
  const progress = input.progress;
  await progress?.(5, 'load_revision');
  if (isCanceled(input)) {
    throw new JobExecutionError({
      code: 'CLAY_RENDER_CANCELED',
      message: '渲染任务已取消',
      retryable: false,
      stage: 'load_revision',
    });
  }
  let loaded: { readonly row: ClayRevisionRow; readonly document: ClayRevisionDocument };
  try {
    loaded = await deps.run(async (tx) => {
      const rows = await deps.revisions.getMany(tx, [{ modelId: payload.modelId, revision: payload.revision }]);
      const row = requireRevisionRow(rows[0], payload);
      const document = await deps.revisions.getDocument(tx, payload.modelId, payload.revision);
      return { row, document };
    });
  } catch (error: unknown) {
    throw mapClayRenderError(error);
  }
  // 渲染器身份（可选；不可用时跳过渲染前复用，仍保留渲染后复用）。
  let identity: ClayRenderIdentity | null = null;
  try {
    identity = (await deps.renderer.resolveIdentity?.()) ?? null;
  } catch {
    identity = null;
  }
  if (identity !== null && payload.force !== true) {
    const expected = computeExpectedKeys({ row: loaded.row, ir: loaded.document.ir, identity });
    const existing = await deps.run((tx) =>
      deps.derivatives.findByDerivativeKey(tx, input.familyId, expected.derivativeKey),
    );
    const matched = matchRenderAssets(existing);
    if (matched !== null) {
      await deps.run(async (tx) => {
        await bindMatchedAssets(tx, deps, payload, matched, expected.renderKey);
        await deps.store.audit(tx, {
          familyId: input.familyId,
          action: 'clay.render.reused',
          modelId: payload.modelId,
          revision: payload.revision,
          requestId: input.jobId ?? null,
          summary: {
            derivativeKey: expected.derivativeKey,
            renderKey: expected.renderKey,
            identity,
            files: [matched.thumb.id, ...matched.previews.map((file) => file.id)],
          },
        });
      });
      await progress?.(100, 'done');
      return buildResultFromAssets({ payload, matched, identity, render: null, assetsUpdated: true });
    }
  }
  await progress?.(20, 'render');
  if (isCanceled(input)) {
    throw new JobExecutionError({
      code: 'CLAY_RENDER_CANCELED',
      message: '渲染任务已取消',
      retryable: false,
      stage: 'render',
    });
  }
  let rendered: ClayRenderResult;
  try {
    rendered = await deps.renderer.render(loaded.document.ir, {
      purpose: 'model_render',
      views: CLAY_RENDER_JOB_VIEWS,
      ...(payload.overrides === undefined ? {} : { overrides: payload.overrides }),
      ...(payload.deadlineMs === undefined ? {} : { deadlineMs: payload.deadlineMs }),
    });
  } catch (error: unknown) {
    const mapped = mapClayRenderError(error);
    await auditFailure(deps, input, payload, mapped);
    throw mapped;
  }
  const images = indexImages(rendered.images);
  const thumb = images.get('thumb');
  if (thumb !== undefined && thumb.buffer.byteLength > CLAY_RENDER_THUMB_MAX_BYTES) {
    const mapped = new JobExecutionError({
      code: 'RENDER_ASSET_TOO_LARGE',
      message: `缩略图 ${thumb.buffer.byteLength}B 超过 ${CLAY_RENDER_THUMB_MAX_BYTES}B（不降质，转人工）`,
      retryable: false,
      stage: 'render',
    });
    await auditFailure(deps, input, payload, mapped);
    throw mapped;
  }
  // 渲染后复用：并发任务可能已写入同 derivativeKey 资产（避免重复落盘）。
  if (payload.force !== true) {
    const existing = await deps.run((tx) =>
      deps.derivatives.findByDerivativeKey(tx, input.familyId, rendered.derivativeKey),
    );
    const matched = matchRenderAssets(existing);
    if (matched !== null) {
      await deps.run(async (tx) => {
        await bindMatchedAssets(tx, deps, payload, matched, rendered.renderKey);
        await deps.store.audit(tx, {
          familyId: input.familyId,
          action: 'clay.render.reused',
          modelId: payload.modelId,
          revision: payload.revision,
          requestId: input.jobId ?? null,
          summary: {
            derivativeKey: rendered.derivativeKey,
            renderKey: rendered.renderKey,
            rendererVersion: rendered.receipt.versions.rendererVersion,
          },
        });
      });
      await progress?.(100, 'done');
      return buildResultFromAssets({ payload, matched, identity, render: null, assetsUpdated: true });
    }
  }
  await progress?.(60, 'stage');
  const selected = selectPersistImages(images);
  const staged: Array<{
    readonly view: 'thumb' | ClayRenderViewId;
    readonly image: ClayRenderImage;
    readonly kind: 'model_thumb' | 'model_preview';
    readonly staged: {
      readonly storageKey: string;
      readonly sha256Hex: string;
      readonly sizeBytes: number;
      readonly width: number;
      readonly height: number;
    };
  }> = [];
  try {
    for (const item of selected) {
      staged.push({
        ...item,
        staged: await deps.derivatives.stage(item.image.buffer, {
          width: item.image.width,
          height: item.image.height,
        }),
      });
    }
  } catch (error: unknown) {
    const mapped = mapClayRenderError(error);
    await auditFailure(deps, input, payload, mapped);
    throw mapped;
  }
  await progress?.(80, 'persist');
  const assets = await deps.run(async (tx) => {
    const persisted: Array<{ readonly view: 'thumb' | ClayRenderViewId; readonly file: FileRow }> = [];
    const metaBase = {
      derivativeKey: rendered.derivativeKey,
      renderKey: rendered.renderKey,
      modelId: payload.modelId,
      revision: payload.revision,
      rendererVersion: rendered.receipt.versions.rendererVersion,
      viewSetVersion: rendered.receipt.versions.viewSetVersion,
      platform: rendered.receipt.platform,
      presetVersion: rendered.receipt.versions.presetVersion,
      purpose: 'model_render',
      renderedBy: 'server',
      force: payload.force === true,
      paletteRemap: loaded.document.paletteRemap,
    };
    for (const item of staged) {
      const meta: Readonly<Record<string, unknown>> = {
        ...metaBase,
        view: item.view,
        width: item.image.width,
        height: item.image.height,
        sha256: item.image.sha256,
      };
      const file = await deps.derivatives.persist(tx, item.staged, {
        familyId: input.familyId,
        kind: item.kind,
        mime: 'image/webp',
        source: 'worker',
        meta,
      });
      await deps.store.ensureFileRef(tx, {
        fileId: file.id,
        modelId: payload.modelId,
        revision: payload.revision,
      });
      persisted.push({ view: item.view, file });
    }
    const thumbFile = persisted.find((entry) => entry.view === 'thumb');
    if (thumbFile === undefined) {
      throw new JobExecutionError({
        code: 'CLAY_RENDER_ASSET_MISSING',
        message: '未生成缩略图资产',
        retryable: false,
        stage: 'persist',
      });
    }
    const previewFiles = CLAY_RENDER_PREVIEW_VIEWS.map((view) =>
      persisted.find((entry) => entry.view === view),
    );
    if (previewFiles.some((entry) => entry === undefined)) {
      throw new JobExecutionError({
        code: 'CLAY_RENDER_ASSET_MISSING',
        message: '未生成完整技术视角资产',
        retryable: false,
        stage: 'persist',
      });
    }
    const previewFileIds = previewFiles.map((entry) => (entry as { file: FileRow }).file.id);
    await deps.store.updateRevisionAssets(tx, payload.modelId, payload.revision, {
      renderKey: rendered.renderKey,
      thumbFileId: thumbFile.file.id,
      previewFileIds,
    });
    await deps.store.audit(tx, {
      familyId: input.familyId,
      action: 'clay.render.completed',
      modelId: payload.modelId,
      revision: payload.revision,
      requestId: input.jobId ?? null,
      summary: {
        derivativeKey: rendered.derivativeKey,
        renderKey: rendered.renderKey,
        renderedBy: 'server',
        rendererVersion: rendered.receipt.versions.rendererVersion,
        viewSetVersion: rendered.receipt.versions.viewSetVersion,
        platform: rendered.receipt.platform,
        renderMs: rendered.receipt.renderMs,
        force: payload.force === true,
        files: persisted.map((entry) => ({
          view: entry.view,
          fileId: entry.file.id,
          width: entry.file.width,
          height: entry.file.height,
          sha256: entry.file.sha256.toString('hex'),
        })),
      },
    });
    return persisted;
  });
  const thumbFile = assets.find((entry) => entry.view === 'thumb') as { readonly file: FileRow };
  const heroFile = assets.find((entry) => entry.view === 'hero') ?? null;
  const previewFiles = CLAY_RENDER_PREVIEW_VIEWS.map(
    (view) => assets.find((entry) => entry.view === view) as { readonly file: FileRow },
  );
  await progress?.(100, 'done');
  return {
    modelId: payload.modelId,
    revision: payload.revision,
    renderKey: rendered.renderKey,
    derivativeKey: rendered.derivativeKey,
    thumbFileId: thumbFile.file.id,
    previewFileIds: previewFiles.map((entry) => entry.file.id),
    heroFileId: heroFile?.file.id ?? null,
    reused: false,
    renderedBy: 'server',
    rendererVersion: rendered.receipt.versions.rendererVersion,
    viewSetVersion: rendered.receipt.versions.viewSetVersion,
    platform: rendered.receipt.platform,
    renderMs: rendered.receipt.renderMs,
    images: [
      {
        view: 'thumb',
        fileId: thumbFile.file.id,
        width: thumbFile.file.width ?? 0,
        height: thumbFile.file.height ?? 0,
        sha256: thumbFile.file.sha256.toString('hex'),
      },
      ...(heroFile === null
        ? []
        : [
            {
              view: 'hero' as const,
              fileId: heroFile.file.id,
              width: heroFile.file.width ?? 0,
              height: heroFile.file.height ?? 0,
              sha256: heroFile.file.sha256.toString('hex'),
            },
          ]),
      ...previewFiles.map((entry, index) => ({
        view: CLAY_RENDER_PREVIEW_VIEWS[index] as ClayRenderViewId,
        fileId: entry.file.id,
        width: entry.file.width ?? 0,
        height: entry.file.height ?? 0,
        sha256: entry.file.sha256.toString('hex'),
      })),
    ],
    assetsUpdated: true,
  };
}
