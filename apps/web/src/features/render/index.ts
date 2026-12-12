/**
 * `features/render` 公共入口：客户端优先渲染（P0）协议/Worker 渲染器/daemon。
 *
 * 使用方（壳层）：用户登录且进入模型库/生成页面后调用 `startClientRenderDaemon()`；
 * 页面卸载或登出调用 `stopClientRenderDaemon()`。灰度关闭/WebGL 不可用时 daemon 静默不工作，
 * 渲染任务自动由服务端兜底（不阻塞任何业务）。
 */
export {
  CLAY_WEB_CLIENT_RENDERER_VERSION,
  buildUploadReceipt,
  describeClientPlatform,
  encodeUploadFrame,
  expectedViewsOf,
  purposeLabel,
  sha256HexBrowser,
} from './client-protocol';
export type { ClayClientRenderer, RenderedImageView } from './client-protocol';
export { CLAY_WEB_RENDERER_VERSION, createThreeClayClientRenderer, isWebglAvailable } from './clay-client-renderer';
export type { ThreeClayClientRendererOptions } from './clay-client-renderer';
export {
  createClientRenderDaemon,
  decideDaemonAction,
  resolveClientKey,
  startClientRenderDaemon,
  stopClientRenderDaemon,
} from './client-daemon';
export type { ClientRenderDaemon, ClientRenderDaemonOptions, DaemonState, DaemonStatus } from './client-daemon';
export type {
  ClayRenderClaimTask,
  ClayRenderClientConfigResponse,
  ClayRenderClientRegisterRequest,
  ClayRenderClientView,
  ClayRenderCompleteResponse,
  ClayRenderUploadReceipt,
} from '@guiwei/shared/schemas/clay-render-client';
