/**
 * 主线程侧的 Worker 渲染客户端：把领取任务转交 `render-client.worker.ts` 并等待结果。
 *
 * 职责：创建/复用单例模块 Worker、请求-响应关联、取消（terminate 后重建）与错误映射；
 * 对 daemon 暴露与 `ClayClientRenderer` 相同的端口，daemon 不需要感知是否使用 Worker。
 *
 * 边界：不做网络/注册/上传；不直接操作 three；Worker 不可用（浏览器不支持）时返回 null 由 daemon 回退主线程渲染。
 * 依赖方向：只依赖浏览器 Worker API 与同目录协议类型。
 *
 * 关键不变量：单客户端同一时间只有一个在途请求（daemon 串行）；Worker 崩溃后下一次渲染重建 Worker。
 */
import type { ClayRenderClaimTask, ClayRenderClientView } from '@guiwei/shared/schemas/clay-render-client';

import type { ClayClientRenderer, RenderedImageView } from './client-protocol';
import type { RenderWorkerImage, RenderWorkerRequest, RenderWorkerResponse } from './render-client.worker';

/** Worker 渲染器选项。 */
export interface WorkerClayRendererOptions {
  /** Worker 工厂（测试注入；缺省用 `new Worker(new URL(...))`）。 */
  readonly createWorker?: () => Worker;
  /** 单次渲染超时（毫秒；缺省 120s，与服务端最终五视图一致）。 */
  readonly timeoutMs?: number;
}

/** 浏览器是否支持模块 Worker + OffscreenCanvas（P0 客户端渲染前提）。 */
export function supportsRenderWorker(): boolean {
  return typeof Worker !== 'undefined' && typeof OffscreenCanvas !== 'undefined';
}

/** 创建默认模块 Worker。 */
function defaultCreateWorker(): Worker {
  return new Worker(new URL('./render-client.worker.ts', import.meta.url), { type: 'module' });
}

/**
 * 创建 Worker 渲染客户端。
 *
 * @param options Worker 工厂/超时（测试注入）。
 * @returns `ClayClientRenderer` 端口。
 */
export function createWorkerClayRenderer(options: WorkerClayRendererOptions = {}): ClayClientRenderer {
  const createWorker = options.createWorker ?? defaultCreateWorker;
  const timeoutMs = options.timeoutMs ?? 120_000;
  let worker: Worker | null = null;
  let sequence = 0;
  let pendingReject: ((error: Error) => void) | null = null;

  const dispose = (): void => {
    const reject = pendingReject;
    pendingReject = null;
    if (worker !== null) {
      worker.terminate();
      worker = null;
    }
    reject?.(new Error('客户端 Worker 已释放'));
  };

  return {
    dispose(): void {
      dispose();
    },
    async render(task: ClayRenderClaimTask): Promise<ReadonlyMap<ClayRenderClientView, RenderedImageView>> {
      if (worker === null) worker = createWorker();
      const current = worker;
      const requestId = (sequence += 1);
      const images = await new Promise<readonly RenderWorkerImage[]>((resolve, reject) => {
        pendingReject = reject;
        const timer = setTimeout(() => {
          cleanup();
          dispose();
          reject(new Error(`客户端 Worker 渲染超时（${timeoutMs}ms）`));
        }, timeoutMs);
        const onMessage = (event: MessageEvent<RenderWorkerResponse>): void => {
          const payload = event.data;
          if (payload.requestId !== requestId) return;
          cleanup();
          if (payload.type === 'result') resolve(payload.images);
          else reject(new Error(payload.message));
        };
        const onError = (event: ErrorEvent): void => {
          cleanup();
          dispose();
          reject(new Error(`客户端 Worker 崩溃：${event.message || 'unknown'}`));
        };
        const cleanup = (): void => {
          pendingReject = null;
          clearTimeout(timer);
          current.removeEventListener('message', onMessage);
          current.removeEventListener('error', onError);
        };
        current.addEventListener('message', onMessage);
        current.addEventListener('error', onError);
        const request: RenderWorkerRequest = { type: 'render', requestId, task };
        current.postMessage(request);
      });
      const map = new Map<ClayRenderClientView, RenderedImageView>();
      for (const image of images) {
        map.set(image.view, {
          view: image.view,
          width: image.width,
          height: image.height,
          mime: image.mime,
          sha256: image.sha256,
          renderMs: image.renderMs,
          bytes: image.bytes,
        });
      }
      return map;
    },
  };
}
