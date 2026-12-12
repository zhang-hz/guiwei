/**
 * authoring 客户端队列测试：五视图谓词、任务携带 IR/revision=null、客户端成功与超时回退。
 *
 * 使用 fake UoW/任务服务/服务端渲染端口，不连接数据库或浏览器。
 */
import { describe, expect, it } from 'vitest';
import { clay } from '@guiwei/backend';
import { CLAY_KIT_VERSION } from '@guiwei/shared';
import type { ClayRenderTaskResult } from '@guiwei/shared/schemas/clay-render-client';

import {
  createClayAuthoringClientQueueRenderPort,
  isAuthoringQueueableRequest,
} from './clay-authoring-client-queue.js';

/** 客户端完成回执版本（与服务端版本清单一致）。 */
const CLIENT_RENDERER_VERSION = 'clay-client/web-3+three/0.187.0';
/** 客户端视图集版本。 */
const CLIENT_VIEW_SET_VERSION = 'viewset/3';

/** 五视图请求（与 clay.render 固定契约一致）。 */
function renderRequest(views: readonly string[] = ['hero', 'front', 'right', 'back', 'left']): clay.ClayRenderRequest {
  return {
    ir: { format: 'guiwei.clay.scene', version: 2, kitVersion: CLAY_KIT_VERSION, units: 'cm', palette: { primary: '#d8c7b2' }, root: { kind: 'group' } } as never,
    irHash: 'ab'.repeat(32) as never,
    views: views as never,
    purpose: 'authoring_preview',
    background: 'opaque',
  };
}

/** 五视图资产。 */
function resultImages(): readonly clay.ClayAuthoringRenderResult['images'][number][] {
  return (['hero', 'front', 'right', 'back', 'left'] as const).map((view) => ({
    view,
    fileId: `file-${view}`,
    width: 1024,
    height: 1024,
    sha256: 'cd'.repeat(32),
  }));
}

/** fake 任务服务（记录创建输入）。 */
function fakeTasks(created: clay.CreatedRenderTask, result: ClayRenderTaskResult): {
  readonly service: clay.RenderTaskService;
  readonly createCalls: clay.CreateRenderTaskInput[];
  readonly waitCalls: Array<{ taskId: string; timeoutMs: number; reason: string }>;
} {
  const createCalls: clay.CreateRenderTaskInput[] = [];
  const waitCalls: Array<{ taskId: string; timeoutMs: number; reason: string }> = [];
  const service = {
    async create(_executor: unknown, input: clay.CreateRenderTaskInput) {
      createCalls.push(input);
      return created;
    },
    async read() {
      return result;
    },
    async cancelForFallback(_executor: unknown, input: { taskId: string; reason: string }) {
      waitCalls.push({ taskId: input.taskId, timeoutMs: 0, reason: input.reason });
      return true;
    },
  } as unknown as clay.RenderTaskService;
  return { service, createCalls, waitCalls };
}

/** fake UoW（单测不持有长事务）。 */
const uow = {
  async runSystem<T>(_options: unknown, work: (tx: never) => Promise<T>): Promise<T> {
    return work({} as never);
  },
} as unknown as { runSystem<T>(options: unknown, work: (tx: never) => Promise<T>): Promise<T> };

/** fake 服务端渲染端口。 */
function serverRenderer(): { readonly port: clay.ClayRenderPort; readonly calls: clay.ClayRenderRequest[] } {
  const calls: clay.ClayRenderRequest[] = [];
  return {
    calls,
    port: {
      async render(request) {
        calls.push(request);
        return { images: resultImages(), renderedBy: 'server', renderMs: 12 };
      },
    },
  };
}

/** fake 租约依赖（只用于开关/截止时间）。 */
const lease = {
  config: {
    enabled: true,
    familyAllowlist: null,
    heartbeatTtlMs: 30_000,
    leaseTtlMs: 120_000,
    modelRenderDeadlineMs: 120_000,
    authoringDeadlineMs: 30_000,
    maxAttempts: 2,
  },
  revisions: {
    async assertAvailable() {},
    async getIr() {
      return {} as never;
    },
    async getMany() {
      return [] as never;
    },
  },
  derivatives: { async stage() {}, async persist() {} },
  store: { async updateRevisionAssets() {}, async ensureFileRef() {}, async audit() {} },
} as unknown as clay.ClayRenderLeaseDeps;

describe('authoring 客户端队列', () => {
  it('只接受五视图 authoring_preview 请求', () => {
    expect(isAuthoringQueueableRequest(renderRequest())).toBe(true);
    expect(isAuthoringQueueableRequest(renderRequest(['front', 'right', 'back', 'left']))).toBe(false);
    expect(isAuthoringQueueableRequest({ ...renderRequest(), purpose: 'model_render' } as unknown as clay.ClayRenderRequest)).toBe(false);
  });

  it('客户端完成：任务携带 IR、revision=null，返回客户端五视图与回执版本且不调用服务端', async () => {
    const images = resultImages();
    const fake = fakeTasks(
      { taskId: 'task-1', kind: 'author-check', replayed: false },
      {
        taskId: 'task-1',
        state: 'validated',
        images: [...images],
        renderedBy: 'client',
        renderMs: 42,
        rendererVersion: CLIENT_RENDERER_VERSION,
        viewSetVersion: CLIENT_VIEW_SET_VERSION,
        updatedAtMs: 1,
      },
    );
    const server = serverRenderer();
    const port = createClayAuthoringClientQueueRenderPort({
      uow,
      lease,
      tasks: fake.service,
      serverRenderer: server.port,
      familyId: '11111111-1111-4111-8111-111111111111',
      modelId: '22222222-2222-4222-8222-222222222222',
      revision: 0,
      runId: '33333333-3333-4333-8333-333333333333',
    });
    const result = await port.render(renderRequest());
    expect(fake.createCalls).toHaveLength(1);
    expect(fake.createCalls[0]?.kind).toBe('author-check');
    expect(fake.createCalls[0]?.revision).toBeNull();
    expect(fake.createCalls[0]?.runId).toBe('33333333-3333-4333-8333-333333333333');
    expect(fake.createCalls[0]?.views).toEqual(['hero', 'front', 'right', 'back', 'left']);
    expect(fake.createCalls[0]?.deadlineMs).toBe(30_000);
    expect(server.calls).toHaveLength(0);
    expect(result.renderedBy).toBe('client');
    expect(result.images.map((image) => image.view)).toEqual(['hero', 'front', 'right', 'back', 'left']);
    // Run 检查点图像身份要求版本非空：回执版本与视图集必须原样回传（缺失会让 preview 投影为 null）。
    expect(result.versions).toEqual({
      rendererVersion: CLIENT_RENDERER_VERSION,
      viewSetVersion: CLIENT_VIEW_SET_VERSION,
    });
    expect(result.renderMs).toBe(42);
  });

  it('客户端 validated 但结果缺 rendererVersion：不返回客户端结果，回退服务端重渲', async () => {
    const images = resultImages();
    const fake = fakeTasks(
      { taskId: 'task-5', kind: 'author-check', replayed: false },
      { taskId: 'task-5', state: 'validated', images: [...images], renderedBy: 'client', updatedAtMs: 1 },
    );
    const server = serverRenderer();
    const port = createClayAuthoringClientQueueRenderPort({
      uow,
      lease,
      tasks: fake.service,
      serverRenderer: server.port,
      familyId: '11111111-1111-4111-8111-111111111111',
      modelId: '22222222-2222-4222-8222-222222222222',
      revision: 1,
      runId: '33333333-3333-4333-8333-333333333333',
    });
    const result = await port.render(renderRequest());
    // 客户端图不能作为身份不完整的结果写入检查点；服务端兜底产生完整版本，预览才能可用。
    expect(server.calls).toHaveLength(1);
    expect(result.renderedBy).toBe('server');
    expect(result.versions).toBeUndefined();
  });

  it('等待超时/任务兜底：先取消再服务端渲染', async () => {
    const fake = fakeTasks(
      { taskId: 'task-2', kind: 'author-check', replayed: false },
      {
        taskId: 'task-2',
        state: 'server_fallback',
        renderedBy: 'server',
        fallbackReason: 'authoring_client_timeout',
        error: { code: 'CLAY_RENDER_TASK_CANCELED', message: 'timeout' },
        updatedAtMs: 1,
      },
    );
    const server = serverRenderer();
    const port = createClayAuthoringClientQueueRenderPort({
      uow,
      lease,
      tasks: fake.service,
      serverRenderer: server.port,
      familyId: '11111111-1111-4111-8111-111111111111',
      modelId: '22222222-2222-4222-8222-222222222222',
      revision: 1,
      runId: '33333333-3333-4333-8333-333333333333',
    });
    const result = await port.render(renderRequest());
    expect(fake.waitCalls).toHaveLength(0);
    expect(server.calls).toHaveLength(1);
    expect(result.renderedBy).toBe('server');
  });


  it('截止未完成：取消客户端任务后才服务端渲染（不在事务内等待）', async () => {
    let reads = 0;
    let canceled = false;
    const canceledCalls: string[] = [];
    const tasks = {
      async create() {
        return { taskId: 'task-3', kind: 'author-check' as const, replayed: false };
      },
      async read() {
        reads += 1;
        return {
          taskId: 'task-3',
          state: canceled ? ('server_fallback' as const) : ('queued' as const),
          updatedAtMs: 1,
        };
      },
      async cancelForFallback(_executor: unknown, input: { reason: string }) {
        canceled = true;
        canceledCalls.push(input.reason);
        return true;
      },
    } as unknown as clay.RenderTaskService;
    const server = serverRenderer();
    const port = createClayAuthoringClientQueueRenderPort({
      uow,
      lease,
      tasks,
      serverRenderer: server.port,
      familyId: '11111111-1111-4111-8111-111111111111',
      modelId: '22222222-2222-4222-8222-222222222222',
      revision: 0,
      runId: '33333333-3333-4333-8333-333333333333',
      deadlineMs: 15,
      pollMs: 1,
      sleep: async () => undefined,
    });
    const result = await port.render(renderRequest());
    expect(reads).toBeGreaterThan(1);
    expect(canceledCalls).toEqual(['authoring_client_timeout']);
    expect(server.calls).toHaveLength(1);
    expect(result.renderedBy).toBe('server');
  });
  it('Run 取消：取消客户端任务并中止等待（不回退服务端渲染）', async () => {
    const controller = new AbortController();
    const canceled: string[] = [];
    const tasks = {
      async create() {
        return { taskId: 'task-4', kind: 'author-check' as const, replayed: false };
      },
      async read() {
        return { taskId: 'task-4', state: 'claimed' as const, updatedAtMs: 1 };
      },
      async cancelForFallback(_executor: unknown, input: { reason: string }) {
        canceled.push(input.reason);
        return true;
      },
    } as unknown as clay.RenderTaskService;
    const server = serverRenderer();
    const port = createClayAuthoringClientQueueRenderPort({
      uow,
      lease,
      tasks,
      serverRenderer: server.port,
      familyId: '11111111-1111-4111-8111-111111111111',
      modelId: '22222222-2222-4222-8222-222222222222',
      revision: 0,
      runId: '33333333-3333-4333-8333-333333333333',
      deadlineMs: 5_000,
      pollMs: 1,
      sleep: async () => {
        controller.abort();
      },
    });
    await expect(port.render({ ...renderRequest(), signal: controller.signal })).rejects.toThrow(/取消/u);
    expect(canceled).toEqual(['run_canceled']);
    expect(server.calls).toHaveLength(0);
  });

  it('无在线客户端：直接服务端渲染，不创建任务', async () => {
    const fake = fakeTasks(
      { taskId: null, kind: 'author-check', replayed: false },
      { taskId: 'unused', state: 'validated', updatedAtMs: 1 },
    );
    const server = serverRenderer();
    const port = createClayAuthoringClientQueueRenderPort({
      uow,
      lease,
      tasks: fake.service,
      serverRenderer: server.port,
      familyId: '11111111-1111-4111-8111-111111111111',
      modelId: '22222222-2222-4222-8222-222222222222',
      revision: 1,
      runId: '33333333-3333-4333-8333-333333333333',
    });
    const result = await port.render(renderRequest());
    expect(fake.createCalls).toHaveLength(1);
    expect(fake.createCalls[0]?.revision).toBeNull();
    expect(server.calls).toHaveLength(1);
    expect(result.renderedBy).toBe('server');
  });
});
