/**
 * 模型库领域模块入口：Model/Revision/Target/Batch/Run 命令服务与只读投影服务。
 *
 * 职责：对外暴露模型库服务集合与领域类型/错误/纯函数；HTTP 路由与 Worker 端口只经本入口装配，
 * 不直接依赖仓储 SQL 或 `library_state` 行锁细节。
 *
 * 边界：不包含路由、Fastify 插件与组合根读取 `process.env`；内容生产链/物品绑定/媒体资产通过
 * 端口注入，未装配的端口由命令 fail-closed（`NOT_READY`），不静默降级。
 *
 * 依赖方向：允许依赖 `db/*`、`@guiwei/shared` 与本地子模块；禁止依赖 `apps/*`、路由与内容链内部。
 *
 * 关键不变量：见 `docs/architecture/implementation/model-library.md` §14；服务集合无状态，
 * 每个命令自行开启并提交一个事务。
 *
 * 权威文档：`docs/architecture/implementation/model-library.md` §2–§11。
 */
import { ModelLibraryCatalogService } from './catalog-service.js';
import { ModelLibraryModelService } from './model-service.js';
import { ModelLibraryProfileService } from './profile-service.js';
import { ModelLibraryReleaseService } from './release-service.js';
import { ModelLibraryWorkbenchService } from './workbench-service.js';
import type { ModelLibraryServiceDeps } from './service-support.js';

/** 模型库服务集合。 */
export interface ModelLibraryServices {
  /** Model/Revision 命令与端口回调。 */
  readonly models: ModelLibraryModelService;
  /** target/batch/run 工作台命令与查询。 */
  readonly workbench: ModelLibraryWorkbenchService;
  /** 目录/详情/revision 列表/引用/环境读视图。 */
  readonly catalog: ModelLibraryCatalogService;
  /** 发行链：导出、导入 dry-run/apply、导入资产暂存与发行链状态。 */
  readonly release: ModelLibraryReleaseService;
  /** RuntimeProfile：preflight 与原子 cutover。 */
  readonly profile: ModelLibraryProfileService;
}

/**
 * 装配模型库服务集合（无状态；同一依赖容器可复用）。
 *
 * @param deps 事务边界、端口与时钟。
 * @returns 服务集合。
 */
export function createModelLibraryServices(deps: ModelLibraryServiceDeps): ModelLibraryServices {
  return {
    models: new ModelLibraryModelService(deps),
    workbench: new ModelLibraryWorkbenchService(deps),
    catalog: new ModelLibraryCatalogService(deps),
    release: new ModelLibraryReleaseService(deps),
    profile: new ModelLibraryProfileService(deps),
  };
}

export * from './types.js';
export * from './errors.js';
export * from './permissions.js';
export * from './content.js';
export * from './views.js';
export * from './binding-read.js';
export * from './service-support.js';
export * from './publish-gate.js';
export * from './target-spec.js';
export * from './release-manifest.js';
export * from './release-assets.js';
export * from './release-service.js';
export * from './profile-service.js';
export { selectReleaseStatusCounts } from './release-repository.js';
export type { ReleaseStatusCounts } from './release-repository.js';
export * from './generation-port.js';
export * from './run-reconciler.js';
export { ModelLibraryModelService } from './model-service.js';
export { ModelLibraryWorkbenchService } from './workbench-service.js';
export { decodeCatalogCursor, encodeCatalogCursor } from './cursors.js';
export { ModelLibraryCatalogService } from './catalog-service.js';
export {
  MODEL_LIBRARY_WRITE_LOCK,
  bumpCatalogVersion,
  clearReleaseDigest,
  lockLibraryState,
  moveModelPointer,
  promoteModelToSystem,
  selectCurrentRevision,
  selectLibraryState,
  selectModel,
  selectModelCounts,
  tryLockModelLibraryWrite,
} from './repository.js';
export type { ModelCounts } from './repository.js';
export {
  ACTIVE_RUN_STATUSES,
  ACTIVE_TARGET_STATUSES,
  countActiveRuns,
  countActiveTargets,
  countGlobalActiveRuns,
  lockBatch,
  lockRun,
  lockTarget,
  selectActiveRuns,
  selectBatch,
  selectBatchTargets,
  selectLatestTargets,
  selectRun,
  selectRunByTarget,
  setRunExecutionRef,
  selectTarget,
  selectTargetById,
} from './workbench-repository.js';
export { selectCurrentRevisions, selectPendingReviewCounts } from './read-repository.js';
export { selectCatalogPage } from './catalog-read-repository.js';
export type { CatalogRow } from './catalog-read-repository.js';
export { listBatches, selectBatchModelIds } from './batch-read-repository.js';
