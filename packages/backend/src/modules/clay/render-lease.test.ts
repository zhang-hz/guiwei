/**
 * `render-lease` 单元测试：上传校验纯函数 + 租约状态机（fake SQL executor）。
 *
 * 覆盖：
 * - 上传校验：视图完整性/尺寸/MIME/长度/内容哈希/irHash/renderKey/viewSet/rendererVersion 前缀；
 * - 客户端注册/心跳/领取/重复领取（maxConcurrent=1 单任务持有）；
 * - 上传校验失败 → 未超限重排、超限转 server_fallback；
 * - 任务已 validated → 幂等重放；租约过期结算 → 重排/兜底；
 * - 灰度开关（总开关 + 家庭 allowlist）。
 */
import { createHash } from 'node:crypto';

import { describe, expect, it } from 'vitest';

import { encodeClayRenderUploadFrame } from '@guiwei/shared/schemas/clay-render-client';
import type { SqlExecutor } from '../../db/query.js';
import {
  CLAY_CLIENT_RENDERER_PREFIX,
  CLAY_CLIENT_VIEW_SET_VERSION,
  ClayRenderLeaseError,
  acknowledgeCanceledRenderTask,
  beginClientUpload,
  cancelRenderTaskForFallback,
  claimRenderLeaseTask,
  clientTaskViews,
  commitClientUpload,
  createRenderLeaseTask,
  expireRenderLeases,
  heartbeatRenderClient,
  isClientRenderEnabled,
  readClayRenderLeaseConfig,
  readRenderTaskResult,
  registerRenderClient,
  releaseRenderLeaseTask,
  validateClientRenderUpload,
  type ClayRenderLeaseConfig,
  type ClayRenderLeaseDeps,
} from './render-lease.js';
import type {
  ClayRenderClientRow,
  ClayRenderTaskRow,
} from './render-lease-repository.js';
import type { ClayRenderJobDerivatives, ClayRenderJobStore } from './render-job.js';
import type { FileRow } from '../media/types.js';
import { CLAY_KIT_VERSION, CLAY_PRESET_VERSION } from '@guiwei/shared';
import { CLAY_CLIENT_RENDERER_VERSION, CLAY_RENDER_VERSION_MANIFEST } from '@guiwei/shared/schemas/clay-render-client';

/** 测试家庭/模型常量。 */
const FAMILY = '11111111-1111-4111-8111-111111111111';
const MODEL = '22222222-2222-4222-8222-222222222222';
const USER = '33333333-3333-4333-8333-333333333333';
const CLIENT = '44444444-4444-4444-8444-444444444444';
const TASK = '55555555-5555-4555-8555-555555555555';
const RUN = '77777777-7777-4777-8777-777777777777';
const CLIENT2 = '88888888-8888-4888-8888-888888888888';

/** 配置（灰度开启；短 TTL 便于过期测试）。 */
const CONFIG: ClayRenderLeaseConfig = {
  enabled: true,
  familyAllowlist: null,
  heartbeatTtlMs: 30_000,
  leaseTtlMs: 60_000,
  modelRenderDeadlineMs: 300_000,
  authoringDeadlineMs: 25_000,
  maxAttempts: 2,
};

/** 固定时钟。 */
const NOW = new Date('2026-01-01T00:00:00Z');

/** 视图字节（伪 WebP）。 */
function viewBytes(view: string): Buffer {
  return Buffer.from(`RIFF${view}WEBP`, 'utf8');
}

/** 视图 sha（与服务端校验一致：node:crypto 对字节）。 */
function shaOf(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

/** 构造任务行。 */
function taskRow(overrides: Partial<ClayRenderTaskRow> = {}): ClayRenderTaskRow {
  return {
    id: TASK,
    family_id: FAMILY,
    user_id: USER,
    model_id: MODEL,
    revision: null,
    run_id: null,
    kind: 'author-check',
    purpose: 'authoring_preview',
    ir_hash: 'ab'.repeat(32),
    ir: { format: 'guiwei.clay.scene', version: 2, kitVersion: CLAY_KIT_VERSION, units: 'cm', palette: { primary: '#d8c7b2' }, root: { kind: 'group' } },
    expected: { views: ['hero', 'front', 'right', 'back', 'left'], format: 'image/webp', versions: CLAY_RENDER_VERSION_MANIFEST },
    render_key: 'cd'.repeat(32),
    view_set_version: CLAY_CLIENT_VIEW_SET_VERSION,
    views: ['hero', 'front', 'right', 'back', 'left'],
    state: 'claimed',
    attempts: 1,
    max_attempts: 2,
    claimed_by: CLIENT,
    lease_token: 'lease-token-0123456789',
    claimed_at: NOW,
    lease_expires_at: new Date(NOW.getTime() + 60_000),
    deadline_at: new Date(NOW.getTime() + 25_000),
    completed_at: null,
    result: null,
    error: null,
    fallback_job_id: null,
    rendered_by: null,
    fallback_reason: null,
    created_at: NOW,
    updated_at: NOW,
    ...overrides,
  };
}

/** 构造客户端行。 */
function clientRow(overrides: Partial<ClayRenderClientRow> = {}): ClayRenderClientRow {
  return {
    id: CLIENT,
    family_id: FAMILY,
    user_id: USER,
    client_key: 'client-key-0001',
    renderer_version: CLAY_CLIENT_RENDERER_VERSION,
    platform: 'web-chromium/win32',
    max_concurrent: 1,
    state: 'online',
    capabilities: { webgl: true, webgl2: true, views: ['hero', 'thumb', 'front', 'right', 'back', 'left'] },
    session_id: null,
    visible: true,
    busy: false,
    version_manifest: { ...CLAY_RENDER_VERSION_MANIFEST },
    last_heartbeat_at: NOW,
    expires_at: new Date(NOW.getTime() + 30_000),
    lease_expires_at: new Date(NOW.getTime() + 30_000),
    created_at: NOW,
    updated_at: NOW,
    ...overrides,
  };
}

/** 构造合法上传回执 + 帧。 */
function uploadFrame(task: ClayRenderTaskRow = taskRow()): Uint8Array {
  const views = ['hero', 'front', 'right', 'back', 'left'] as const;
  let offset = 0;
  const images = views.map((view) => {
    const bytes = viewBytes(view);
    const meta = { view, width: 1024, height: 1024, mime: 'image/webp' as const, sha256: shaOf(bytes), offset, length: bytes.byteLength };
    offset += bytes.byteLength;
    return { meta, bytes };
  });
  return encodeClayRenderUploadFrame(
    {
      taskId: task.id,
      leaseToken: task.lease_token as string,
      irHash: task.ir_hash,
      renderKey: task.render_key,
      rendererVersion: CLAY_CLIENT_RENDERER_VERSION,
      viewSetVersion: task.view_set_version,
      purpose: task.purpose,
      renderMs: 1,
      images: images.map((image) => image.meta),
    },
    images.map((image) => image.bytes),
  );
}

/** 最终五视图任务（6 图：hero+thumb+四技术视角）。 */
function modelRenderTaskRow(overrides: Partial<ClayRenderTaskRow> = {}): ClayRenderTaskRow {
  return taskRow({
    purpose: 'model_render',
    kind: 'final-five',
    revision: 3,
    views: ['hero', 'thumb', 'front', 'right', 'back', 'left'],
    view_set_version: CLAY_CLIENT_VIEW_SET_VERSION,
    ...overrides,
  });
}

/** 最终五视图上传帧（thumb 512，其余 1024）。 */
function modelRenderUploadFrame(task: ClayRenderTaskRow): Uint8Array {
  const views = ['hero', 'thumb', 'front', 'right', 'back', 'left'] as const;
  let offset = 0;
  const images = views.map((view) => {
    const bytes = viewBytes(view);
    const size = view === 'thumb' ? 512 : 1024;
    const meta = {
      view,
      width: size,
      height: size,
      mime: 'image/webp' as const,
      sha256: shaOf(bytes),
      offset,
      length: bytes.byteLength,
    };
    offset += bytes.byteLength;
    return { meta, bytes };
  });
  return encodeClayRenderUploadFrame(
    {
      taskId: task.id,
      leaseToken: task.lease_token as string,
      irHash: task.ir_hash,
      renderKey: task.render_key,
      rendererVersion: CLAY_CLIENT_RENDERER_VERSION,
      viewSetVersion: task.view_set_version,
      purpose: task.purpose,
      renderMs: 25,
      images: images.map((image) => image.meta),
    },
    images.map((image) => image.bytes),
  );
}

/** SQL 响应。 */
interface SqlResponse {
  readonly rows?: readonly unknown[];
  readonly rowCount?: number;
}

/** 假执行器：按 SQL 关键字路由响应（记录调用）。 */
function fakeExecutor(routes: ReadonlyArray<{ readonly match: RegExp; readonly respond: (sql: string, params: readonly unknown[]) => SqlResponse }>): {
  readonly executor: SqlExecutor;
  readonly calls: Array<{ sql: string; params: readonly unknown[] }>;
} {
  const calls: Array<{ sql: string; params: readonly unknown[] }> = [];
  const executor = {
    async query(sql: string, params: readonly unknown[] = []) {
      calls.push({ sql, params });
      for (const route of routes) {
        if (route.match.test(sql)) return route.respond(sql, params);
      }
      return { rows: [], rowCount: 0 };
    },
  } as unknown as SqlExecutor;
  return { executor, calls };
}

/** 构造依赖（记录媒体/资产写入；渲染服务未使用）。 */
function makeDeps(executorRoutes: Parameters<typeof fakeExecutor>[0]): {
  readonly deps: ClayRenderLeaseDeps;
  readonly executor: SqlExecutor;
  readonly calls: Array<{ sql: string; params: readonly unknown[] }>;
  readonly persisted: Array<{ view: string; kind: string }>;
  readonly updates: Array<Record<string, unknown>>;
} {
  const { executor, calls } = fakeExecutor(executorRoutes);
  const persisted: Array<{ view: string; kind: string }> = [];
  const updates: Array<Record<string, unknown>> = [];
  let fileSequence = 0;
  const derivatives: Pick<ClayRenderJobDerivatives, 'stage' | 'persist'> = {
    async stage(buffer) {
      return { storageKey: `key-${buffer.byteLength}`, sha256Hex: shaOf(buffer), sizeBytes: buffer.byteLength, width: 1024, height: 1024 };
    },
    async persist(_tx, _staged, input) {
      fileSequence += 1;
      const view = String(input.meta['view']);
      persisted.push({ view, kind: input.kind });
      return {
        id: `file-${fileSequence}-${view}`,
        family_id: FAMILY,
        storage_key: `key-${view}`,
        sha256: Buffer.from(String(input.meta['sha256']), 'hex'),
        mime: 'image/webp',
        original_name: null,
        size_bytes: 100,
        kind: input.kind,
        state: 'committed',
        source: 'render_client',
        width: 1024,
        height: 1024,
        meta: input.meta,
        created_at: NOW,
        committed_at: NOW,
        deleted_at: null,
      } as FileRow;
    },
  };
  const store: Pick<ClayRenderJobStore, 'updateRevisionAssets' | 'ensureFileRef' | 'audit'> = {
    async updateRevisionAssets(_tx, modelId, revision, patch) {
      updates.push({ modelId, revision, ...patch });
    },
    async ensureFileRef() {},
    async audit() {},
  };
  const deps: ClayRenderLeaseDeps = {
    config: CONFIG,
    revisions: {
      async assertAvailable() {
        return {} as never;
      },
      async getIr() {
        return { palette: { primary: '#d8c7b2' } } as never;
      },
      async getMany() {
        return [{ ir_hash: Buffer.from('ab'.repeat(32), 'hex'), clay_ir_version: 2, kit_version: CLAY_KIT_VERSION }] as never;
      },
    },
    derivatives,
    store,
    now: () => NOW,
    newId: () => TASK,
    newLeaseToken: () => 'lease-token-0123456789',
  };
  return { deps, executor, calls, persisted, updates };
}

describe('validateClientRenderUpload', () => {
  it('合法上传：按回执顺序返回落盘资产', () => {
    const task = taskRow();
    const views = ['hero', 'front', 'right', 'back', 'left'] as const;
    let offset = 0;
    const metas = views.map((view) => {
      const bytes = viewBytes(view);
      const meta = { view, width: 1024, height: 1024, mime: 'image/webp' as const, sha256: shaOf(bytes), offset, length: bytes.byteLength };
      offset += bytes.byteLength;
      return { meta, bytes };
    });
    const plans = validateClientRenderUpload({
      receipt: {
        taskId: task.id,
        leaseToken: task.lease_token as string,
        irHash: task.ir_hash,
        renderKey: task.render_key,
        rendererVersion: `${CLAY_CLIENT_RENDERER_PREFIX}web-1`,
        viewSetVersion: task.view_set_version,
        purpose: task.purpose,
        images: metas.map((m) => m.meta),
      },
      buffers: metas.map((m) => m.bytes),
      task,
    });
    expect(plans.map((plan) => plan.view)).toEqual([...views]);
    expect(plans.every((plan) => plan.width === 1024 && plan.height === 1024)).toBe(true);
  });

  it.each([
    ['irHash 不一致', () => ({ receipt: { irHash: 'ff'.repeat(32) } })],
    ['rendererVersion 非客户端前缀', () => ({ receipt: { rendererVersion: 'clay-three/1' } })],
    ['viewSetVersion 不一致', () => ({ receipt: { viewSetVersion: 'viewset/9' } })],
    ['尺寸不符', () => ({ image: { width: 512 } })],
    ['MIME 非 webp', () => ({ image: { mime: 'image/png' } })],
    ['内容哈希不符', () => ({ corrupt: true })],
    ['缺少视图', () => ({ dropLast: true })],
  ])('拒绝非法上传：%s', (label, mutate) => {
    const task = taskRow();
    const views = ['hero', 'front', 'right', 'back', 'left'] as const;
    let offset = 0;
    const metas = views.map((view) => {
      const bytes = viewBytes(view);
      const meta = { view, width: 1024, height: 1024, mime: 'image/webp' as const, sha256: shaOf(bytes), offset, length: bytes.byteLength };
      offset += bytes.byteLength;
      return { meta, bytes };
    });
    let receipt = {
      taskId: task.id,
      leaseToken: task.lease_token as string,
      irHash: task.ir_hash,
      renderKey: task.render_key,
      rendererVersion: `${CLAY_CLIENT_RENDERER_PREFIX}web-1`,
      viewSetVersion: task.view_set_version,
      purpose: task.purpose,
      images: metas.map((m) => m.meta),
    } as ReturnType<typeof uploadFrame> extends never ? never : {
      taskId: string;
      leaseToken: string;
      irHash: string;
      renderKey: string | null;
      rendererVersion: string;
      viewSetVersion: string;
      purpose: 'model_render' | 'authoring_preview';
      images: Array<{ view: string; width: number; height: number; mime: string; sha256: string; offset: number; length: number }>;
    };
    let buffers = metas.map((m) => m.bytes);
    const change = mutate(task);
    const changeRecord = change as Record<string, unknown>;
    if (typeof changeRecord['receipt'] === 'object' && changeRecord['receipt'] !== null) {
      receipt = { ...receipt, ...(changeRecord['receipt'] as Record<string, unknown>) } as typeof receipt;
    }
    if (typeof changeRecord['image'] === 'object' && changeRecord['image'] !== null) {
      const patch = changeRecord['image'] as { width?: number; height?: number; mime?: string };
      receipt.images = receipt.images.map((image, index) =>
        index === 0 ? { ...image, ...patch } : image,
      );
    }
    if (changeRecord['corrupt'] === true) {
      buffers = buffers.map((buffer, index) => (index === 0 ? Buffer.from(buffer).fill(0) : buffer));
    }
    if (changeRecord['dropLast'] === true) {
      receipt.images = receipt.images.slice(0, -1);
      buffers = buffers.slice(0, -1);
    }
    // 类型收窄：校验函数要求 shared 回执类型（测试通过结构等价对象）。
    expect(() =>
      validateClientRenderUpload({
        receipt: receipt as never,
        buffers,
        task,
      }),
    ).toThrowError(expect.objectContaining({ code: 'CLAY_RENDER_UPLOAD_INVALID' }) as never);
    void label;
  });
});

describe('租约状态机（fake SQL）', () => {
  it('注册写入客户端并返回灰度开关', async () => {
    const { deps, executor } = makeDeps([
      { match: /INSERT INTO clay_render_clients/u, respond: () => ({ rows: [clientRow()] }) },
    ]);
    const result = await registerRenderClient(deps, executor, {
      familyId: FAMILY,
      userId: USER,
      request: {
        clientKey: 'client-key-0001',
        rendererVersion: CLAY_CLIENT_RENDERER_VERSION,
        platform: 'web-chromium/win32',
        maxConcurrent: 1,
        webgl: true,
        webgl2: true,
        versions: { ...CLAY_RENDER_VERSION_MANIFEST },
      },
    });
    expect(result.client.id).toBe(CLIENT);
    expect(result.response.clientRenderEnabled).toBe(true);
  });

  it('领取任务：单客户端持有；第二个并发领取返回 null（maxConcurrent=1）', async () => {
    const { deps, executor } = makeDeps([
      { match: /SELECT \* FROM clay_render_clients/u, respond: () => ({ rows: [clientRow()] }) },
      { match: /count\(\*\).*clay_render_tasks.*claimed_by/u, respond: () => ({ rows: [{ count: '0' }] }) },
      { match: /SELECT id FROM clay_render_tasks/u, respond: () => ({ rows: [{ id: TASK }] }) },
      { match: /UPDATE clay_render_tasks[\s\S]*RETURNING \*/u, respond: () => ({ rows: [taskRow({ state: 'claimed' })] }) },
    ]);
    const claimed = await claimRenderLeaseTask(deps, executor, { clientId: CLIENT, familyId: FAMILY });
    expect(claimed.task?.taskId).toBe(TASK);
    expect(claimed.task?.leaseToken).toBe('lease-token-0123456789');
    expect(claimed.task?.views).toEqual(['hero', 'front', 'right', 'back', 'left']);
    expect(claimed.task?.kind).toBe('author-check');
    // 已持有 1 个租约 → 再领取返回空。
    const busy = makeDeps([
      { match: /SELECT \* FROM clay_render_clients/u, respond: () => ({ rows: [clientRow()] }) },
      { match: /count\(\*\).*clay_render_tasks.*claimed_by/u, respond: () => ({ rows: [{ count: '1' }] }) },
    ]);
    const second = await claimRenderLeaseTask(busy.deps, busy.executor, { clientId: CLIENT, familyId: FAMILY });
    expect(second.task).toBeNull();
  });

  it('客户端租约过期重排后由下一客户端领取（重试下一客户端）', async () => {
    const expired = taskRow({ attempts: 1, state: 'claimed', lease_expires_at: new Date(NOW.getTime() - 1_000) });
    const first = makeDeps([
      { match: /UPDATE clay_render_clients SET state = 'offline'/u, respond: () => ({ rowCount: 0 }) },
      { match: /SELECT \* FROM clay_render_tasks[\s\S]*lease_expires_at/u, respond: () => ({ rows: [expired] }) },
      { match: /SELECT \* FROM clay_render_tasks[\s\S]*deadline_at/u, respond: () => ({ rows: [] }) },
      { match: /state = 'queued'/u, respond: () => ({ rowCount: 1 }) },
    ]);
    const swept = await expireRenderLeases(first.deps, first.executor);
    expect(swept.requeued).toEqual([TASK]);
    // 第二个客户端领取同一任务。
    const second = makeDeps([
      { match: /SELECT \* FROM clay_render_clients/u, respond: () => ({ rows: [clientRow({ id: CLIENT2, client_key: 'client-key-0002' })] }) },
      { match: /count\(\*\).*clay_render_tasks.*claimed_by/u, respond: () => ({ rows: [{ count: '0' }] }) },
      { match: /SELECT id FROM clay_render_tasks/u, respond: () => ({ rows: [{ id: TASK }] }) },
      { match: /UPDATE clay_render_tasks[\s\S]*RETURNING \*/u, respond: () => ({ rows: [taskRow({ state: 'claimed', claimed_by: CLIENT2 })] }) },
      { match: /UPDATE clay_render_clients/u, respond: () => ({ rowCount: 1 }) },
    ]);
    const claimed = await claimRenderLeaseTask(second.deps, second.executor, { clientId: CLIENT2, familyId: FAMILY });
    expect(claimed.task?.taskId).toBe(TASK);
    expect(second.calls.some((call) => call.params.includes(CLIENT2))).toBe(true);
  });

  it('上传校验失败：未超最大尝试 → 重排 queued（不落盘）', async () => {
    const task = taskRow({ attempts: 1 });
    const { deps, executor, calls, persisted } = makeDeps([
      { match: /SELECT \* FROM clay_render_tasks WHERE id = \$1 FOR UPDATE/u, respond: () => ({ rows: [task] }) },
      { match: /UPDATE clay_render_tasks[\s\S]*state = 'queued'/u, respond: () => ({ rowCount: 1 }) },
    ]);
    const badFrame = uploadFrame(task);
    badFrame[badFrame.byteLength - 1] = 0; // 破坏最后一张图内容 → sha 不符
    await expect(
      beginClientUpload(deps, executor, { clientId: CLIENT, familyId: FAMILY, taskId: TASK, frameBytes: badFrame }),
    ).rejects.toBeInstanceOf(ClayRenderLeaseError);
    expect(persisted).toHaveLength(0);
    expect(calls.some((call) => /state = 'queued'/u.test(call.sql))).toBe(true);
  });

  it('上传校验失败且 attempts 已达上限 → server_fallback（服务端兜底）', async () => {
    const task = taskRow({ attempts: 2, max_attempts: 2 });
    const { deps, executor, calls } = makeDeps([
      { match: /SELECT \* FROM clay_render_tasks WHERE id = \$1 FOR UPDATE/u, respond: () => ({ rows: [task] }) },
      { match: /state = 'server_fallback'/u, respond: () => ({ rowCount: 1 }) },
    ]);
    const badFrame = uploadFrame(task);
    badFrame[badFrame.byteLength - 1] = 0;
    await expect(
      beginClientUpload(deps, executor, { clientId: CLIENT, familyId: FAMILY, taskId: TASK, frameBytes: badFrame }),
    ).rejects.toBeInstanceOf(ClayRenderLeaseError);
    expect(calls.some((call) => /server_fallback/u.test(call.sql))).toBe(true);
  });

  it('上传成功：落 5 图 + 任务 validated；重复校验返回幂等重放', async () => {
    const task = taskRow();
    const routes = [
      { match: /SELECT \* FROM clay_render_tasks WHERE id = \$1 FOR UPDATE/u, respond: () => ({ rows: [taskRow()] }) },
      { match: /UPDATE clay_render_tasks[\s\S]*state = 'validated'/u, respond: () => ({ rowCount: 1 }) },
    ];
    const first = makeDeps(routes);
    const begun = await beginClientUpload(first.deps, first.executor, {
      clientId: CLIENT,
      familyId: FAMILY,
      taskId: TASK,
      frameBytes: uploadFrame(task),
    });
    expect('plan' in begun).toBe(true);
    if (!('plan' in begun)) throw new Error('期望落盘计划');
    const completed = await commitClientUpload(first.deps, first.executor, begun.plan);
    expect(completed.state).toBe('validated');
    expect(completed.images).toHaveLength(5);
    expect(first.persisted).toHaveLength(5);
    // 已 validated 的任务再次上传 → 幂等重放（不重复落盘）。
    const replay = makeDeps([
      {
        match: /SELECT \* FROM clay_render_tasks WHERE id = \$1 FOR UPDATE/u,
        respond: () => ({ rows: [taskRow({ state: 'validated', result: { images: [], rendererVersion: 'x' } })] }),
      },
    ]);
    const replayResult = await beginClientUpload(replay.deps, replay.executor, {
      clientId: CLIENT,
      familyId: FAMILY,
      taskId: TASK,
      frameBytes: uploadFrame(task),
    });
    expect('replayed' in replayResult).toBe(true);
  });

  it('租约过期结算：未超限重排、超限兜底、过期客户端下线', async () => {
    const expiredTask = taskRow({ attempts: 1, state: 'claimed', lease_expires_at: new Date(NOW.getTime() - 1_000) });
    const exhaustedTask = taskRow({ id: '66666666-6666-4666-8666-666666666666', attempts: 2, state: 'claimed', lease_expires_at: new Date(NOW.getTime() - 1_000) });
    const { deps, executor, calls } = makeDeps([
      { match: /UPDATE clay_render_clients SET state = 'offline'/u, respond: () => ({ rowCount: 1 }) },
      { match: /SELECT \* FROM clay_render_tasks[\s\S]*lease_expires_at/u, respond: () => ({ rows: [expiredTask, exhaustedTask] }) },
      { match: /SELECT \* FROM clay_render_tasks[\s\S]*deadline_at/u, respond: () => ({ rows: [] }) },
      { match: /state = 'server_fallback'/u, respond: () => ({ rowCount: 1 }) },
      { match: /state = 'queued'/u, respond: () => ({ rowCount: 1 }) },
    ]);
    const result = await expireRenderLeases(deps, executor);
    expect(result.offlineClients).toBe(1);
    expect(result.requeued).toEqual([TASK]);
    expect(result.fallback.map((task) => task.id)).toEqual([exhaustedTask.id]);
    expect(calls.some((call) => /server_fallback/u.test(call.sql))).toBe(true);
  });

  it('释放任务：回到队列且不增加 attempts', async () => {
    const task = taskRow({ state: 'claimed' });
    const { deps, executor, calls } = makeDeps([
      { match: /SELECT \* FROM clay_render_tasks WHERE id = \$1 FOR UPDATE/u, respond: () => ({ rows: [task] }) },
      { match: /state = 'queued'/u, respond: () => ({ rowCount: 1 }) },
    ]);
    await releaseRenderLeaseTask(deps, executor, { clientId: CLIENT, familyId: FAMILY, taskId: TASK, reason: 'background' });
    expect(calls.some((call) => /state = 'queued'/u.test(call.sql))).toBe(true);
  });
});

  it('版本不一致：注册拒绝并标记 needReload（不派发旧客户端任务）', async () => {
    const { deps, executor } = makeDeps([]);
    await expect(
      registerRenderClient(deps, executor, {
        familyId: FAMILY,
        userId: USER,
        request: {
          clientKey: 'client-key-0001',
          rendererVersion: `${CLAY_CLIENT_RENDERER_PREFIX}web-old`,
          platform: 'web-chromium/win32',
          maxConcurrent: 1,
          webgl: true,
          webgl2: true,
          versions: { ...CLAY_RENDER_VERSION_MANIFEST, threeVersion: '0.180.0' },
        },
      }),
    ).rejects.toMatchObject({
      code: 'CLAY_RENDER_VERSION_MISMATCH',
      details: { needReload: true },
    });
  });

  it('心跳：服务端升级后要求刷新，并返回已取消任务名单', async () => {
    const client = clientRow({
      version_manifest: { ...CLAY_RENDER_VERSION_MANIFEST, rendererVersion: 'clay-client/web-old' },
    });
    const canceledTask = taskRow({ state: 'server_fallback', rendered_by: 'server', fallback_reason: 'deadline_exceeded' });
    const { deps, executor } = makeDeps([
      { match: /SELECT \* FROM clay_render_clients/u, respond: () => ({ rows: [client] }) },
      { match: /UPDATE clay_render_clients/u, respond: () => ({ rowCount: 1 }) },
      { match: /UPDATE clay_render_tasks[\s\S]*lease_expires_at = \$2/u, respond: () => ({ rowCount: 1 }) },
      { match: /SELECT \* FROM clay_render_tasks WHERE claimed_by/u, respond: () => ({ rows: [canceledTask] }) },
    ]);
    const response = await heartbeatRenderClient(deps, executor, {
      clientId: CLIENT,
      familyId: FAMILY,
      request: { state: 'busy', visible: true },
    });
    expect(response.needReload).toBe(true);
    expect(response.revoke).toBe(true);
    expect(response.canceledTaskIds).toEqual([canceledTask.id]);
  });

  it('作者自检任务：IR 随任务下发、revision=null，不读已落库 revision', async () => {
    const { deps, executor, calls } = makeDeps([
      { match: /SELECT count\(\*\).*clay_render_clients/u, respond: () => ({ rows: [{ count: '1' }] }) },
      { match: /SELECT \* FROM clay_render_tasks[\s\S]*run_id/u, respond: () => ({ rows: [] }) },
      { match: /INSERT INTO clay_render_tasks/u, respond: () => ({ rows: [taskRow({ revision: null, run_id: RUN })] }) },
    ]);
    deps.revisions.assertAvailable = async () => {
      throw new Error('authoring 任务不得读取 revision');
    };
    const created = await createRenderLeaseTask(deps, executor, {
      familyId: FAMILY,
      userId: null,
      modelId: MODEL,
      runId: RUN,
      kind: 'author-check',
      purpose: 'authoring_preview',
      ir: taskRow().ir,
    });
    expect(created.task?.revision).toBeNull();
    expect(created.task?.kind).toBe('author-check');
    const insert = calls.find((call) => /INSERT INTO clay_render_tasks/u.test(call.sql));
    expect(insert?.params).toContain(RUN);
    expect(insert?.params.some((param) => typeof param === 'string' && param.includes('guiwei.clay.scene'))).toBe(true);
  });

  it('服务端兜底取消：保留客户端关联供心跳/提交识别，并标记 renderedBy=server', async () => {
    const task = taskRow({ state: 'claimed' });
    const { deps, executor, calls } = makeDeps([
      { match: /SELECT \* FROM clay_render_tasks WHERE id = \$1 FOR UPDATE/u, respond: () => ({ rows: [task] }) },
      { match: /UPDATE clay_render_clients/u, respond: () => ({ rowCount: 1 }) },
      { match: /state = 'server_fallback'/u, respond: () => ({ rowCount: 1 }) },
    ]);
    await cancelRenderTaskForFallback(deps, executor, { taskId: TASK, reason: 'authoring_client_timeout' });
    const fallback = calls.find((call) => /state = 'server_fallback'/u.test(call.sql));
    expect(fallback).toBeDefined();
    expect(fallback?.sql).toContain("rendered_by = 'server'");
    expect(fallback?.sql).toContain('CASE WHEN state = \'claimed\' THEN claimed_by ELSE NULL END');
  });

  it('取消确认：清除客户端占用并结束忙碌', async () => {
    const client = clientRow();
    const { deps, executor, calls } = makeDeps([
      { match: /SELECT \* FROM clay_render_clients/u, respond: () => ({ rows: [client] }) },
      { match: /UPDATE clay_render_tasks/u, respond: () => ({ rowCount: 1 }) },
      { match: /UPDATE clay_render_clients/u, respond: () => ({ rowCount: 1 }) },
    ]);
    const acknowledged = await acknowledgeCanceledRenderTask(deps, executor, {
      clientId: CLIENT,
      familyId: FAMILY,
      taskId: TASK,
    });
    expect(acknowledged).toBe(true);
    expect(calls.some((call) => /claimed_by = NULL/u.test(call.sql))).toBe(true);
  });

  it('最终五视图：客户端 6 图落库并更新 revision 资产列（renderedBy=client）', async () => {
    const task = modelRenderTaskRow();
    const routes = [
      { match: /SELECT \* FROM clay_render_tasks WHERE id = \$1 FOR UPDATE/u, respond: () => ({ rows: [task] }) },
      { match: /UPDATE clay_render_tasks[\s\S]*state = 'validated'/u, respond: () => ({ rowCount: 1 }) },
      { match: /UPDATE clay_render_clients/u, respond: () => ({ rowCount: 1 }) },
    ];
    const { deps, executor, persisted, updates } = makeDeps(routes);
    const begun = await beginClientUpload(deps, executor, {
      clientId: CLIENT,
      familyId: FAMILY,
      taskId: TASK,
      frameBytes: modelRenderUploadFrame(task),
    });
    expect('plan' in begun).toBe(true);
    if (!('plan' in begun)) throw new Error('期望落盘计划');
    const completed = await commitClientUpload(deps, executor, begun.plan);
    expect(completed.state).toBe('validated');
    expect(completed.images.map((image) => image.view)).toEqual(['hero', 'thumb', 'front', 'right', 'back', 'left']);
    expect(persisted.map((entry) => entry.kind).filter((kind) => kind === 'model_thumb')).toHaveLength(1);
    expect(updates).toHaveLength(1);
    expect(updates[0]?.['thumbFileId']).toBe('file-2-thumb');
    expect(updates[0]?.['previewFileIds']).toEqual(['file-3-front', 'file-4-right', 'file-5-back', 'file-6-left']);
  });

  it('提交幂等：任务已 validated 时 commit 返回既有 manifest 且不重复落盘', async () => {
    const manifest = {
      images: [{ view: 'hero', fileId: 'file-hero', width: 1024, height: 1024, sha256: 'ab'.repeat(32) }],
      rendererVersion: CLAY_CLIENT_RENDERER_VERSION,
      renderedBy: 'client' as const,
    };
    const task = taskRow({ state: 'validated', result: manifest });
    const { deps, executor, persisted } = makeDeps([
      { match: /SELECT \* FROM clay_render_tasks WHERE id = \$1 FOR UPDATE/u, respond: () => ({ rows: [task] }) },
    ]);
    const completed = await commitClientUpload(deps, executor, {
      task,
      receipt: {
        taskId: TASK,
        leaseToken: task.lease_token as string,
        irHash: task.ir_hash,
        renderKey: task.render_key,
        rendererVersion: CLAY_CLIENT_RENDERER_VERSION,
        viewSetVersion: task.view_set_version,
        purpose: task.purpose,
        images: [],
      },
      assets: [],
    });
    expect(completed.replayed).toBe(true);
    expect(completed.images).toHaveLength(1);
    expect(persisted).toHaveLength(0);
  });

describe('配置/灰度与任务读取', () => {
  it('灰度开关 + 家庭 allowlist', () => {
    const disabled = { ...CONFIG, enabled: false };
    expect(isClientRenderEnabled({ config: disabled } as ClayRenderLeaseDeps, FAMILY)).toBe(false);
    const allowlisted = { ...CONFIG, familyAllowlist: new Set([FAMILY]) };
    expect(isClientRenderEnabled({ config: allowlisted } as ClayRenderLeaseDeps, FAMILY)).toBe(true);
    expect(isClientRenderEnabled({ config: allowlisted } as ClayRenderLeaseDeps, 'other-family')).toBe(false);
  });

  it('读取 env 配置（开关/家庭/超时）', () => {
    const config = readClayRenderLeaseConfig({
      CLAY_CLIENT_RENDER_ENABLED: '1',
      CLAY_CLIENT_RENDER_FAMILIES: `${FAMILY}, other`,
      CLAY_CLIENT_RENDER_AUTHORING_DEADLINE_MS: '12000',
      CLAY_CLIENT_RENDER_MAX_ATTEMPTS: '3',
    });
    expect(config.enabled).toBe(true);
    expect(config.familyAllowlist?.has(FAMILY)).toBe(true);
    expect(config.authoringDeadlineMs).toBe(12_000);
    expect(config.maxAttempts).toBe(3);
  });

  it('默认截止时间：作者自检 30s、最终五视图 120s（env 可覆盖）', () => {
    const config = readClayRenderLeaseConfig({});
    expect(config.authoringDeadlineMs).toBe(30_000);
    expect(config.modelRenderDeadlineMs).toBe(120_000);
    expect(config.killSwitch).toBe(false);
    expect(readClayRenderLeaseConfig({ CLAY_CLIENT_RENDER_KILL_SWITCH: '1' }).killSwitch).toBe(true);
  });

  it('clientTaskViews：model_render=6 图，authoring=固定五视图', () => {
    expect(clientTaskViews('model_render')).toHaveLength(6);
    expect(clientTaskViews('authoring_preview')).toEqual(['hero', 'front', 'right', 'back', 'left']);
  });

  it('readRenderTaskResult：解析 result/error，并回传客户端回执版本', async () => {
    const task = taskRow({
      state: 'validated',
      rendered_by: 'client',
      result: {
        images: [{ view: 'front', fileId: 'file-front', width: 1024, height: 1024, sha256: 'ab'.repeat(32) }],
        rendererVersion: CLAY_CLIENT_RENDERER_VERSION,
        viewSetVersion: CLAY_CLIENT_VIEW_SET_VERSION,
        renderedBy: 'client',
        renderMs: 412,
      },
    });
    const { executor } = makeDeps([
      { match: /SELECT \* FROM clay_render_tasks WHERE id = \$1/u, respond: () => ({ rows: [task] }) },
    ]);
    const result = await readRenderTaskResult(executor, TASK);
    expect(result.state).toBe('validated');
    expect(result.images).toHaveLength(1);
    // 客户端队列与 job 结果必须能读到回执版本；缺版本会让 Run 图像身份不完整、预览为 null。
    expect(result.rendererVersion).toBe(CLAY_CLIENT_RENDERER_VERSION);
    expect(result.viewSetVersion).toBe(CLAY_CLIENT_VIEW_SET_VERSION);
    expect(result.renderMs).toBe(412);
  });

  it('创建任务：灰度关闭/无在线客户端返回 null（调用方兜底）', async () => {
    const { deps, executor, calls } = makeDeps([
      { match: /SELECT count\(\*\).*clay_render_clients/u, respond: () => ({ rows: [{ count: '0' }] }) },
    ]);
    const created = await createRenderLeaseTask(deps, executor, {
      familyId: FAMILY,
      userId: USER,
      modelId: MODEL,
      revision: 3,
      purpose: 'model_render',
    });
    expect(created.task).toBeNull();
    expect(calls.some((call) => /INSERT INTO clay_render_tasks/u.test(call.sql))).toBe(false);
    const disabledDeps = { ...deps, config: { ...CONFIG, enabled: false } };
    const disabled = await createRenderLeaseTask(disabledDeps, executor, {
      familyId: FAMILY,
      userId: USER,
      modelId: MODEL,
      revision: 3,
      purpose: 'model_render',
    });
    expect(disabled.task).toBeNull();
  });

  it('preset 常量存在（renderKey 计算依赖）', () => {
    expect(CLAY_PRESET_VERSION.length).toBeGreaterThan(0);
  });
});
