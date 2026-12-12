/**
 * 客户端渲染上传校验与幂等落库（从 `render-lease.ts` 拆出以控制单文件规模）。
 *
 * 职责：校验客户端上传帧回执/字节/任务身份，落媒体与 revision 资产列，单次迁移 `validated` 终态；
 * 重复提交返回既有 manifest（幂等重放），版本不一致/任务已取消时拒绝。
 *
 * 边界：不做 HTTP/鉴权/领取/派发；不做租约到期扫描（见 `render-lease.ts`）。
 * 依赖方向：依赖共享协议、`render-lease-config` 错误、租约仓储与媒体端口；主协调器运行时
 * 单方向依赖本文件，本文件仅以 `import type` 引用主协调器依赖类型。
 *
 * 关键不变量：
 * - 上传字节只用于校验与落盘，不回传给客户端；内容哈希/尺寸/视图必须与任务期望一致；
 * - `validated` 只允许从 `claimed` 迁移一次，并发提交返回同一 manifest 且不重复落盘；
 * - 客户端完成写 `rendered_by=client`，媒体 meta 记录 renderedBy/renderMs/版本。
 */
import {
  CLAY_RENDER_CLIENT_MAX_FRAME_BYTES,
  CLAY_RENDER_VERSION_MANIFEST,
  decodeClayRenderUploadFrame,
  expectedClayViewSize,
  requiredClayViews,
  type ClayRenderClientView,
  type ClayRenderCompleteResponse,
  type ClayRenderUploadReceipt,
} from '@guiwei/shared/schemas/clay-render-client';
import type { SqlExecutor } from '../../db/query.js';
import type { FileRow } from '../media/types.js';
import { sha256Hex } from './clay-render-protocol.js';
import { ClayRenderLeaseError } from './render-lease-config.js';
import type { ClayRenderLeaseDeps } from './render-lease.js';
import {
  markTaskServerFallback,
  markTaskValidated,
  requeueRenderTask,
  selectRenderTask,
  selectRenderTaskForUpdate,
  setRenderClientBusy,
  type ClayRenderTaskRow,
} from './render-lease-repository.js';

/** 客户端渲染器版本前缀（服务端拒绝冒充服务端 renderer 的产物）。 */
export const CLAY_CLIENT_RENDERER_PREFIX = 'clay-client/';

/** 上传校验通过后的落盘资产。 */
export interface ClientUploadAssetPlan {
  readonly view: ClayRenderClientView;
  readonly width: number;
  readonly height: number;
  readonly sha256: string;
  readonly buffer: Buffer;
}

/** 任务 JSONB 视图数组收窄。 */
function viewsOf(task: ClayRenderTaskRow): readonly ClayRenderClientView[] {
  const views = Array.isArray(task.views) ? task.views.filter((view): view is string => typeof view === 'string') : [];
  if (views.length > 0) return views as readonly ClayRenderClientView[];
  return requiredClayViews(task.purpose);
}

/**
 * 校验客户端上传（不落盘；纯函数便于单测）。
 *
 * @param input 回执、图片字节与任务行。
 * @returns 通过时按回执顺序的落盘清单。
 * @throws {ClayRenderLeaseError} `CLAY_RENDER_UPLOAD_INVALID`（含具体失败项）。
 */
export function validateClientRenderUpload(input: {
  readonly receipt: ClayRenderUploadReceipt;
  readonly buffers: readonly Uint8Array[];
  readonly task: ClayRenderTaskRow;
}): readonly ClientUploadAssetPlan[] {
  const { receipt, buffers, task } = input;
  const fail = (detail: string, meta: Readonly<Record<string, unknown>> = {}): never => {
    throw new ClayRenderLeaseError('CLAY_RENDER_UPLOAD_INVALID', `客户端渲染产物校验失败：${detail}`, meta);
  };
  if (receipt.taskId !== task.id) fail('taskId 不匹配');
  if (receipt.purpose !== task.purpose) fail('purpose 不匹配');
  if (receipt.irHash !== task.ir_hash) fail('irHash 与任务不一致');
  if (task.render_key !== null && receipt.renderKey !== task.render_key) fail('renderKey 与任务不一致');
  if (receipt.viewSetVersion !== task.view_set_version) fail('viewSetVersion 与任务不一致');
  if (!receipt.rendererVersion.startsWith(CLAY_CLIENT_RENDERER_PREFIX)) {
    fail('rendererVersion 不是客户端渲染器版本（拒绝服务端产物冒充）', {
      expectedPrefix: CLAY_CLIENT_RENDERER_PREFIX,
    });
  }
  if (receipt.images.length !== buffers.length) fail('图片数量与回执不一致');
  const expectedViews = viewsOf(task);
  const seen = new Set<string>();
  const plans: ClientUploadAssetPlan[] = [];
  let totalBytes = 0;
  for (const [index, meta] of receipt.images.entries()) {
    const rawBuffer = buffers[index];
    if (rawBuffer === undefined) fail(`缺少图片字节：${meta.view}`);
    const buffer = rawBuffer as Uint8Array;
    if (seen.has(meta.view)) fail(`重复视图：${meta.view}`);
    seen.add(meta.view);
    if (!expectedViews.includes(meta.view)) fail(`非期望视图：${meta.view}`);
    const expected = expectedClayViewSize(meta.view);
    if (meta.width !== expected.width || meta.height !== expected.height) {
      fail(`尺寸不符：${meta.view} 期望 ${expected.width}×${expected.height}`, {
        view: meta.view,
        width: meta.width,
        height: meta.height,
      });
    }
    if (meta.mime !== 'image/webp') fail(`MIME 非 image/webp：${meta.view}`);
    if (meta.length !== buffer.byteLength) fail(`长度不符：${meta.view}`, { view: meta.view });
    totalBytes += buffer.byteLength;
    const actualSha = sha256Hex(Buffer.from(buffer));
    if (actualSha !== meta.sha256) fail(`内容哈希不符：${meta.view}`, { view: meta.view });
    plans.push({
      view: meta.view,
      width: meta.width,
      height: meta.height,
      sha256: actualSha,
      buffer: Buffer.from(buffer),
    });
  }
  const missing = expectedViews.filter((view) => !seen.has(view));
  if (missing.length > 0) fail(`缺少视图：${missing.join(',')}`, { missing });
  if (totalBytes > CLAY_RENDER_CLIENT_MAX_FRAME_BYTES) fail('上传图片总大小超限');
  return plans;
}


/** 任务资产 manifest（result JSONB）。 */
export interface TaskAssetManifest {
  readonly images: ReadonlyArray<{
    readonly view: ClayRenderClientView;
    readonly fileId: string;
    readonly width: number;
    readonly height: number;
    readonly sha256: string;
  }>;
  readonly rendererVersion: string;
  readonly viewSetVersion?: string;
  readonly renderedBy?: 'client' | 'server';
  readonly renderMs?: number;
  readonly versions?: Readonly<Record<string, unknown>>;
}

/** 解析任务 result（损坏时返回 null，不伪造成功）。 */
export function readTaskManifest(value: unknown): TaskAssetManifest | null {
  if (typeof value !== 'object' || value === null) return null;
  const record = value as Record<string, unknown>;
  const images = record['images'];
  if (!Array.isArray(images)) return null;
  const parsed = images.flatMap((entry) => {
    if (typeof entry !== 'object' || entry === null) return [];
    const image = entry as Record<string, unknown>;
    if (
      typeof image['view'] !== 'string' ||
      typeof image['fileId'] !== 'string' ||
      typeof image['width'] !== 'number' ||
      typeof image['height'] !== 'number' ||
      typeof image['sha256'] !== 'string'
    ) {
      return [];
    }
    return [
      {
        view: image['view'] as ClayRenderClientView,
        fileId: image['fileId'],
        width: image['width'],
        height: image['height'],
        sha256: image['sha256'],
      },
    ];
  });
  return {
    images: parsed,
    rendererVersion: typeof record['rendererVersion'] === 'string' ? record['rendererVersion'] : '',
    ...(typeof record['viewSetVersion'] === 'string' ? { viewSetVersion: record['viewSetVersion'] } : {}),
    ...(record['renderedBy'] === 'client' || record['renderedBy'] === 'server'
      ? { renderedBy: record['renderedBy'] }
      : {}),
    ...(typeof record['renderMs'] === 'number' ? { renderMs: record['renderMs'] } : {}),
  };
}

/** 上传校验通过后的落盘计划（begin 阶段返回）。 */
export interface ClientUploadPlan {
  readonly task: ClayRenderTaskRow;
  readonly receipt: ClayRenderUploadReceipt;
  readonly assets: readonly ClientUploadAssetPlan[];
}

/**
 * 结算失败/过期的租约：未超最大尝试 → 重排；超限 → 服务端兜底。
 */
async function settleFailedClaim(
  deps: ClayRenderLeaseDeps,
  executor: SqlExecutor,
  task: ClayRenderTaskRow,
  error: Readonly<Record<string, unknown>>,
): Promise<void> {
  const now = (deps.now ?? (() => new Date()))();
  if (task.claimed_by !== null) {
    await setRenderClientBusy(executor, { clientId: task.claimed_by, busy: false, now });
  }
  if (task.attempts >= task.max_attempts) {
    await markTaskServerFallback(executor, { taskId: task.id, error, now });
    deps.logger?.warn({ taskId: task.id, attempts: task.attempts, code: error['code'] }, '客户端渲染任务转服务端兜底');
    return;
  }
  await requeueRenderTask(executor, { taskId: task.id, error, now });
}

/**
 * 开始上传：校验租约/回执/图片（不落盘）。
 *
 * @returns 落盘计划；任务已 validated 时返回既有结果（幂等重放）。
 */
export async function beginClientUpload(
  deps: ClayRenderLeaseDeps,
  executor: SqlExecutor,
  input: { readonly clientId: string; readonly familyId: string; readonly taskId: string; readonly frameBytes: Uint8Array },
): Promise<{ readonly replayed: ClayRenderCompleteResponse } | { readonly plan: ClientUploadPlan }> {
  const task = await selectRenderTaskForUpdate(executor, input.taskId);
  if (task === null || task.family_id !== input.familyId) {
    throw new ClayRenderLeaseError('CLAY_RENDER_TASK_NOT_FOUND', '渲染任务不存在', {}, 404);
  }
  if (task.state === 'validated') {
    const manifest = readTaskManifest(task.result);
    return {
      replayed: {
        taskId: task.id,
        state: 'validated',
        images: manifest === null ? [] : manifest.images.map((image) => ({ ...image })),
        replayed: true,
      },
    };
  }
  if (task.state === 'canceled' || task.state === 'server_fallback') {
    const now = (deps.now ?? (() => new Date()))();
    if (task.claimed_by !== null) {
      await setRenderClientBusy(executor, { clientId: task.claimed_by, busy: false, now });
    }
    throw new ClayRenderLeaseError(
      'CLAY_RENDER_TASK_CANCELED',
      task.state === 'server_fallback' ? '任务已转服务端兜底，客户端结果不再接受' : '任务已取消',
      { needReload: false, state: task.state },
      409,
    );
  }
  if (task.state !== 'claimed') {
    throw new ClayRenderLeaseError('CLAY_RENDER_TASK_CONFLICT', `任务状态不可上传：${task.state}`, {}, 409);
  }
  if (task.claimed_by !== input.clientId) {
    throw new ClayRenderLeaseError('CLAY_RENDER_LEASE_MISMATCH', '任务不属于该客户端', {}, 409);
  }
  const now = (deps.now ?? (() => new Date()))();
  if (task.lease_expires_at !== null && task.lease_expires_at <= now) {
    await settleFailedClaim(deps, executor, task, {
      code: 'CLAY_RENDER_LEASE_EXPIRED',
      message: '租约已过期，服务端重新排队/兜底',
    });
    throw new ClayRenderLeaseError('CLAY_RENDER_LEASE_EXPIRED', '租约已过期', {}, 409);
  }
  if (task.deadline_at !== null && task.deadline_at <= now) {
    await settleFailedClaim(deps, executor, task, {
      code: 'CLAY_RENDER_DEADLINE_EXCEEDED',
      message: '任务截止时间已过，服务端兜底',
    });
    throw new ClayRenderLeaseError('CLAY_RENDER_LEASE_EXPIRED', '任务截止时间已过', {}, 409);
  }
  let decoded: ReturnType<typeof decodeClayRenderUploadFrame>;
  try {
    decoded = decodeClayRenderUploadFrame(input.frameBytes);
  } catch (error: unknown) {
    await settleFailedClaim(deps, executor, task, {
      code: 'CLAY_RENDER_UPLOAD_INVALID',
      message: error instanceof Error ? error.message : '上传帧非法',
    });
    throw new ClayRenderLeaseError('CLAY_RENDER_UPLOAD_INVALID', '上传帧非法', { reason: String(error) });
  }
  if (decoded.receipt.leaseToken !== task.lease_token) {
    throw new ClayRenderLeaseError('CLAY_RENDER_LEASE_MISMATCH', '租约令牌不匹配', {}, 409);
  }
  if (
    decoded.receipt.rendererVersion !== CLAY_RENDER_VERSION_MANIFEST.rendererVersion ||
    decoded.receipt.viewSetVersion !== CLAY_RENDER_VERSION_MANIFEST.viewSetVersion
  ) {
    // 版本不一致不是可重试的渲染失败：直接转服务端兜底并让客户端刷新，避免同一旧客户端反复领取。
    await settleFailedClaim(deps, executor, task, {
      code: 'CLAY_RENDER_VERSION_MISMATCH',
      message: '客户端版本与服务端期望不一致',
    });
    await markTaskServerFallback(executor, {
      taskId: task.id,
      error: { code: 'CLAY_RENDER_VERSION_MISMATCH', message: '客户端版本与服务端期望不一致' },
      reason: 'version_mismatch',
      now,
    });
    throw new ClayRenderLeaseError(
      'CLAY_RENDER_VERSION_MISMATCH',
      '渲染客户端版本与服务端期望不一致，页面需要刷新',
      {
        needReload: true,
        expected: CLAY_RENDER_VERSION_MANIFEST,
        received: {
          rendererVersion: decoded.receipt.rendererVersion,
          viewSetVersion: decoded.receipt.viewSetVersion,
        },
      },
      409,
    );
  }
  try {
    const assets = validateClientRenderUpload({
      receipt: decoded.receipt,
      buffers: decoded.buffers,
      task,
    });
    return { plan: { task, receipt: decoded.receipt, assets } };
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : '上传校验失败';
    await settleFailedClaim(deps, executor, task, { code: 'CLAY_RENDER_UPLOAD_INVALID', message });
    throw error;
  }
}

/** 提交上传：媒体落盘 + revision 资产绑定 + 任务 validated（幂等终态）。 */
export async function commitClientUpload(
  deps: ClayRenderLeaseDeps,
  executor: SqlExecutor,
  plan: ClientUploadPlan,
): Promise<ClayRenderCompleteResponse> {
  const now = (deps.now ?? (() => new Date()))();
  const { receipt, assets } = plan;
  // 幂等/单次 settle：提交事务内重新加锁读取任务；并发提交只有一个能完成终态迁移。
  const task = await selectRenderTaskForUpdate(executor, plan.task.id);
  if (task === null) {
    throw new ClayRenderLeaseError('CLAY_RENDER_TASK_NOT_FOUND', '渲染任务不存在', {}, 404);
  }
  if (task.state === 'validated') {
    const manifest = readTaskManifest(task.result);
    return {
      taskId: task.id,
      state: 'validated',
      images: manifest === null ? [] : manifest.images.map((image) => ({ ...image })),
      replayed: true,
    };
  }
  if (task.state !== 'claimed') {
    throw new ClayRenderLeaseError(
      'CLAY_RENDER_TASK_CANCELED',
      '任务已取消或转服务端兜底，客户端结果不再接受',
      { needReload: false, state: task.state },
      409,
    );
  }
  const images: Array<{
    view: ClayRenderClientView;
    fileId: string;
    width: number;
    height: number;
    sha256: string;
  }> = [];
  const derivativeKey = task.render_key ?? task.ir_hash;
  for (const asset of assets) {
    const staged = await deps.derivatives.stage(asset.buffer, { width: asset.width, height: asset.height });
    const file: FileRow = await deps.derivatives.persist(executor, staged, {
      familyId: task.family_id,
      kind: asset.view === 'thumb' ? 'model_thumb' : 'model_preview',
      mime: 'image/webp',
      source: 'render_client',
      meta: {
        view: asset.view,
        purpose: task.purpose,
        kind: task.kind,
        derivativeKey,
        renderKey: task.render_key,
        irHash: task.ir_hash,
        viewSetVersion: receipt.viewSetVersion,
        rendererVersion: receipt.rendererVersion,
        renderedBy: 'client',
        ...(receipt.renderMs === undefined ? {} : { renderMs: receipt.renderMs }),
        modelId: task.model_id,
        revision: task.revision,
        runId: task.run_id,
        taskId: task.id,
        width: asset.width,
        height: asset.height,
        sha256: asset.sha256,
      },
    });
    if (task.revision !== null) {
      await deps.store.ensureFileRef(executor, { fileId: file.id, modelId: task.model_id, revision: task.revision });
    }
    images.push({ view: asset.view, fileId: file.id, width: asset.width, height: asset.height, sha256: asset.sha256 });
  }
  if (task.purpose === 'model_render') {
    if (task.revision === null) {
      throw new ClayRenderLeaseError('CLAY_RENDER_UPLOAD_INVALID', '模型渲染任务缺少 revision', {}, 422);
    }
    const thumb = images.find((image) => image.view === 'thumb');
    const previews = (['front', 'right', 'back', 'left'] as const).map((view) =>
      images.find((image) => image.view === view),
    );
    if (thumb === undefined || previews.some((image) => image === undefined)) {
      throw new ClayRenderLeaseError('CLAY_RENDER_UPLOAD_INVALID', '模型渲染资产不完整', {}, 422);
    }
    await deps.store.updateRevisionAssets(executor, task.model_id, task.revision, {
      renderKey: task.render_key ?? derivativeKey,
      thumbFileId: thumb.fileId,
      previewFileIds: previews.map((image) => (image as { fileId: string }).fileId),
    });
  }
  const manifest: TaskAssetManifest = {
    images,
    rendererVersion: receipt.rendererVersion,
    viewSetVersion: receipt.viewSetVersion,
    renderedBy: 'client',
    ...(receipt.renderMs === undefined ? {} : { renderMs: receipt.renderMs }),
  };
  const settled = await markTaskValidated(executor, {
    taskId: task.id,
    result: manifest,
    now,
    renderedBy: 'client',
  });
  if (!settled) {
    // 并发提交/兜底已先到终态：读取既有 manifest 幂等返回，不再重复审计。
    const current = await selectRenderTask(executor, task.id);
    const existing = current === null ? null : readTaskManifest(current.result);
    return {
      taskId: task.id,
      state: current?.state ?? 'validated',
      images: existing === null ? [] : existing.images.map((image) => ({ ...image })),
      replayed: true,
    };
  }
  if (task.claimed_by !== null) {
    await setRenderClientBusy(executor, { clientId: task.claimed_by, busy: false, now });
  }
  await deps.store.audit(executor, {
    familyId: task.family_id,
    action: task.purpose === 'model_render' ? 'clay.render.client.completed' : 'clay.render.client.authoring_completed',
    modelId: task.model_id,
    revision: task.revision ?? 0,
    requestId: null,
    summary: {
      taskId: task.id,
      purpose: task.purpose,
      kind: task.kind,
      runId: task.run_id,
      renderedBy: 'client',
      rendererVersion: receipt.rendererVersion,
      viewSetVersion: receipt.viewSetVersion,
      ...(receipt.renderMs === undefined ? {} : { renderMs: receipt.renderMs }),
      views: images.map((image) => image.view),
      renderKey: task.render_key,
    },
  });
  deps.logger?.info(
    { taskId: task.id, purpose: task.purpose, kind: task.kind, images: images.length, renderedBy: 'client' },
    '客户端渲染产物已校验并落库',
  );
  return { taskId: task.id, state: 'validated', images, replayed: false };
}

