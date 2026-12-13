/**
 * Clay 模型域模块入口：编译端口、渲染客户端、内容服务与领域错误。
 *
 * 边界：本模块只提供后端服务与端口；路由/worker 组合根在 `apps/api`、`apps/worker`。
 * 导出策略：领域类型/错误/仓储/服务全量导出；渲染客户端只导出对外类与配置类型，
 * 避免与领域类型的哈希工具重名（协议符号从 `render-client.js` 子路径按需引用）。
 */
export * from './types.js';
export * from './audit.js';
export * from './model-library/index.js';
export * from './errors.js';
export * from './repository.js';
export * from './revision-service.js';
export * from './compiler-client.js';
export { ClayRenderClient } from './render-client.js';
export type {
  ClayRenderClientConfig,
  ClayRenderClientDeps,
  ClayRenderOptions,
  ClayRenderOverrides,
  ClayRenderPurpose,
  ClayRenderResult,
  ClayRenderViewId,
} from './render-client.js';
export * from './generation-request.js';
export * from './generation-deps.js';
export { executeClayGenerateJob } from './generation-job.js';
export * from './generation-model-library.js';
export * from './review-port.js';
export * from './render-enqueue.js';
export type {
  ClayRenderPort,
  ClayRenderRequest,
  ClayRenderResult as ClayAuthoringRenderResult,
  ClayCompileStats,
  ClayCompileSuccess,
  ClayDraftPort,
  ClayDraftCreateInput,
  ClayDraftReviseInput,
  ClayDraftResult,
  ClayImageIdentity,
  ClayTargetSnapshot,
} from './authoring/ports.js';
export type {
  ClayBudgetLedger,
  ClayRunStage,
  ClayAuthoringStage,
  ClayToolUsage,
  ClayWorkspaceSnapshot,
  ClayRunCheckpoint,
  ClayAuthoringSuccess,
  ClayAuthoringWaiting,
} from './authoring/run-types.js';
export type { ClayVersionVector } from '@guiwei/shared';
export * from './author-model-port.js';
export * from './authoring-render-port.js';
export * from './author-gateway.js';
export * from './render-job.js';
export * from './render-lease-config.js';
export * from './render-lease.js';
export * from './render-lease-repository.js';
export * from './render-client-registry.js';
export * from './render-task-service.js';
export * from './run-commands.js';
export * from './workspace-repository.js';
export * from './run-convergence.js';
export * from './run-command-job.js';
export { CLAY_AUTHORING_STAGES } from './authoring/run-types.js';
