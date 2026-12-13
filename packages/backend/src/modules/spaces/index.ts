/**
 * 空间域（spaces）后端模块：房间、柜体、结构迁移、格位、收纳盒、场景与位置树。
 *
 * 职责：暴露 `SpaceService`（房间/柜体/结构修订）、`ContainerService`（格位与收纳盒）、
 * `SceneService`（场景 ETag/位置树/柜内分组）与领域工具；API 组合根把三服务注入依赖容器。
 *
 * 权威文档：`docs/architecture/implementation/data-and-api.md` §7.3–7.5；
 * `docs/architecture/backend/placement-and-capacity.md` §7–§8；backend.md §4.2、§6。
 */
export { SpaceService, SpaceDomainError, cabinetDto, cellDto, spaceNotFound, structureConflict, roomNotEmpty, type SpaceScope, type SpaceMeta, type SpaceServiceOptions } from './space-service.js';
export { ContainerService, containerDto, cellCapacityUsed, type ContainerServiceOptions } from './container-service.js';
export { SceneService, type SceneServiceOptions } from './scene-service.js';
export { defaultStructure, generateStructureCells, evaluateMigration, displayCapacity, sceneContentEtag, cellLabel } from './domain.js';
export {
  createItemLocationReader,
  type ItemLocationReaderOptions,
} from './location-reader.js';
export { createLabelContainerReader } from './label-reader.js';
export {
  SPACES_TRASH_CLEANUP_BATCH_LIMIT,
  SPACES_TRASH_PURGE_AUDIT_ACTION,
  SPACES_TRASH_RETENTION_DAYS,
  SpacesTrashCleanup,
  createSpacesTrashCleanup,
  purgeSpacesTrashBatchInTransaction,
  type SpacesTrashCleanupOptions,
  type SpacesTrashFileReleasePort,
  type SpacesTrashKind,
  type SpacesTrashPurgeBatchResult,
} from './trash-cleanup.js';
