/**
 * 模型库 API 接口（`DataSource.modelLibrary` 的类型权威）。
 *
 * 职责：声明模型库目录/详情/工作台/发行链/RuntimeProfile 的传输形状；实现见
 * `http/model-library.ts`，页面经 `features/model-library` 的查询/变更 hooks 消费。
 *
 * 边界：只表达请求/响应形状与读写选项，不做权限判定、缓存或事务语义。
 * 依赖方向：`@guiwei/shared` 契约类型 + `../http/types`；禁止依赖页面/feature。
 */
import type {
  AddModelTargetToBatchRequest,
  ContinueModelRunRequest,
  CreateModelBatchRequest,
  CreateModelRequest,
  CreateModelTargetRequest,
  ModelAssetStageResponse,
  ModelBatchDetailView,
  ModelBatchListQuery,
  ModelBatchListResponse,
  ModelBatchView,
  ModelCatalogListResponse,
  ModelCatalogQuery,
  ModelLibraryDetail,
  ModelLibraryHealthView,
  ModelLibraryStateView,
  ModelProfileCutoverRequest,
  ModelProfileCutoverResponse,
  ModelProfilePlanView,
  ModelProfilePreflightRequest,
  ModelReferencesView,
  ModelReleaseApplyResponse,
  ModelReleaseExportResponse,
  ModelReleaseImportApplyRequest,
  ModelReleasePackageUploadResponse,
  ModelReleaseImportPreviewRequest,
  ModelReleasePlanView,
  ModelRevisionListQuery,
  ModelRevisionListResponse,
  ModelRevisionManifest,
  ModelRunView,
  ModelTargetListResponse,
  ModelTargetListQuery,
  ModelTargetView,
  PreviewConfirmModelRequest,
  PreviewConfirmModelResponse,
  PublishModelRevisionRequest,
  ReviewModelRevisionRequest,
  StartModelRunResponse,
  UpdateModelMetadataRequest,
  WorkbenchModelListResponse,
  WorkbenchQuery,
} from "@guiwei/shared";

import type { ReadOptions, ReadResult, WriteOptions, WriteResult } from "../http/types";


/**
 * 模型库 API：系统/家庭同构的目录、详情、工作台、发行链与 RuntimeProfile。
 *
 * 契约来源：`docs/architecture/implementation/model-library.md` §11 与
 * `packages/shared/src/schemas/model-library.ts`；本接口只声明传输形状，不做权限判定，
 * 也不复制服务端发布门禁/事务逻辑。
 *
 * 约束：
 * - 读方法接受 `ReadOptions`（取消 + ETag）；写方法接受 `WriteOptions`（If-Match + 幂等键）；
 * - 版本化写（元数据/发布/预览确认/提升/删除）的 `ifMatch` 来自上一次读到的模型 `version`；
 * - 发行物导入 apply 与 Profile cutover 以预演返回的 `planDigest` 作前置条件；
 * - 方法失败一律抛 `AppError`（按 stable code 映射文案），不返回 `{ok:false}`。
 *
 * 边界：`stageAsset` 是唯一二进制写（发行物导入前的资产暂存），其余均为 JSON。
 */
export interface ModelLibraryApi {
  /** 目录读：`scope` 缺省返回可见的 system + 本家庭 family；服务端游标分页与 ETag。 */
  listCatalog(
    query?: ModelCatalogQuery,
    options?: ReadOptions,
  ): Promise<ReadResult<ModelCatalogListResponse>>;
  /** 工作台模型列表：执行者可管理的模型与派生状态；viewer 403。 */
  listWorkbench(
    query?: WorkbenchQuery,
    options?: ReadOptions,
  ): Promise<ReadResult<WorkbenchModelListResponse>>;
  /** 模型详情：公开元数据、当前 revision 投影、`manageable`；草稿仅管理者可见。 */
  getModel(modelId: string, options?: ReadOptions): Promise<ReadResult<ModelLibraryDetail>>;
  /** 工作台 revision 列表（身份摘要 + 审核状态；管理者）。 */
  listRevisions(
    modelId: string,
    query?: ModelRevisionListQuery,
    options?: ReadOptions,
  ): Promise<ReadResult<ModelRevisionListResponse>>;
  /** 精确 revision manifest（资产清单、版本向量、审核当前状态；不含 Source）。 */
  getRevision(
    modelId: string,
    contentDigest: string,
    options?: ReadOptions,
  ): Promise<ReadResult<ModelRevisionManifest>>;
  /** 模型 target 列表（管理者；`createdAt DESC`）。 */
  listTargets(
    modelId: string,
    query?: ModelTargetListQuery,
    options?: ReadOptions,
  ): Promise<ReadResult<ModelTargetListResponse>>;
  /** Run 视图：状态、阶段、等待原因、候选预览引用与错误摘要。 */
  getRun(runId: string, options?: ReadOptions): Promise<ReadResult<ModelRunView>>;
  /** 批次列表（管理者；可按模型过滤）。 */
  listBatches(
    query?: ModelBatchListQuery,
    options?: ReadOptions,
  ): Promise<ReadResult<ModelBatchListResponse>>;
  /** 批次详情（含逐项 target 状态；批次状态由 target 汇总）。 */
  getBatch(batchId: string, options?: ReadOptions): Promise<ReadResult<ModelBatchDetailView>>;
  /** 删除前置引用清单：绑定数、未终结 target 与活跃 run。 */
  getReferences(modelId: string, options?: ReadOptions): Promise<ReadResult<ModelReferencesView>>;

  /** 创建模型（草稿；家庭作用域从会话取，请求体不得携带 familyId）。 */
  createModel(
    input: CreateModelRequest,
    options?: WriteOptions,
  ): Promise<WriteResult<ModelLibraryDetail>>;
  /** 编辑公开元数据（立即生效并推进目录版本）。 */
  updateModelMetadata(
    modelId: string,
    input: UpdateModelMetadataRequest,
    options: WriteOptions,
  ): Promise<WriteResult<ModelLibraryDetail>>;
  /** 硬删除模型（引用守卫 409 `MODEL_IN_USE`；成功后 204 无响应体）。 */
  deleteModel(modelId: string, options: WriteOptions): Promise<WriteResult<void>>;
  /** 创建生产 target（同一模型同时至多一个未终结 target）。 */
  createTarget(
    modelId: string,
    input: CreateModelTargetRequest,
    options?: WriteOptions,
  ): Promise<WriteResult<ModelTargetView>>;
  /** 启动 run（每个 target 至多一个 run；重试=新建 target+run）。 */
  startRun(
    modelId: string,
    targetId: string,
    options?: WriteOptions,
  ): Promise<WriteResult<StartModelRunResponse>>;
  /** 取消排队中的 target。 */
  cancelTarget(
    modelId: string,
    targetId: string,
    options?: WriteOptions,
  ): Promise<WriteResult<ModelTargetView>>;
  /** Run 继续（内容链报告等待补充要求时可用）。 */
  continueRun(
    runId: string,
    input: ContinueModelRunRequest,
    options?: WriteOptions,
  ): Promise<WriteResult<{ runId: string; status: "running" }>>;
  /** 重试检查（内容链报告检查未完成时可用）。 */
  checkRun(
    runId: string,
    options?: WriteOptions,
  ): Promise<WriteResult<{ runId: string; status: "running" }>>;
  /** 取消 run（执行中登记取消请求，终态 409 `MODEL_RUN_NOT_CANCELABLE`）。 */
  cancelRun(runId: string, options?: WriteOptions): Promise<WriteResult<ModelRunView>>;
  /** 创建批次（批次不进入目录、不构成发布语义）。 */
  createBatch(
    input: CreateModelBatchRequest,
    options?: WriteOptions,
  ): Promise<WriteResult<ModelBatchView>>;
  /** 把 target 加入批次（批次内模型需可管理）。 */
  addTargetToBatch(
    batchId: string,
    input: AddModelTargetToBatchRequest,
    options?: WriteOptions,
  ): Promise<WriteResult<ModelBatchView>>;
  /** 取消批次（未启动 target 置取消，运行中请求取消其 Run）。 */
  cancelBatch(batchId: string, options?: WriteOptions): Promise<WriteResult<ModelBatchView>>;
  /** 审核候选 revision（系统模型管理员；家庭模型预览确认前也可用）。 */
  reviewRevision(
    modelId: string,
    contentDigest: string,
    input: ReviewModelRevisionRequest,
    options?: WriteOptions,
  ): Promise<WriteResult<ModelRevisionManifest>>;
  /** 发布当前指针（系统模型：approved + 当前 profile + 资产完整）。 */
  publishModel(
    modelId: string,
    input: PublishModelRevisionRequest,
    options: WriteOptions,
  ): Promise<WriteResult<ModelLibraryDetail>>;
  /** 家庭预览确认：同事务批准 revision、移动当前指针并在关联物品时切换绑定。 */
  previewConfirmModel(
    modelId: string,
    input: PreviewConfirmModelRequest,
    options: WriteOptions,
  ): Promise<WriteResult<PreviewConfirmModelResponse>>;
  /** 家庭模型原地提升为系统作用域（管理员；无反向入口）。 */
  promoteModel(modelId: string, options: WriteOptions): Promise<WriteResult<ModelLibraryDetail>>;

  /** 环境级当前状态（管理员；RuntimeProfile、目录版本、计数）。 */
  getLibraryState(options?: ReadOptions): Promise<ReadResult<ModelLibraryStateView>>;
  /** 环境级健康视图（管理员只读；悬空绑定不可读时为 null）。 */
  getLibraryHealth(options?: ReadOptions): Promise<ReadResult<ModelLibraryHealthView>>;
  /** 导出当前系统集发行物（任一模型不满足门禁时整体 409）。 */
  exportRelease(options?: ReadOptions): Promise<WriteResult<ModelReleaseExportResponse>>;
  /** 导入预演（0 写）：新增/更新/移除/冲突、action 与 planDigest。 */
  previewReleaseImport(
    input: ModelReleaseImportPreviewRequest,
    options?: WriteOptions,
  ): Promise<WriteResult<ModelReleasePlanView>>;
  /** 导入应用（破坏性全量替换；冲突整包失败；no-op 返回 applied=false）。 */
  applyReleaseImport(
    input: ModelReleaseImportApplyRequest,
    options?: WriteOptions,
  ): Promise<WriteResult<ModelReleaseApplyResponse>>;
  /** 发行物整包上传（octet-stream；服务端解包校验并暂存全部资产，返回清单）。 */
  uploadReleasePackage(
    bytes: Blob,
    options?: WriteOptions,
  ): Promise<WriteResult<ModelReleasePackageUploadResponse>>;
  /** 发行物资产暂存（内容寻址；同摘要同内容幂等）。 */
  stageAsset(
    sha256Hex: string,
    bytes: Blob,
    mime: string,
    options?: WriteOptions,
  ): Promise<WriteResult<ModelAssetStageResponse>>;
  /** RuntimeProfile 升级 preflight（0 写）：映射、缺口、canApply 与 planDigest。 */
  preflightProfile(
    input: ModelProfilePreflightRequest,
    options?: WriteOptions,
  ): Promise<WriteResult<ModelProfilePlanView>>;
  /** RuntimeProfile 原子 cutover（planDigest + mappings；同 profile no-op）。 */
  cutoverProfile(
    input: ModelProfileCutoverRequest,
    options?: WriteOptions,
  ): Promise<WriteResult<ModelProfileCutoverResponse>>;
}

/** 通知与提醒规则。 */
