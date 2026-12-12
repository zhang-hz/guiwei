/**
 * `features/render` 单元测试：客户端协议/上传帧 + daemon 状态机（fake fetch/渲染器/计时器）。
 *
 * 覆盖：
 * - 上传回执与帧编码：视图顺序/尺寸校验/offset/length/sha 往返（与服务端共享解码函数一致）；
 * - `decideDaemonAction` 六态决策（WebGL/可见性/灰度/注册/忙碌）；
 * - daemon 端到端（fake）：注册 → 领取 → 渲染 → 上传；完成后 completed+1；
 * - 灰度关闭/WebGL 不可用：不领取；本地渲染失败：释放任务并 failed+1。
 */
import { createHash } from 'node:crypto';

import { CLAY_KIT_VERSION } from '@guiwei/shared';
import { decodeClayRenderUploadFrame } from '@guiwei/shared/schemas/clay-render-client';
import { describe, expect, it } from 'vitest';

import {
  CLAY_WEB_CLIENT_RENDERER_VERSION,
  buildUploadReceipt,
  describeClientPlatform,
  encodeUploadFrame,
  expectedViewsOf,
  sha256HexBrowser,
  type ClayClientRenderer,
  type RenderedImageView,
} from './client-protocol';
import { createClientRenderDaemon, decideDaemonAction } from './client-daemon';
import { ClientRenderVersionMismatchError, assertClaimTaskUsable } from './client-protocol';
import { CLAY_RENDER_VERSION_MANIFEST } from '@guiwei/shared/schemas/clay-render-client';
import { createWorkerClayRenderer } from './worker-renderer';
import type { RenderWorkerRequest, RenderWorkerResponse } from './render-client.worker';
import type { ClayRenderClaimTask, ClayRenderClientView } from '@guiwei/shared/schemas/clay-render-client';

/** 构造领取任务（model_render 6 视图）。 */
function claimTask(overrides: Partial<ClayRenderClaimTask> = {}): ClayRenderClaimTask {
  const views: ClayRenderClientView[] = ['hero', 'thumb', 'front', 'right', 'back', 'left'];
  return {
    taskId: '11111111-1111-4111-8111-111111111111',
    purpose: 'model_render',
    modelId: '22222222-2222-4222-8222-222222222222',
    revision: 3,
    renderKey: 'cd'.repeat(32),
    irHash: 'ab'.repeat(32),
    viewSetVersion: 'viewset/3',
    views,
    ir: { format: 'guiwei.clay.scene', version: 2, kitVersion: CLAY_KIT_VERSION, units: 'cm', palette: {}, root: { kind: 'group' } },
    leaseToken: 'lease-token-0123456789',
    deadlineAtMs: Date.now() + 60_000,
    serverTimeMs: Date.now(),
    ...overrides,
  };
}

/** 视图字节（伪 WebP）。 */
function viewBytes(view: string): Uint8Array {
  return new TextEncoder().encode(`RIFF${view}WEBP`);
}

/** sha（node 实现，与浏览器 SubtleCrypto 期望一致）。 */
function shaOf(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

/** 构造渲染产物（按任务视图）。 */
function renderedImages(task: ClayRenderClaimTask): readonly RenderedImageView[] {
  return expectedViewsOf(task).map((view) => {
    const bytes = viewBytes(view);
    const size = view === 'thumb' ? 512 : 1024;
    return { view, width: size, height: size, mime: 'image/webp' as const, sha256: shaOf(bytes), bytes, renderMs: 1 };
  });
}

/** 假渲染器。 */
function fakeRenderer(task: ClayRenderClaimTask): ClayClientRenderer {
  return {
    async render() {
      return new Map(renderedImages(task).map((image) => [image.view, image]));
    },
  };
}

/** 录制 fetch 请求。 */
interface RecordedRequest {
  readonly url: string;
  readonly method: string;
  readonly headers: Record<string, string>;
  readonly body: unknown;
}

/** 假 fetch：按路径返回 JSON/二进制响应。 */
function fakeFetch(handlers: {
  readonly versions?: (request: RecordedRequest) => Promise<Response> | Response;
  readonly cancelAck?: (request: RecordedRequest) => Promise<Response> | Response;
  readonly register?: (request: RecordedRequest) => Promise<Response> | Response;
  readonly claim?: (request: RecordedRequest) => Promise<Response> | Response;
  readonly complete?: (request: RecordedRequest) => Promise<Response> | Response;
  readonly release?: (request: RecordedRequest) => Promise<Response> | Response;
  readonly heartbeat?: (request: RecordedRequest) => Promise<Response> | Response;
  readonly del?: (request: RecordedRequest) => Promise<Response> | Response;
}): { readonly fetchImpl: typeof fetch; readonly requests: RecordedRequest[] } {
  const requests: RecordedRequest[] = [];
  const jsonResponse = (payload: unknown): Response =>
    new Response(JSON.stringify(payload), { status: 200, headers: { 'content-type': 'application/json' } });
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const headers: Record<string, string> = {};
    const rawHeaders = new Headers(init?.headers);
    rawHeaders.forEach((value, key) => {
      headers[key] = value;
    });
    const request: RecordedRequest = {
      url,
      method: init?.method ?? 'GET',
      headers,
      body: init?.body ?? null,
    };
    requests.push(request);
    if (url.endsWith('/render-clients/versions')) {
      return handlers.versions?.(request) ?? new Response('not found', { status: 404 });
    }
    if (url.endsWith('/cancel-ack')) {
      return handlers.cancelAck?.(request) ?? jsonResponse({ acknowledged: true });
    }
    if (url.endsWith('/render-clients/register')) {
      return handlers.register?.(request) ?? jsonResponse({ clientId: '44444444-4444-4444-8444-444444444444', heartbeatTtlMs: 30_000, leaseTtlMs: 60_000, clientRenderEnabled: true, serverTimeMs: Date.now() });
    }
    if (url.endsWith('/render-jobs/claim')) {
      return handlers.claim?.(request) ?? jsonResponse({ task: null, serverTimeMs: Date.now() });
    }
    if (url.endsWith('/complete')) {
      return handlers.complete?.(request) ?? jsonResponse({ taskId: '11111111-1111-4111-8111-111111111111', state: 'validated', images: [], replayed: false });
    }
    if (url.endsWith('/release')) {
      return handlers.release?.(request) ?? jsonResponse({ released: true });
    }
    if (url.endsWith('/heartbeat')) {
      return handlers.heartbeat?.(request) ?? jsonResponse({ serverTimeMs: Date.now(), leaseTtlMs: 60_000, clientRenderEnabled: true, revoke: false });
    }
    if (init?.method === 'DELETE') {
      return handlers.del?.(request) ?? new Response(null, { status: 204 });
    }
    return new Response('not found', { status: 404 });
  }) as unknown as typeof fetch;
  return { fetchImpl, requests };
}

describe('客户端上传协议', () => {
  it('buildUploadReceipt：按视图顺序给出 offset/length/sha；尺寸不符拒绝', async () => {
    const task = claimTask();
    const images = renderedImages(task);
    const receipt = buildUploadReceipt({ task, images });
    expect(receipt.images.map((image) => image.view)).toEqual(task.views);
    expect(receipt.images[0]?.offset).toBe(0);
    expect(receipt.images[1]?.offset).toBe(receipt.images[0]?.length);
    expect(receipt.images[1]?.width).toBe(512);
    expect(receipt.rendererVersion).toBe(CLAY_WEB_CLIENT_RENDERER_VERSION);
    expect(() =>
      buildUploadReceipt({
        task,
        images: images.map((image) => (image.view === 'thumb' ? { ...image, width: 1024 } : image)),
      }),
    ).toThrow(/尺寸不符/u);
  });

  it('上传帧往返：共享解码器可还原 receipt 与图片字节', async () => {
    const task = claimTask();
    const images = renderedImages(task);
    const frame = encodeUploadFrame({ task, images });
    const decoded = decodeClayRenderUploadFrame(frame);
    expect(decoded.receipt.taskId).toBe(task.taskId);
    expect(decoded.receipt.irHash).toBe(task.irHash);
    expect(decoded.receipt.images.map((image) => image.view)).toEqual(task.views);
    for (const [index, meta] of decoded.receipt.images.entries()) {
      expect(decoded.buffers[index]?.byteLength).toBe(meta.length);
      expect(shaOf(decoded.buffers[index] as Uint8Array)).toBe(meta.sha256);
    }
  });

  it('sha256HexBrowser 与 node:crypto 一致', async () => {
    const bytes = viewBytes('hero');
    await expect(sha256HexBrowser(bytes)).resolves.toBe(shaOf(bytes));
  });

  it('describeClientPlatform 归一化常见 UA', () => {
    expect(describeClientPlatform('Mozilla/5.0 (Windows NT 10.0) Chrome/130.0')).toBe('web-chromium/win32');
    expect(describeClientPlatform('Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) Version/17 Safari/605')).toBe('web-safari/darwin');
  });
});

describe('daemon 决策', () => {
  it('decideDaemonAction：unsupported/disable/register/hidden/idle/claim', () => {
    const base = { webgl: true, visible: true, enabled: true, registered: true, busy: false };
    expect(decideDaemonAction({ ...base, webgl: false })).toBe('unsupported');
    expect(decideDaemonAction({ ...base, enabled: false })).toBe('disable');
    expect(decideDaemonAction({ ...base, registered: false })).toBe('register');
    expect(decideDaemonAction({ ...base, visible: false })).toBe('hidden');
    expect(decideDaemonAction({ ...base, busy: true })).toBe('idle');
    expect(decideDaemonAction(base)).toBe('claim');
  });
});

describe('daemon 端到端（fake）', () => {
  it('注册 → 领取 → 渲染 → 上传 完成一个任务', async () => {
    const task = claimTask();
    let claimCount = 0;
    let completedBody: Uint8Array | null = null;
    const { fetchImpl, requests } = fakeFetch({
      claim: () => {
        claimCount += 1;
        return new Response(JSON.stringify({ task: claimCount === 1 ? task : null, serverTimeMs: Date.now() }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      },
      complete: (request) => {
        completedBody = request.body as Uint8Array;
        return new Response(
          JSON.stringify({ taskId: task.taskId, state: 'validated', images: [], replayed: false }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      },
    });
    // 不自动轮询（interval=0 的假计时器）；由测试显式 tick。
    const daemon = createClientRenderDaemon({
      apiBase: '/api/v1',
      fetchImpl,
      renderer: fakeRenderer(task),
      webglAvailable: () => true,
      pageVisible: () => true,
      clientKey: 'client-key-web-0001',
      setIntervalImpl: (() => 0) as unknown as typeof setInterval,
      clearIntervalImpl: (() => undefined) as unknown as typeof clearInterval,
    });
    await daemon.start();
    // start 内部会触发一次 tick（异步），再手动 tick 确保完成。
    await daemon.tick();
    const deadline = Date.now() + 2_000;
    while (daemon.status().completed === 0 && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    expect(daemon.status().completed).toBe(1);
    expect(daemon.status().state).toBe('idle');
    expect(requests.some((request) => request.url.endsWith('/render-clients/register'))).toBe(true);
    expect(completedBody).not.toBeNull();
    const decoded = decodeClayRenderUploadFrame(completedBody as unknown as Uint8Array);
    expect(decoded.receipt.taskId).toBe(task.taskId);
    expect(decoded.receipt.rendererVersion.startsWith('clay-client/')).toBe(true);
    await daemon.stop();
    expect(daemon.status().state).toBe('stopped');
  });

  it('WebGL 不可用：不注册、不领取', async () => {
    const { fetchImpl, requests } = fakeFetch({});
    const daemon = createClientRenderDaemon({
      fetchImpl,
      webglAvailable: () => false,
      pageVisible: () => true,
      setIntervalImpl: (() => 0) as unknown as typeof setInterval,
      clearIntervalImpl: (() => undefined) as unknown as typeof clearInterval,
    });
    await daemon.start();
    expect(daemon.status().state).toBe('unsupported');
    expect(requests).toHaveLength(0);
  });

  it('灰度关闭：注册返回 disabled 后不再领取', async () => {
    const { fetchImpl, requests } = fakeFetch({
      register: () =>
        new Response(
          JSON.stringify({
            clientId: '44444444-4444-4444-8444-444444444444',
            heartbeatTtlMs: 30_000,
            leaseTtlMs: 60_000,
            clientRenderEnabled: false,
            serverTimeMs: Date.now(),
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        ),
    });
    const daemon = createClientRenderDaemon({
      fetchImpl,
      renderer: fakeRenderer(claimTask()),
      webglAvailable: () => true,
      pageVisible: () => true,
      clientKey: 'client-key-web-0002',
      setIntervalImpl: (() => 0) as unknown as typeof setInterval,
      clearIntervalImpl: (() => undefined) as unknown as typeof clearInterval,
    });
    await daemon.start();
    await daemon.tick();
    expect(daemon.status().state).toBe('disabled');
    expect(requests.filter((request) => request.url.endsWith('/render-jobs/claim'))).toHaveLength(0);
  });

  it('本地渲染失败：释放任务并 failed+1（不阻塞后续领取）', async () => {
    const task = claimTask();
    let claimCount = 0;
    const { fetchImpl, requests } = fakeFetch({
      claim: () => {
        claimCount += 1;
        return new Response(JSON.stringify({ task: claimCount === 1 ? task : null, serverTimeMs: Date.now() }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      },
    });
    const daemon = createClientRenderDaemon({
      fetchImpl,
      renderer: {
        async render() {
          throw new Error('WebGL context lost');
        },
      },
      webglAvailable: () => true,
      pageVisible: () => true,
      clientKey: 'client-key-web-0003',
      setIntervalImpl: (() => 0) as unknown as typeof setInterval,
      clearIntervalImpl: (() => undefined) as unknown as typeof clearInterval,
    });
    await daemon.start();
    await daemon.tick();
    const deadline = Date.now() + 2_000;
    while (daemon.status().failed === 0 && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    expect(daemon.status().failed).toBe(1);
    expect(requests.some((request) => request.url.endsWith('/release'))).toBe(true);
  });
});


describe('客户端版本与取消', () => {
  it('版本清单不一致：只刷新一次，不注册、不领取', async () => {
    let reloads = 0;
    const { fetchImpl, requests } = fakeFetch({
      versions: () =>
        new Response(
          JSON.stringify({
            protocolVersion: 1,
            expected: { ...CLAY_RENDER_VERSION_MANIFEST, rendererVersion: 'clay-client/web-old' },
            clientRendererVersion: 'clay-client/web-old',
            serverTimeMs: Date.now(),
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        ),
    });
    const daemon = createClientRenderDaemon({
      fetchImpl,
      renderer: fakeRenderer(claimTask()),
      webglAvailable: () => true,
      pageVisible: () => true,
      clientKey: 'client-key-web-version-1',
      reload: () => {
        reloads += 1;
      },
      setIntervalImpl: (() => 0) as unknown as typeof setInterval,
      clearIntervalImpl: (() => undefined) as unknown as typeof clearInterval,
    });
    await daemon.start();
    expect(reloads).toBe(1);
    expect(requests.some((request) => request.url.endsWith('/render-clients/register'))).toBe(false);
    expect(daemon.status().state).toBe('disabled');
  });

  it('注册 409 版本不一致：刷新页面并停止领取', async () => {
    let reloads = 0;
    const { fetchImpl, requests } = fakeFetch({
      register: () =>
        new Response(
          JSON.stringify({ errors: [{ message: 'CLAY_RENDER_VERSION_MISMATCH', needReload: true }] }),
          { status: 409, headers: { 'content-type': 'application/json' } },
        ),
    });
    const daemon = createClientRenderDaemon({
      fetchImpl,
      renderer: fakeRenderer(claimTask()),
      webglAvailable: () => true,
      pageVisible: () => true,
      clientKey: 'client-key-web-version-2',
      reload: () => {
        reloads += 1;
      },
      setIntervalImpl: (() => 0) as unknown as typeof setInterval,
      clearIntervalImpl: (() => undefined) as unknown as typeof clearInterval,
    });
    await daemon.start();
    expect(reloads).toBe(1);
    expect(requests.filter((request) => request.url.endsWith('/render-jobs/claim'))).toHaveLength(0);
  });

  it('心跳返回取消名单：客户端确认取消', async () => {
    const task = claimTask();
    const { fetchImpl, requests } = fakeFetch({
      heartbeat: () =>
        new Response(
          JSON.stringify({
            serverTimeMs: Date.now(),
            leaseTtlMs: 60_000,
            clientRenderEnabled: true,
            revoke: false,
            canceledTaskIds: [task.taskId],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        ),
    });
    const daemon = createClientRenderDaemon({
      fetchImpl,
      renderer: fakeRenderer(task),
      webglAvailable: () => true,
      pageVisible: () => true,
      clientKey: 'client-key-web-cancel-1',
      setIntervalImpl: (() => 0) as unknown as typeof setInterval,
      clearIntervalImpl: (() => undefined) as unknown as typeof clearInterval,
    });
    await daemon.start();
    await daemon.heartbeat();
    expect(requests.some((request) => request.url.endsWith(`/render-jobs/${task.taskId}/cancel-ack`))).toBe(true);
  });

  it('领取任务版本期望不一致：抛专用错误并由 daemon 刷新', () => {
    const task = claimTask({ expectedVersions: { ...CLAY_RENDER_VERSION_MANIFEST, threeVersion: '0.180.0' } });
    expect(() => assertClaimTaskUsable(task)).toThrow(ClientRenderVersionMismatchError);
  });

  it('领取响应版本不一致：daemon 刷新且不上传', async () => {
    const task = claimTask({ expectedVersions: { ...CLAY_RENDER_VERSION_MANIFEST, threeVersion: '0.180.0' } });
    let reloads = 0;
    let claims = 0;
    const { fetchImpl, requests } = fakeFetch({
      claim: () => {
        claims += 1;
        return new Response(JSON.stringify({ task: claims === 1 ? task : null, serverTimeMs: Date.now() }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      },
    });
    const daemon = createClientRenderDaemon({
      fetchImpl,
      renderer: fakeRenderer(task),
      webglAvailable: () => true,
      pageVisible: () => true,
      clientKey: 'client-key-web-version-3',
      reload: () => {
        reloads += 1;
      },
      setIntervalImpl: (() => 0) as unknown as typeof setInterval,
      clearIntervalImpl: (() => undefined) as unknown as typeof clearInterval,
    });
    await daemon.start();
    const deadline = Date.now() + 2_000;
    while (reloads === 0 && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    expect(reloads).toBe(1);
    expect(requests.some((request) => request.url.endsWith('/complete'))).toBe(false);
  });
});

describe('Worker 渲染协议', () => {
  it('Worker 返回产物：转换为渲染器端口产物并可释放', async () => {
    let terminated = 0;
    const worker = new EventTarget() as unknown as Worker & {
      postMessage(message: RenderWorkerRequest): void;
      terminate(): void;
    };
    worker.postMessage = (message: RenderWorkerRequest) => {
      const response: RenderWorkerResponse = {
        type: 'result',
        requestId: message.requestId,
        images: expectedViewsOf(message.task).map((view) => {
          const size = view === 'thumb' ? 512 : 1024;
          const bytes = viewBytes(view);
          return { view, width: size, height: size, mime: 'image/webp' as const, sha256: shaOf(bytes), bytes, renderMs: 1 };
        }),
      };
      queueMicrotask(() => worker.dispatchEvent(new MessageEvent('message', { data: response })));
    };
    worker.terminate = () => {
      terminated += 1;
    };
    const task = claimTask();
    const renderer = createWorkerClayRenderer({ createWorker: () => worker, timeoutMs: 1_000 });
    const images = await renderer.render(task);
    expect(images.size).toBe(task.views.length);
    expect(images.get('thumb')?.width).toBe(512);
    renderer.dispose?.();
    expect(terminated).toBe(1);
  });
});
