/**
 * 客户端优先渲染协调器（P0）：渲染客户端租约、任务领取/完成/释放、到期重排、取消与服务端兜底。
 *
 * 职责：
 * 1. 客户端注册/心跳/下线（会话绑定、版本校验、在线租约，不依赖主动退出）；
 * 2. 渲染任务创建（model_render 按 revision 幂等；authoring 按 run+IR 幂等且可无 revision）、
 *    单客户端串行领取（锁定客户端行 + `FOR UPDATE SKIP LOCKED`）；
 * 3. 上传校验（irHash/renderKey/viewSet/rendererVersion/MIME/尺寸/内容哈希/视图完整性）与单次幂等落库；
 * 4. 租约到期、心跳丢失、客户端退出、上传失败/版本不一致 → 重排或标记 `server_fallback`；
 *    服务端兜底前取消客户端任务，客户端提交返回 `CLAY_RENDER_TASK_CANCELED`；
 * 5. 灰度开关（`CLAY_CLIENT_RENDER_ENABLED`/kill switch + 家庭 allowlist）与等待结果轮询（worker authoring 用）。
 *
 * 权威设计：`docs/progress/clay-client-model-system-design.md` §5；迁移 `0018_clay_render_client_leases.sql`；
 * 协议契约：`@guiwei/shared/schemas/clay-render-client`。
 *
 * 边界：本文件不直接 SQL（走 `render-lease-repository.ts`）；不做 HTTP；媒体落盘经注入端口；
 * 上传校验/幂等落库拆在 `render-lease-upload.ts`，本文件只保留注册/领取/释放/到期/取消编排；
 * 所有变更函数由调用方事务执行器包裹（API/worker 各自 UoW）。
 */
import { randomUUID } from 'node:crypto';

import { CLAY_PRESET_VERSION } from '@guiwei/shared';
import {
  CLAY_CLIENT_VIEW_SET_VERSION,
  CLAY_RENDER_VERSION_MANIFEST,
  expectedClayViewSize,
  requiredClayViews,
  type ClayRenderClientPurpose,
  type ClayRenderClientRegisterRequest,
  type ClayRenderClientRegisterResponse,
  type ClayRenderClientVersionReport,
  type ClayRenderClientView,
  type ClayRenderClaimResponse,
  type ClayRenderClaimTask,
  type ClayRenderHeartbeatRequest,
  type ClayRenderHeartbeatResponse,
  type ClayRenderTaskResult,
} from '@guiwei/shared/schemas/clay-render-client';
import type { SqlExecutor } from '../../db/query.js';
import type { AppLogger } from '../../observability/logger.js';
import { canonicalJson, computeRenderKey, hashClayIr, sha256Hex } from './clay-render-protocol.js';
import type { ClayRenderJobDerivatives, ClayRenderJobStore } from './render-job.js';
import {
  attachFallbackJob,
  claimRenderTask,
  countClaimedTasks,
  countOnlineRenderClients,
  expireStaleRenderClients,
  insertRenderTask,
  ackCanceledTask,
  markRenderClientOffline,
  markTaskServerFallback,
  releaseTasksOfClient,
  renewClientTaskLeases,
  requeueRenderTask,
  selectActiveRenderTask,
  selectClaimedTasksOfClient,
  selectExpiredLeases,
  selectExpiredQueuedTasks,
  selectRenderClient,
  selectRenderClientForUpdate,
  selectRenderTask,
  selectRenderTaskForUpdate,
  setRenderClientBusy,
  touchRenderClient,
  upsertRenderClient,
  type ClayRenderClientRow,
  type ClayRenderTaskRow,
} from './render-lease-repository.js';
import { readTaskManifest } from './render-lease-upload.js';
import type { ClayRevisionService } from './revision-service.js';
import {
  ClayRenderLeaseError,
  type ClayRenderLeaseConfig,
} from './render-lease-config.js';

export * from './render-lease-config.js';

export {
  CLAY_CLIENT_RENDERER_PREFIX,
  beginClientUpload,
  commitClientUpload,
  readTaskManifest,
  validateClientRenderUpload,
} from './render-lease-upload.js';
export type {
  ClientUploadAssetPlan,
  ClientUploadPlan,
  TaskAssetManifest,
} from './render-lease-upload.js';

/**
 * 客户端视图集版本（与 `@guiwei/clay-render` 的 `CLAY_VIEW_SET_VERSION` 对齐；客户端产物必须匹配）。
 *
 * @deprecated 新代码直接从 `@guiwei/shared/schemas/clay-render-client` 导入 `CLAY_CLIENT_VIEW_SET_VERSION`；
 * 此处保留 re-export 兼容既有调用方。
 */
export { CLAY_CLIENT_VIEW_SET_VERSION };

/** 协调器依赖（生产实现由 API/worker 组合根注入；测试用 fakes）。 */
export interface ClayRenderLeaseDeps {
  readonly config: ClayRenderLeaseConfig;
  /** revision 读取/可用性校验（任务创建、领取时下发 IR）。 */
  readonly revisions: Pick<ClayRevisionService, 'assertAvailable' | 'getIr' | 'getMany'>;
  /** 媒体派生（stage 在事务外；persist 在事务内）。 */
  readonly derivatives: Pick<ClayRenderJobDerivatives, 'stage' | 'persist'>;
  /** revision 资产写入/引用/审计（与 render-job 共用实现）。 */
  readonly store: Pick<ClayRenderJobStore, 'updateRevisionAssets' | 'ensureFileRef' | 'audit'>;
  readonly logger?: AppLogger;
  readonly now?: () => Date;
  readonly newId?: () => string;
  readonly newLeaseToken?: () => string;
  readonly sleep?: (ms: number) => Promise<void>;
}

/* -------------------------------------------------------------------------- */
/* 纯校验（可单测）                                                            */
/* -------------------------------------------------------------------------- */

/** 期望视图（按用途）。 */
export function clientTaskViews(purpose: ClayRenderClientPurpose): readonly ClayRenderClientView[] {
  return requiredClayViews(purpose);
}

/** 任务 JSONB 视图数组收窄。 */
function taskViews(task: ClayRenderTaskRow): readonly ClayRenderClientView[] {
  const views = Array.isArray(task.views) ? task.views.filter((view): view is string => typeof view === 'string') : [];
  return views as readonly ClayRenderClientView[];
}

/* -------------------------------------------------------------------------- */
/* 协调器服务                                                                  */
/* -------------------------------------------------------------------------- */

/** 灰度判定（总开关 + kill switch + 家庭 allowlist）。 */
export function isClientRenderEnabled(deps: ClayRenderLeaseDeps, familyId: string): boolean {
  if (!deps.config.enabled || deps.config.killSwitch === true) return false;
  return deps.config.familyAllowlist === null || deps.config.familyAllowlist.has(familyId);
}

/**
 * 比对客户端版本报告与服务端期望清单。
 *
 * @param versions 客户端上报版本；null 表示旧客户端未上报（只按 rendererVersion 精确比对）。
 * @param rendererVersion 客户端渲染器版本（注册体必填）。
 * @returns 不一致字段名列表（空数组表示一致）。
 */
export function collectClientVersionMismatches(
  versions: ClayRenderClientVersionReport | null | undefined,
  rendererVersion: string,
): readonly string[] {
  const mismatches: string[] = [];
  if (rendererVersion !== CLAY_RENDER_VERSION_MANIFEST.rendererVersion) mismatches.push('rendererVersion');
  if (versions === null || versions === undefined) return mismatches;
  for (const key of ['irVersion', 'kitVersion', 'compilerVersion', 'presetVersion', 'rendererVersion', 'threeVersion', 'viewSetVersion'] as const) {
    if (versions[key] !== CLAY_RENDER_VERSION_MANIFEST[key]) mismatches.push(key);
  }
  return mismatches;
}

/** 缺少版本清单/不一致时抛出稳定错误（API 映射 409 + needReload）。 */
function assertClientVersions(rendererVersion: string, versions: ClayRenderClientVersionReport | undefined): void {
  const mismatches = collectClientVersionMismatches(versions, rendererVersion);
  if (mismatches.length === 0) return;
  throw new ClayRenderLeaseError(
    'CLAY_RENDER_VERSION_MISMATCH',
    '渲染客户端版本与服务端期望不一致，页面需要刷新',
    {
      needReload: true,
      mismatches,
      expected: CLAY_RENDER_VERSION_MANIFEST,
      received: versions ?? { rendererVersion },
    },
    409,
  );
}

/** 已注册客户端版本清单与服务端期望比对（服务端升级后心跳要求刷新）。 */
function clientManifestMismatches(client: ClayRenderClientRow): readonly string[] {
  const versions = client.version_manifest as Partial<ClayRenderClientVersionReport>;
  const mismatches: string[] = [];
  for (const key of ['irVersion', 'kitVersion', 'compilerVersion', 'presetVersion', 'rendererVersion', 'threeVersion', 'viewSetVersion'] as const) {
    if (versions[key] !== CLAY_RENDER_VERSION_MANIFEST[key]) mismatches.push(key);
  }
  if (client.renderer_version !== CLAY_RENDER_VERSION_MANIFEST.rendererVersion) mismatches.push('rendererVersion');
  return [...new Set(mismatches)];
}

/** 会话绑定校验（单用户软件仍防止不同登录会话混用同一客户端行）。 */
function assertClientSession(client: ClayRenderClientRow, sessionId: string | undefined): void {
  if (sessionId === undefined || client.session_id === null) return;
  if (client.session_id !== sessionId) {
    throw new ClayRenderLeaseError('CLAY_RENDER_CLIENT_OFFLINE', '渲染客户端不属于当前会话，请重新注册', {}, 403);
  }
}

/** 客户端注册：upsert 在线租约行。 */
export async function registerRenderClient(
  deps: ClayRenderLeaseDeps,
  executor: SqlExecutor,
  input: {
    readonly familyId: string;
    readonly userId: string;
    readonly sessionId?: string;
    readonly request: ClayRenderClientRegisterRequest;
  },
): Promise<{ readonly client: ClayRenderClientRow; readonly response: ClayRenderClientRegisterResponse }> {
  const now = (deps.now ?? (() => new Date()))();
  const enabled = isClientRenderEnabled(deps, input.familyId);
  // 版本必须与服务端完全一致：不一致拒绝注册并让页面一次性刷新（不派发旧客户端任务）。
  assertClientVersions(input.request.rendererVersion, input.request.versions);
  const versions = input.request.versions ?? null;
  const client = await upsertRenderClient(executor, {
    id: (deps.newId ?? randomUUID)(),
    familyId: input.familyId,
    userId: input.userId,
    clientKey: input.request.clientKey,
    rendererVersion: input.request.rendererVersion,
    platform: input.request.platform,
    // 单客户端串行：即使客户端上报更高并发也固定为 1。
    maxConcurrent: 1,
    capabilities: {
      webgl: input.request.webgl,
      webgl2: input.request.webgl2 ?? false,
      views: input.request.views ?? [...clientTaskViews('model_render')],
    },
    sessionId: input.sessionId ?? null,
    visible: input.request.visible ?? true,
    busy: false,
    versionManifest: versions ?? {},
    expiresAt: new Date(now.getTime() + deps.config.heartbeatTtlMs),
    leaseExpiresAt: new Date(now.getTime() + deps.config.heartbeatTtlMs),
    now,
  });
  return {
    client,
    response: {
      clientId: client.id,
      heartbeatTtlMs: deps.config.heartbeatTtlMs,
      leaseTtlMs: deps.config.leaseTtlMs,
      clientRenderEnabled: enabled && input.request.webgl && input.request.webgl2 === true,
      serverTimeMs: now.getTime(),
    },
  };
}

/** 心跳：刷新客户端租约；返回是否要求下线。 */
export async function heartbeatRenderClient(
  deps: ClayRenderLeaseDeps,
  executor: SqlExecutor,
  input: {
    readonly clientId: string;
    readonly familyId: string;
    readonly sessionId?: string;
    readonly request: ClayRenderHeartbeatRequest;
  },
): Promise<ClayRenderHeartbeatResponse> {
  const now = (deps.now ?? (() => new Date()))();
  const client = await selectRenderClient(executor, input.clientId, input.familyId);
  if (client === null) {
    throw new ClayRenderLeaseError('CLAY_RENDER_CLIENT_NOT_FOUND', '渲染客户端不存在', {}, 404);
  }
  assertClientSession(client, input.sessionId);
  const enabled = isClientRenderEnabled(deps, input.familyId);
  const needReload = clientManifestMismatches(client).length > 0;
  const revoke = !enabled || client.state === 'offline' || needReload;
  await touchRenderClient(executor, {
    clientId: client.id,
    now,
    expiresAt: new Date(now.getTime() + deps.config.heartbeatTtlMs),
    state: revoke ? 'draining' : 'online',
    ...(input.request.visible === undefined ? {} : { visible: input.request.visible }),
    ...(input.request.state === undefined ? {} : { busy: input.request.state === 'busy' }),
  });
  // 渲染中 2–5s 心跳必须同时续租在途任务，否则 120s 渲染会被 120s 租约提前判过期。
  await renewClientTaskLeases(executor, {
    clientId: client.id,
    leaseExpiresAt: new Date(now.getTime() + deps.config.leaseTtlMs),
    now,
  });
  const claimed = await selectClaimedTasksOfClient(executor, client.id);
  const canceledTaskIds = claimed
    .filter((task) => task.state === 'server_fallback' || task.state === 'canceled')
    .map((task) => task.id);
  return {
    serverTimeMs: now.getTime(),
    leaseTtlMs: deps.config.leaseTtlMs,
    clientRenderEnabled: enabled && !needReload,
    revoke,
    needReload,
    canceledTaskIds,
  };
}

/**
 * 校验客户端属于当前登录会话（上传/取消确认等无 body 会话信息的端点）。
 *
 * @throws {ClayRenderLeaseError} 客户端不存在（404）或会话不匹配（403）。
 */
export async function assertRenderClientSession(
  executor: SqlExecutor,
  input: { readonly clientId: string; readonly familyId: string; readonly sessionId: string },
): Promise<void> {
  const client = await selectRenderClient(executor, input.clientId, input.familyId);
  if (client === null) {
    throw new ClayRenderLeaseError('CLAY_RENDER_CLIENT_NOT_FOUND', '渲染客户端不存在', {}, 404);
  }
  assertClientSession(client, input.sessionId);
}

/** 客户端主动下线（尽力释放其租约；仍以租约超时为最终兜底）。 */
export async function releaseRenderClient(
  deps: ClayRenderLeaseDeps,
  executor: SqlExecutor,
  input: { readonly clientId: string; readonly familyId: string; readonly sessionId?: string },
): Promise<void> {
  const now = (deps.now ?? (() => new Date()))();
  const client = await selectRenderClient(executor, input.clientId, input.familyId);
  if (client === null) return;
  assertClientSession(client, input.sessionId);
  await markRenderClientOffline(executor, client.id, now);
  await releaseTasksOfClient(executor, { clientId: client.id, now });
}

/** 创建任务结果。 */
export interface CreateRenderTaskResult {
  /** 任务行；null 表示灰度关闭/无在线客户端（调用方走服务端兜底）。 */
  readonly task: ClayRenderTaskRow | null;
  /** 是否命中既有活跃任务（幂等重放）。 */
  readonly replayed: boolean;
}

/** 创建客户端渲染任务输入（authoring 自检可无 revision，直接携带 IR）。 */
export interface CreateClientRenderTaskInput {
  readonly familyId: string;
  readonly userId: string | null;
  readonly modelId: string;
  /** 模型 revision；authoring 候选 revision 落库前为 null。 */
  readonly revision?: number | null;
  /** 生产 Run id（author-check 幂等与审计）。 */
  readonly runId?: string | null;
  readonly purpose: ClayRenderClientPurpose;
  /** 任务种类；缺省按 purpose 映射（authoring→author-check，model_render→final-five）。 */
  readonly kind?: 'author-check' | 'final-five' | 'preview';
  /** 作者自检 IR（只下发 IR，不下发 Source）。 */
  readonly ir?: unknown;
  /** 覆盖视图集合（缺省按 kind/purpose 固定）。 */
  readonly views?: readonly ClayRenderClientView[];
  readonly deadlineMs?: number;
}

/** 默认任务种类。 */
function defaultTaskKind(purpose: ClayRenderClientPurpose): 'author-check' | 'final-five' {
  return purpose === 'authoring_preview' ? 'author-check' : 'final-five';
}

/**
 * 创建客户端渲染任务。
 *
 * - model_render：以 revision 的落库 IR 为准，同 revision+用途活跃任务幂等；
 * - authoring_preview：IR 随任务写入（候选 revision 可能尚未落库），同 run+irHash+kind 幂等；
 * - 灰度关闭/无在线 WebGL2 客户端时返回 task=null，调用方立即走服务端兜底。
 *
 * @param executor 事务执行器。
 * @param input 家庭/模型/revision/IR/用途/视图/截止时间。
 * @returns `{task, replayed}`；无客户端时 task=null。
 * @throws {ClayRenderLeaseError} revision 不存在/版本不一致。
 */
export async function createRenderLeaseTask(
  deps: ClayRenderLeaseDeps,
  executor: SqlExecutor,
  input: CreateClientRenderTaskInput,
): Promise<CreateRenderTaskResult> {
  const now = (deps.now ?? (() => new Date()))();
  if (!isClientRenderEnabled(deps, input.familyId)) {
    return { task: null, replayed: false };
  }
  const online = await countOnlineRenderClients(executor, input.familyId, now);
  if (online === 0) return { task: null, replayed: false };
  const purpose = input.purpose;
  const kind = input.kind ?? defaultTaskKind(purpose);
  const revision = input.revision ?? null;
  const runId = input.runId ?? null;
  const suppliedIr = input.ir;
  const views = [...(input.views ?? clientTaskViews(purpose))];

  if (suppliedIr === undefined && revision === null) {
    throw new ClayRenderLeaseError('CLAY_RENDER_TASK_NOT_FOUND', 'revision 与 IR 至少提供一个', {}, 422);
  }

  let ir: unknown;
  let irHash: string;
  let renderKey: string | null;
  if (suppliedIr !== undefined) {
    ir = suppliedIr;
    irHash = hashClayIr(suppliedIr as Parameters<typeof hashClayIr>[0]);
    const palette = (suppliedIr as { readonly palette?: Readonly<Record<string, string>> }).palette;
    if (palette === undefined) {
      throw new ClayRenderLeaseError('CLAY_RENDER_UPLOAD_INVALID', 'IR 缺少 palette', {}, 422);
    }
    renderKey = computeRenderKey({
      irHash,
      irVersion: CLAY_RENDER_VERSION_MANIFEST.irVersion,
      kitVersion: CLAY_RENDER_VERSION_MANIFEST.kitVersion,
      presetVersion: CLAY_PRESET_VERSION,
      paletteHash: sha256Hex(canonicalJson(palette)),
    });
  } else {
    await deps.revisions.assertAvailable(executor, input.modelId, revision as number);
    const rows = await deps.revisions.getMany(executor, [{ modelId: input.modelId, revision: revision as number }]);
    const row = rows[0];
    if (row === undefined) {
      throw new ClayRenderLeaseError('CLAY_RENDER_TASK_NOT_FOUND', 'revision 不存在', {}, 404);
    }
    ir = await deps.revisions.getIr(executor, input.modelId, revision as number);
    irHash = row.ir_hash.toString('hex');
    renderKey = computeRenderKey({
      irHash,
      irVersion: row.clay_ir_version,
      kitVersion: row.kit_version,
      presetVersion: CLAY_PRESET_VERSION,
      paletteHash: sha256Hex(canonicalJson((ir as { readonly palette: Readonly<Record<string, string>> }).palette)),
    });
  }

  // 幂等：优先命中同一 Run+IR 的 author-check，其次同一 revision+用途。
  const existing = await selectActiveRenderTask(executor, {
    familyId: input.familyId,
    modelId: input.modelId,
    revision,
    purpose,
    ...(runId === null ? {} : { runId }),
    irHash,
    kind,
  });
  if (existing !== null) return { task: existing, replayed: true };

  const deadlineAt = new Date(
    now.getTime() +
      (input.deadlineMs ??
        (purpose === 'authoring_preview' ? deps.config.authoringDeadlineMs : deps.config.modelRenderDeadlineMs)),
  );
  const expected = {
    views,
    sizes: Object.fromEntries(views.map((view) => [view, expectedClayViewSize(view)])),
    format: 'image/webp',
    versions: CLAY_RENDER_VERSION_MANIFEST,
  };
  const inserted = await insertRenderTask(executor, {
    id: (deps.newId ?? randomUUID)(),
    familyId: input.familyId,
    userId: input.userId,
    modelId: input.modelId,
    revision,
    runId,
    kind,
    purpose,
    irHash,
    ir,
    expected,
    renderKey,
    viewSetVersion: CLAY_CLIENT_VIEW_SET_VERSION,
    views,
    deadlineAt,
    maxAttempts: deps.config.maxAttempts,
    now,
  });
  if (inserted !== null) return { task: inserted, replayed: false };
  let active = await selectActiveRenderTask(executor, {
    familyId: input.familyId,
    modelId: input.modelId,
    revision,
    purpose,
    ...(runId === null ? {} : { runId }),
    irHash,
    kind,
  });
  if (active === null) {
    active = await selectActiveRenderTask(executor, {
      familyId: input.familyId,
      modelId: input.modelId,
      revision,
      purpose,
    });
  }
  return { task: active, replayed: true };
}

/**
 * 领取任务（无任务返回 null；单客户端严格串行）。
 *
 * 校验顺序：客户端存在 → 会话绑定 → 灰度/在线 → 版本一致 → 无在途任务（单任务）。
 * 任务 IR 优先取任务行自带快照（authoring 无 revision），否则回落到 revision。
 *
 * @param executor 事务执行器。
 * @param input 客户端/家庭/用途。
 * @returns 领取响应；无任务时 task=null。
 * @throws {ClayRenderLeaseError} 客户端不存在/离线/版本不一致。
 */
export async function claimRenderLeaseTask(
  deps: ClayRenderLeaseDeps,
  executor: SqlExecutor,
  input: {
    readonly clientId: string;
    readonly familyId: string;
    readonly sessionId?: string;
    readonly purpose?: ClayRenderClientPurpose;
  },
): Promise<ClayRenderClaimResponse> {
  const now = (deps.now ?? (() => new Date()))();
  // 锁定客户端行：同一客户端的并发领取在事务内串行，保证「单客户端单任务」。
  const client = await selectRenderClientForUpdate(executor, input.clientId, input.familyId);
  if (client === null) {
    throw new ClayRenderLeaseError('CLAY_RENDER_CLIENT_NOT_FOUND', '渲染客户端不存在', {}, 404);
  }
  assertClientSession(client, input.sessionId);
  if (!isClientRenderEnabled(deps, input.familyId) || client.state !== 'online' || client.expires_at <= now) {
    throw new ClayRenderLeaseError('CLAY_RENDER_CLIENT_OFFLINE', '渲染客户端不在线或灰度已关闭', {}, 403);
  }
  if (!client.visible) {
    throw new ClayRenderLeaseError('CLAY_RENDER_CLIENT_OFFLINE', '渲染客户端页面不可见，暂不派发任务', {}, 403);
  }
  if (client.capabilities['webgl'] !== true || client.capabilities['webgl2'] !== true) {
    throw new ClayRenderLeaseError('CLAY_RENDER_CLIENT_OFFLINE', '渲染客户端不具备 WebGL2 能力', {}, 403);
  }
  const mismatches = clientManifestMismatches(client);
  if (mismatches.length > 0) {
    throw new ClayRenderLeaseError(
      'CLAY_RENDER_VERSION_MISMATCH',
      '渲染客户端版本与服务端期望不一致，页面需要刷新',
      { needReload: true, mismatches },
      409,
    );
  }
  // 单客户端同时只允许一个任务；心跳显示忙碌但无实任务时以数据库为准。
  if ((await countClaimedTasks(executor, client.id)) >= 1) {
    return { task: null, serverTimeMs: now.getTime() };
  }
  const leaseToken = (deps.newLeaseToken ?? (() => randomUUID().replace(/-/gu, '')))();
  const row = await claimRenderTask(executor, {
    familyId: input.familyId,
    purpose: input.purpose ?? null,
    clientId: client.id,
    leaseToken,
    leaseExpiresAt: new Date(now.getTime() + deps.config.leaseTtlMs),
    now,
  });
  if (row === null) return { task: null, serverTimeMs: now.getTime() };
  const ir =
    row.ir !== null && row.ir !== undefined
      ? row.ir
      : await deps.revisions.getIr(executor, row.model_id, row.revision as number);
  const task: ClayRenderClaimTask = {
    taskId: row.id,
    purpose: row.purpose,
    modelId: row.model_id,
    revision: row.revision,
    renderKey: row.render_key,
    irHash: row.ir_hash,
    viewSetVersion: row.view_set_version,
    views: [...taskViews(row)],
    kind: row.kind,
    expectedVersions: CLAY_RENDER_VERSION_MANIFEST,
    ir,
    leaseToken,
    deadlineAtMs: row.deadline_at?.getTime() ?? now.getTime() + deps.config.leaseTtlMs,
    serverTimeMs: now.getTime(),
  };
  await setRenderClientBusy(executor, { clientId: client.id, busy: true, now });
  deps.logger?.info(
    { taskId: row.id, clientId: client.id, purpose: row.purpose, kind: row.kind, attempts: row.attempts },
    '客户端领取渲染任务',
  );
  return { task, serverTimeMs: now.getTime() };
}

/** 客户端释放任务（回到队列；不增加 attempts）。 */
export async function releaseRenderLeaseTask(
  deps: ClayRenderLeaseDeps,
  executor: SqlExecutor,
  input: {
    readonly clientId: string;
    readonly familyId: string;
    readonly taskId: string;
    readonly sessionId?: string;
    readonly reason?: string;
  },
): Promise<void> {
  if (input.sessionId !== undefined) {
    const client = await selectRenderClient(executor, input.clientId, input.familyId);
    if (client !== null) assertClientSession(client, input.sessionId);
  }
  const task = await selectRenderTaskForUpdate(executor, input.taskId);
  if (task === null || task.family_id !== input.familyId) {
    throw new ClayRenderLeaseError('CLAY_RENDER_TASK_NOT_FOUND', '渲染任务不存在', {}, 404);
  }
  if (task.state === 'validated' || task.state === 'server_fallback') return;
  if (task.state !== 'claimed' || task.claimed_by !== input.clientId) {
    throw new ClayRenderLeaseError('CLAY_RENDER_LEASE_MISMATCH', '任务不属于该客户端', {}, 409);
  }
  const now = (deps.now ?? (() => new Date()))();
  await requeueRenderTask(executor, {
    taskId: task.id,
    error: { code: 'CLAY_RENDER_CLIENT_RELEASED', reason: input.reason ?? 'released' },
    now,
  });
  await setRenderClientBusy(executor, { clientId: input.clientId, busy: false, now });
}

/**
 * 客户端确认收到取消/兜底：清除任务占用并结束忙碌状态。
 *
 * @param executor 事务执行器。
 * @param input 客户端/家庭/任务。
 * @returns 是否确认成功（任务不属于该客户端时为 false）。
 */
export async function acknowledgeCanceledRenderTask(
  deps: ClayRenderLeaseDeps,
  executor: SqlExecutor,
  input: { readonly clientId: string; readonly familyId: string; readonly taskId: string; readonly sessionId?: string },
): Promise<boolean> {
  const now = (deps.now ?? (() => new Date()))();
  const client = await selectRenderClient(executor, input.clientId, input.familyId);
  if (client === null) {
    throw new ClayRenderLeaseError('CLAY_RENDER_CLIENT_NOT_FOUND', '渲染客户端不存在', {}, 404);
  }
  assertClientSession(client, input.sessionId);
  await ackCanceledTask(executor, { taskId: input.taskId, clientId: client.id, now });
  await setRenderClientBusy(executor, { clientId: client.id, busy: false, now });
  return true;
}

/** 结算结果。 */
export interface ExpireRenderLeasesResult {
  /** 重排回队列的任务 id。 */
  readonly requeued: readonly string[];
  /** 转服务端兜底的任务（model_render 由调用方入队 clay.render；authoring 由生成链路直接服务端渲染）。 */
  readonly fallback: readonly ClayRenderTaskRow[];
  /** 被置 offline 的过期客户端数。 */
  readonly offlineClients: number;
}

/**
 * 结算过期租约/截止任务（worker 定时器调用；需在系统事务内）。
 *
 * @param executor 事务执行器。
 * @param limit 单次最多处理行数（避免长事务）。
 * @returns 重排/兜底清单。
 */
export async function expireRenderLeases(
  deps: ClayRenderLeaseDeps,
  executor: SqlExecutor,
  limit = 20,
): Promise<ExpireRenderLeasesResult> {
  const now = (deps.now ?? (() => new Date()))();
  const offlineClients = await expireStaleRenderClients(executor, now);
  const requeued: string[] = [];
  const fallback: ClayRenderTaskRow[] = [];
  const settle = async (task: ClayRenderTaskRow, reason: string): Promise<void> => {
    if (task.claimed_by !== null) {
      await setRenderClientBusy(executor, { clientId: task.claimed_by, busy: false, now });
    }
    if (task.attempts >= task.max_attempts) {
      await markTaskServerFallback(executor, {
        taskId: task.id,
        error: { code: 'CLAY_RENDER_LEASE_EXPIRED', message: reason },
        reason: 'lease_expired',
        now,
      });
      fallback.push({ ...task, state: 'server_fallback', rendered_by: 'server', fallback_reason: 'lease_expired' });
      return;
    }
    await requeueRenderTask(executor, {
      taskId: task.id,
      error: { code: 'CLAY_RENDER_LEASE_EXPIRED', message: reason },
      now,
    });
    requeued.push(task.id);
  };
  for (const task of await selectExpiredLeases(executor, { now, limit })) {
    await settle(task, '租约到期未完成');
  }
  for (const task of await selectExpiredQueuedTasks(executor, { now, limit })) {
    await markTaskServerFallback(executor, {
      taskId: task.id,
      error: { code: 'CLAY_RENDER_DEADLINE_EXCEEDED', message: '任务截止时间已过（无客户端领取/等待超时）' },
      reason: 'deadline_exceeded',
      now,
    });
    fallback.push({ ...task, state: 'server_fallback', rendered_by: 'server', fallback_reason: 'deadline_exceeded' });
  }
  return { requeued, fallback, offlineClients };
}

/** 回填兜底 job id。 */
export async function attachRenderFallbackJob(
  deps: ClayRenderLeaseDeps,
  executor: SqlExecutor,
  input: { readonly taskId: string; readonly jobId: string },
): Promise<void> {
  void deps;
  const now = new Date();
  await attachFallbackJob(executor, { taskId: input.taskId, jobId: input.jobId, now });
}

/**
 * 读取任务结果（worker authoring 等待/诊断）。
 *
 * 客户端完成时从结果 manifest 回传 `rendererVersion`/`viewSetVersion`/`renderMs`，
 * 调用方据此构造完整图像身份；服务端兜底任务没有 manifest 时这些字段缺省。
 *
 * @param executor SQL 执行器。
 * @param taskId 渲染任务 id。
 * @returns 任务状态、资产与客户端回执版本；任务不存在时抛 `CLAY_RENDER_TASK_NOT_FOUND`。
 */
export async function readRenderTaskResult(
  executor: SqlExecutor,
  taskId: string,
): Promise<ClayRenderTaskResult> {
  const task = await selectRenderTask(executor, taskId);
  if (task === null) {
    throw new ClayRenderLeaseError('CLAY_RENDER_TASK_NOT_FOUND', '渲染任务不存在', {}, 404);
  }
  const manifest = readTaskManifest(task.result);
  const error =
    typeof task.error === 'object' && task.error !== null
      ? {
          code: String((task.error as Record<string, unknown>)['code'] ?? 'CLAY_RENDER_UNKNOWN'),
          message: String((task.error as Record<string, unknown>)['message'] ?? '渲染任务失败'),
        }
      : null;
  return {
    taskId: task.id,
    state: task.state,
    ...(manifest === null ? {} : { images: manifest.images.map((image) => ({ ...image })) }),
    error,
    ...(task.rendered_by === null ? {} : { renderedBy: task.rendered_by }),
    ...(manifest === null || manifest.rendererVersion.length === 0
      ? {}
      : { rendererVersion: manifest.rendererVersion }),
    ...(manifest?.viewSetVersion === undefined ? {} : { viewSetVersion: manifest.viewSetVersion }),
    ...(task.fallback_reason === null ? {} : { fallbackReason: task.fallback_reason }),
    ...(manifest?.renderMs === undefined ? {} : { renderMs: manifest.renderMs }),
    updatedAtMs: task.updated_at.getTime(),
  };
}

/**
 * 服务端兜底前取消/结算客户端任务（worker 等待超时或生成链路放弃时调用）。
 *
 * 幂等：任务已是终态时返回当前状态；不清除 claimed_by，客户端心跳会收到取消名单，
 * 提交将被拒绝为 `CLAY_RENDER_TASK_CANCELED`，由客户端确认取消后释放占用。
 *
 * @param executor 事务执行器。
 * @param input 任务与兜底原因。
 * @returns 任务是否已进入 server_fallback/canceled 终态。
 */
export async function cancelRenderTaskForFallback(
  deps: ClayRenderLeaseDeps,
  executor: SqlExecutor,
  input: { readonly taskId: string; readonly reason: string },
): Promise<boolean> {
  const now = (deps.now ?? (() => new Date()))();
  const task = await selectRenderTaskForUpdate(executor, input.taskId);
  if (task === null) return false;
  if (task.state === 'server_fallback' || task.state === 'canceled') return true;
  if (task.claimed_by !== null) {
    await setRenderClientBusy(executor, { clientId: task.claimed_by, busy: false, now });
  }
  const updated = await markTaskServerFallback(executor, {
    taskId: task.id,
    error: { code: 'CLAY_RENDER_TASK_CANCELED', message: `服务端兜底：${input.reason}` },
    reason: input.reason,
    now,
  });
  deps.logger?.info(
    { taskId: task.id, reason: input.reason, previousState: task.state },
    '客户端渲染任务已转服务端兜底（客户端将收到取消）',
  );
  return updated;
}

/**
 * 等待客户端完成（authoring 生成链路用；超时返回当前状态，由调用方服务端兜底）。
 *
 * @param deps 依赖注入（`now`/`sleep`；缺省使用真实时钟与定时器）。
 * @param executor SQL 执行器。
 * @param input 等待参数：`taskId` 任务标识；`timeoutMs` 最长等待（应等于/略小于任务 deadline）；
 *   `pollMs` 轮询间隔（默认 100ms）。
 * @returns 任务结果（可能仍是 queued/claimed/server_fallback）。
 */
export async function waitRenderLeaseTask(
  deps: ClayRenderLeaseDeps,
  executor: SqlExecutor,
  input: { readonly taskId: string; readonly timeoutMs: number; readonly pollMs?: number },
): Promise<ClayRenderTaskResult> {
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const started = (deps.now ?? (() => new Date()))().getTime();
  const pollMs = input.pollMs ?? 100;
  let result = await readRenderTaskResult(executor, input.taskId);
  while (
    result.state !== 'validated' &&
    result.state !== 'server_fallback' &&
    result.state !== 'failed' &&
    result.state !== 'canceled' &&
    (deps.now ?? (() => new Date()))().getTime() - started < input.timeoutMs
  ) {
    await sleep(pollMs);
    result = await readRenderTaskResult(executor, input.taskId);
  }
  return result;
}
