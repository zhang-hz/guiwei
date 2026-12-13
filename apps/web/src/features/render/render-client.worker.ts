/**
 * 客户端渲染 Web Worker 入口：在离屏 OffscreenCanvas 上执行 `@guiwei/clay-render` 五视图渲染。
 *
 * 职责：接收主线程派发的渲染任务（只含 IR 与视图/身份，不含 Source），用与主线程/服务端相同的
 * 共享渲染代码生成 WebP 字节、sha256 与耗时，并把结果（含 Transferable）回传。
 *
 * 边界：不做网络请求、不注册客户端、不领取任务、不写存储；任务生命周期/上传由 daemon 负责。
 * 依赖方向：只依赖 `./clay-client-renderer`（共享 three 场景）与协议类型；禁止在 Worker 内复制几何/相机。
 *
 * 关键不变量：同一任务在同一 three/渲染器版本下必须得到相同 sha256；WebGL2 不可用时回传错误，
 * 由 daemon 释放任务并转服务端兜底；渲染中不读取 DOM。
 */
import { createThreeClayClientRenderer } from './clay-client-renderer';
import { sha256HexBrowser } from './client-protocol';
import type { ClayRenderClaimTask, ClayRenderClientView } from '@guiwei/shared/schemas/clay-render-client';

/** 主线程 → Worker 消息。 */
export interface RenderWorkerRequest {
  readonly type: 'render';
  readonly requestId: number;
  readonly task: ClayRenderClaimTask;
}

/** Worker → 主线程的单视图产物。 */
export interface RenderWorkerImage {
  readonly view: ClayRenderClientView;
  readonly width: number;
  readonly height: number;
  readonly mime: 'image/webp';
  readonly sha256: string;
  readonly renderMs: number;
  readonly bytes: Uint8Array;
}

/** Worker → 主线程结果。 */
export type RenderWorkerResponse =
  | { readonly type: 'result'; readonly requestId: number; readonly images: readonly RenderWorkerImage[] }
  | { readonly type: 'error'; readonly requestId: number; readonly message: string };

/** Worker 作用域最小接口（避免引入 WebWorker lib 与 DOM lib 的类型冲突）。 */
interface WorkerScope {
  onmessage: ((event: MessageEvent<RenderWorkerRequest>) => void) | null;
  postMessage(message: RenderWorkerResponse, transfer?: Transferable[]): void;
}

const scope = globalThis as unknown as WorkerScope;
const renderer = createThreeClayClientRenderer();

scope.onmessage = (event: MessageEvent<RenderWorkerRequest>) => {
  const request = event.data;
  if (request.type !== 'render') return;
  void (async () => {
    try {
      const rendered = await renderer.render(request.task);
      const images: RenderWorkerImage[] = [];
      const transfer: Transferable[] = [];
      for (const image of rendered.values()) {
        // 渲染器已计算 sha；这里只做尺寸/字节完整性校验，避免把损坏结果上传。
        if (image.bytes.byteLength === 0) throw new Error(`渲染结果为空的视图：${image.view}`);
        if (image.sha256 !== (await sha256HexBrowser(image.bytes))) {
          throw new Error(`渲染结果哈希不稳定：${image.view}`);
        }
        images.push({
          view: image.view,
          width: image.width,
          height: image.height,
          mime: image.mime,
          sha256: image.sha256,
          renderMs: image.renderMs,
          bytes: image.bytes,
        });
        transfer.push(image.bytes.buffer as ArrayBuffer);
      }
      scope.postMessage({ type: 'result', requestId: request.requestId, images }, transfer);
    } catch (error: unknown) {
      scope.postMessage({
        type: 'error',
        requestId: request.requestId,
        message: error instanceof Error ? error.message.slice(0, 300) : String(error).slice(0, 300),
      });
    }
  })();
};
