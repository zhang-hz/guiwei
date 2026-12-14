/**
 * 平台域 schema 的 OpenAPI 组件注册项（第二批：catalog/search/media/模型库/ai/notify/jobs/admin/home）。
 *
 * 职责：把 §7.8–§7.16 的域 DTO 登记为 `components.schemas`；组件名与 TS 导出名一致。
 *
 * 管理台（§7.16）使用 `AdminOps*` 契约：状态聚合（`AdminOpsStatus`）与一键操作
 * （`AdminOpsAction`/`AdminOpsActionRequest`/`AdminOpsActionParams`）；旧备份状态契约已删除。
 *
 * 权威文档：ADR-150；`docs/architecture/implementation/data-and-api.md` §7.8–§7.16；
 * 模型库契约以 `implementation/model-library.md` §11 与 `schemas/model-library.ts` 为准。
 *
 * 约束：新增 schema 必须在本文件登记；未登记 schema 被端点引用时构建失败。
 */
import type { OpenApiSchemaRegistration } from './types.js';

import * as admin from '../schemas/admin.js';
import * as ai from '../schemas/ai.js';
import * as catalog from '../schemas/catalog.js';
import * as home from '../schemas/home.js';
import * as jobs from '../schemas/jobs.js';
import * as media from '../schemas/media.js';
import * as modelLibrary from '../schemas/model-library.js';
import * as notify from '../schemas/notify.js';
import * as search from '../schemas/search.js';

/** 商品目录组件（§7.8）。 */
const CATALOG_SCHEMAS: readonly OpenApiSchemaRegistration[] = [
  { name: 'CatalogProduct', schema: catalog.CatalogProduct, description: '商品目录条目' },
  { name: 'ResolveQuery', schema: catalog.ResolveQuery, description: '条码解析查询参数' },
  { name: 'ResolveResponse', schema: catalog.ResolveResponse, description: '条码解析响应（含降级）' },
  { name: 'BarcodePrepareRequest', schema: catalog.BarcodePrepareRequest, description: '商品图准备请求' },
  { name: 'BarcodePrepareResponse', schema: catalog.BarcodePrepareResponse, description: '商品图准备响应' },
  { name: 'CatalogProductsQuery', schema: catalog.CatalogProductsQuery, description: '商品列表查询参数' },
  { name: 'CatalogProductListResponse', schema: catalog.CatalogProductListResponse, description: '商品列表响应' },
  { name: 'CatalogProductResponse', schema: catalog.CatalogProductResponse, description: '商品响应' },
  { name: 'FamilyProductRequest', schema: catalog.FamilyProductRequest, description: '家庭商品写入请求' },
  { name: 'FamilyProductPatchRequest', schema: catalog.FamilyProductPatchRequest, description: 'PATCH 家庭商品请求' },
  { name: 'ProductIdParams', schema: catalog.ProductIdParams, description: '商品 id 路径参数' },
  { name: 'MergeProductsRequest', schema: catalog.MergeProductsRequest, description: '商品合并请求（P1）' },
  { name: 'CatalogImportRequest', schema: catalog.CatalogImportRequest, description: '目录导入请求（P1）' },
  { name: 'JobOrCountResponse', schema: catalog.JobOrCountResponse, description: '导入结果（P1）' },
  { name: 'SnapshotSummary', schema: catalog.SnapshotSummary, description: '目录快照摘要（P1）' },
  { name: 'SnapshotListResponse', schema: catalog.SnapshotListResponse, description: '目录快照列表（P1）' },
];

/** 检索组件（§7.9）。 */
const SEARCH_SCHEMAS: readonly OpenApiSchemaRegistration[] = [
  { name: 'SearchQuery', schema: search.SearchQuery, description: '检索查询参数' },
  { name: 'SearchHit', schema: search.SearchHit, description: '检索命中项（含位置路径与深链）' },
  { name: 'SearchResponse', schema: search.SearchResponse, description: '检索响应（含降级 mode）' },
  { name: 'SuggestQuery', schema: search.SuggestQuery, description: '搜索建议查询参数' },
  { name: 'SuggestResponse', schema: search.SuggestResponse, description: '搜索建议响应' },
];

/** 媒体组件（§7.11）。 */
const MEDIA_SCHEMAS: readonly OpenApiSchemaRegistration[] = [
  { name: 'CreateUploadRequest', schema: media.CreateUploadRequest, description: '创建上传会话请求' },
  { name: 'CreateUploadResponse', schema: media.CreateUploadResponse, description: '创建上传会话响应' },
  { name: 'UploadContentResponse', schema: media.UploadContentResponse, description: '上传内容写入响应' },
  { name: 'UploadStatusResponse', schema: media.UploadStatusResponse, description: '上传会话状态响应' },
  { name: 'CompleteUploadRequest', schema: media.CompleteUploadRequest, description: '完成上传请求' },
  { name: 'CompleteUploadResponse', schema: media.CompleteUploadResponse, description: '完成上传响应' },
  { name: 'UploadPartResponse', schema: media.UploadPartResponse, description: '分片上传响应（P1）' },
  { name: 'UploadIdParams', schema: media.UploadIdParams, description: '上传会话 id 路径参数' },
  { name: 'FileIdParams', schema: media.FileIdParams, description: '文件 id 路径参数' },
  { name: 'UploadPartParams', schema: media.UploadPartParams, description: '分片路径参数（P1）' },
];

/** 模型库组件（`schemas/model-library.ts`；目录/工作台/命令/发行物/RuntimeProfile）。 */
const MODEL_LIBRARY_SCHEMAS: readonly OpenApiSchemaRegistration[] = [
  // 参数与查询
  { name: 'ModelLibraryModelParams', schema: modelLibrary.ModelLibraryModelParams, description: '模型 id 路径参数' },
  { name: 'ModelLibraryRevisionParams', schema: modelLibrary.ModelLibraryRevisionParams, description: '模型 revision 路径参数（modelId+contentDigest）' },
  { name: 'ModelLibraryTargetParams', schema: modelLibrary.ModelLibraryTargetParams, description: 'target 路径参数（modelId+targetId）' },
  { name: 'ModelLibraryRunParams', schema: modelLibrary.ModelLibraryRunParams, description: '生成运行路径参数' },
  { name: 'ModelLibraryBatchParams', schema: modelLibrary.ModelLibraryBatchParams, description: '生成批次路径参数' },
  { name: 'ModelAssetParams', schema: modelLibrary.ModelAssetParams, description: '内容寻址资产路径参数（sha256）' },
  { name: 'ModelCatalogQuery', schema: modelLibrary.ModelCatalogQuery, description: '模型目录查询参数（scope/q/category/tag/limit）' },
  { name: 'WorkbenchQuery', schema: modelLibrary.WorkbenchQuery, description: '工作台模型列表查询参数（scope/status/limit）' },
  { name: 'ModelRevisionListQuery', schema: modelLibrary.ModelRevisionListQuery, description: 'revision 列表查询参数（审核状态/limit）' },
  { name: 'ModelTargetListQuery', schema: modelLibrary.ModelTargetListQuery, description: 'target 列表查询参数（状态/limit）' },
  { name: 'ModelBatchListQuery', schema: modelLibrary.ModelBatchListQuery, description: '批次列表查询参数（模型/limit）' },
  { name: 'ModelAssetStageQuery', schema: modelLibrary.ModelAssetStageQuery, description: '导入资产暂存查询参数（mime）' },

  // 请求体
  { name: 'CreateModelRequest', schema: modelLibrary.CreateModelRequest, description: '创建模型请求（作用域/名称/分类/标签/尺寸）' },
  { name: 'UpdateModelMetadataRequest', schema: modelLibrary.UpdateModelMetadataRequest, description: '模型元数据更新请求' },
  { name: 'CreateModelTargetRequest', schema: modelLibrary.CreateModelTargetRequest, description: '创建生成 target 请求（目标规格快照）' },
  { name: 'CreateModelBatchRequest', schema: modelLibrary.CreateModelBatchRequest, description: '创建生成批次请求' },
  { name: 'AddModelTargetToBatchRequest', schema: modelLibrary.AddModelTargetToBatchRequest, description: '向批次追加 target 请求' },
  { name: 'ReviewModelRevisionRequest', schema: modelLibrary.ReviewModelRevisionRequest, description: 'revision 审核请求' },
  { name: 'PublishModelRevisionRequest', schema: modelLibrary.PublishModelRevisionRequest, description: 'revision 发布请求' },
  { name: 'PreviewConfirmModelRequest', schema: modelLibrary.PreviewConfirmModelRequest, description: '家庭预览确认请求' },
  { name: 'ContinueModelRunRequest', schema: modelLibrary.ContinueModelRunRequest, description: '继续生成运行请求（反馈文本）' },
  { name: 'ModelReleaseImportPreviewRequest', schema: modelLibrary.ModelReleaseImportPreviewRequest, description: '发行物导入预检请求（manifest）' },
  { name: 'ModelReleaseImportApplyRequest', schema: modelLibrary.ModelReleaseImportApplyRequest, description: '发行物导入应用请求（manifest+计划摘要）' },
  { name: 'ModelProfilePreflightRequest', schema: modelLibrary.ModelProfilePreflightRequest, description: 'RuntimeProfile 切换预检请求' },
  { name: 'ModelProfileCutoverRequest', schema: modelLibrary.ModelProfileCutoverRequest, description: 'RuntimeProfile 原子切换请求' },

  // 响应与视图
  { name: 'ModelCatalogListResponse', schema: modelLibrary.ModelCatalogListResponse, description: '模型目录页' },
  { name: 'ModelCatalogItem', schema: modelLibrary.ModelCatalogItem, description: '模型目录条目（当前发布 revision 摘要）' },
  { name: 'WorkbenchModelListResponse', schema: modelLibrary.WorkbenchModelListResponse, description: '工作台模型列表页' },
  { name: 'WorkbenchModelView', schema: modelLibrary.WorkbenchModelView, description: '工作台模型视图（作用域/派生状态/target 摘要）' },
  { name: 'ModelLibraryDetail', schema: modelLibrary.ModelLibraryDetail, description: '模型库详情（元数据+当前 revision+审核/绑定摘要）' },
  { name: 'ModelRevisionListResponse', schema: modelLibrary.ModelRevisionListResponse, description: 'revision 列表页' },
  { name: 'ModelRevisionSummary', schema: modelLibrary.ModelRevisionSummary, description: 'revision 摘要（内容摘要/审核状态/资产引用）' },
  { name: 'ModelRevisionManifest', schema: modelLibrary.ModelRevisionManifest, description: 'revision manifest（资产引用/尺寸/评价摘要）' },
  { name: 'ModelTargetListResponse', schema: modelLibrary.ModelTargetListResponse, description: 'target 列表页' },
  { name: 'ModelTargetView', schema: modelLibrary.ModelTargetView, description: 'target 视图（状态/规格/最近运行）' },
  { name: 'ModelBatchListResponse', schema: modelLibrary.ModelBatchListResponse, description: '批次列表页' },
  { name: 'ModelBatchView', schema: modelLibrary.ModelBatchView, description: '批次视图（状态/进度/计数）' },
  { name: 'ModelBatchDetailView', schema: modelLibrary.ModelBatchDetailView, description: '批次详情（含批次内 target）' },
  { name: 'ModelRunView', schema: modelLibrary.ModelRunView, description: '生成运行视图（阶段/进度/候选/失败原因）' },
  { name: 'ModelReferencesView', schema: modelLibrary.ModelReferencesView, description: '删除前置引用清单' },
  { name: 'StartModelRunResponse', schema: modelLibrary.StartModelRunResponse, description: '启动运行响应（202 + runId）' },
  { name: 'ModelRunCommandResponse', schema: modelLibrary.ModelRunCommandResponse, description: '运行命令受理响应（202 + runId/status）' },
  { name: 'PreviewConfirmModelResponse', schema: modelLibrary.PreviewConfirmModelResponse, description: '预览确认响应（详情+绑定摘要）' },
  { name: 'ModelLibraryStateView', schema: modelLibrary.ModelLibraryStateView, description: '系统模型库状态' },
  { name: 'ModelLibraryHealthView', schema: modelLibrary.ModelLibraryHealthView, description: '系统模型库健康' },
  { name: 'ModelReleaseExportResponse', schema: modelLibrary.ModelReleaseExportResponse, description: '发行物导出响应（manifest+资产清单）' },
  { name: 'ModelReleasePackageUploadResponse', schema: modelLibrary.ModelReleasePackageUploadResponse, description: '发行物整包上传响应（服务端解包校验并暂存全部资产）' },
  { name: 'ModelReleasePlanView', schema: modelLibrary.ModelReleasePlanView, description: '发行物导入计划（新增/更新/冲突）' },
  { name: 'ModelReleaseApplyResponse', schema: modelLibrary.ModelReleaseApplyResponse, description: '发行物导入应用结果' },
  { name: 'ModelProfilePlanView', schema: modelLibrary.ModelProfilePlanView, description: 'RuntimeProfile 切换计划' },
  { name: 'ModelProfileCutoverResponse', schema: modelLibrary.ModelProfileCutoverResponse, description: 'RuntimeProfile 切换结果' },
  { name: 'ModelAssetStageResponse', schema: modelLibrary.ModelAssetStageResponse, description: '导入资产暂存结果（digest/字节/mime）' },
];

/** AI 组件（§7.10）。 */
const AI_SCHEMAS: readonly OpenApiSchemaRegistration[] = [
  { name: 'RecognizedDraft', schema: ai.RecognizedDraft, description: 'AI 识别草稿' },
  { name: 'AiMode', schema: ai.AiMode, description: 'AI 草稿模式（draft/disabled/degraded）' },
  { name: 'RecognizeRequest', schema: ai.RecognizeRequest, description: '拍照识别请求' },
  { name: 'RecognizeResponse', schema: ai.RecognizeResponse, description: '拍照识别响应' },
  { name: 'ModelSuggestionReason', schema: ai.ModelSuggestionReason, description: '模型建议空结果原因码' },
  { name: 'ModelSuggestion', schema: ai.ModelSuggestion, description: '模型建议（服务端映射后的模型、作用域与当前 revision）' },
  { name: 'ModelSuggestionRequest', schema: ai.ModelSuggestionRequest, description: '模型建议请求（合并后的草稿名称/分类/标签）' },
  { name: 'ModelSuggestionResponse', schema: ai.ModelSuggestionResponse, description: '模型建议响应（建议或合法空结果）' },
  { name: 'AiCompletionField', schema: ai.AiCompletionField, description: 'AI 补全字段（P1）' },
  { name: 'CompleteItemRequest', schema: ai.CompleteItemRequest, description: 'AI 补全请求（P1）' },
  { name: 'CompleteItemResponse', schema: ai.CompleteItemResponse, description: 'AI 补全响应（P1）' },
  { name: 'StorageAdviceRequest', schema: ai.StorageAdviceRequest, description: '收纳建议请求（P1）' },
  { name: 'StorageAdviceResponse', schema: ai.StorageAdviceResponse, description: '收纳建议响应（P1）' },
  { name: 'AiSearchRequest', schema: ai.AiSearchRequest, description: 'AI 找物请求' },
  { name: 'AiSearchResponse', schema: ai.AiSearchResponse, description: 'AI 找物响应' },
  { name: 'AiUsageResponse', schema: ai.AiUsageResponse, description: 'AI 用量响应' },
  { name: 'VoiceRequest', schema: ai.VoiceRequest, description: '语音输入请求（P2）' },
  { name: 'VoiceResponse', schema: ai.VoiceResponse, description: '语音转写响应（P2）' },
];

/** 通知与提醒组件（§7.13）。 */
const NOTIFY_SCHEMAS: readonly OpenApiSchemaRegistration[] = [
  { name: 'Notification', schema: notify.Notification, description: '站内通知' },
  { name: 'NotificationsQuery', schema: notify.NotificationsQuery, description: '通知列表查询参数' },
  { name: 'NotificationListResponse', schema: notify.NotificationListResponse, description: '通知列表响应' },
  { name: 'NotificationResponse', schema: notify.NotificationResponse, description: '通知响应' },
  { name: 'ReadAllResponse', schema: notify.ReadAllResponse, description: '全部已读响应' },
  { name: 'ClearNotificationsResponse', schema: notify.ClearNotificationsResponse, description: '全部清空响应' },
  { name: 'NotificationIdParams', schema: notify.NotificationIdParams, description: '通知 id 路径参数' },
  { name: 'Reminder', schema: notify.Reminder, description: '提醒规则' },
  { name: 'ReminderListResponse', schema: notify.ReminderListResponse, description: '提醒列表响应' },
  { name: 'ReminderResponse', schema: notify.ReminderResponse, description: '提醒响应' },
  { name: 'ReminderPatchRequest', schema: notify.ReminderPatchRequest, description: '修改提醒规则请求' },
  { name: 'ReminderIdParams', schema: notify.ReminderIdParams, description: '提醒 id 路径参数' },
];

/** 任务组件（§7.14）。 */
const JOB_SCHEMAS: readonly OpenApiSchemaRegistration[] = [
  { name: 'JobError', schema: jobs.JobError, description: '任务错误体' },
  { name: 'Job', schema: jobs.Job, description: '异步任务 DTO' },
  { name: 'JobResponse', schema: jobs.JobResponse, description: '任务响应' },
  { name: 'JobIdParams', schema: jobs.JobIdParams, description: '任务 id 路径参数' },
];

/** 管理台组件（§7.16）。 */
const ADMIN_SCHEMAS: readonly OpenApiSchemaRegistration[] = [
  { name: 'AdminStatsResponse', schema: admin.AdminStatsResponse, description: '管理台统计响应' },
  { name: 'AdminItemsQuery', schema: admin.AdminItemsQuery, description: '管理台物品查询参数' },
  { name: 'AdminItemsResponse', schema: admin.AdminItemsResponse, description: '管理台物品表格响应' },
  { name: 'BulkItemAction', schema: admin.BulkItemAction, description: '批量操作类型' },
  { name: 'BulkItemsRequest', schema: admin.BulkItemsRequest, description: '批量物品操作请求' },
  { name: 'BulkItemsResponse', schema: admin.BulkItemsResponse, description: '批量物品操作响应' },
  { name: 'AdminExportQuery', schema: admin.AdminExportQuery, description: '管理台导出查询' },
  { name: 'AdminExportResponse', schema: admin.AdminExportResponse, description: '管理台导出响应' },
  { name: 'AdminJobsQuery', schema: admin.AdminJobsQuery, description: '管理台任务查询参数' },
  { name: 'AdminJobsResponse', schema: admin.AdminJobsResponse, description: '管理台任务列表响应' },
  { name: 'AdminAuditQuery', schema: admin.AdminAuditQuery, description: '审计查询参数（P1）' },
  { name: 'AdminAuditEntry', schema: admin.AdminAuditEntry, description: '审计条目（P1）' },
  { name: 'AdminAuditResponse', schema: admin.AdminAuditResponse, description: '管理台审计响应（P1）' },
  { name: 'AdminUserStatus', schema: admin.AdminUserStatus, description: '管理端账号状态' },
  { name: 'AdminUser', schema: admin.AdminUser, description: '管理端用户目录条目（不含密码/凭据）' },
  { name: 'AdminUsersResponse', schema: admin.AdminUsersResponse, description: '管理端用户目录响应' },
  { name: 'AdminUserResponse', schema: admin.AdminUserResponse, description: '管理端单个用户响应' },
  { name: 'AdminUsersQuery', schema: admin.AdminUsersQuery, description: '管理端用户目录查询参数' },
  { name: 'CreateAdminUserRequest', schema: admin.CreateAdminUserRequest, description: '管理端添加用户请求' },
  { name: 'AdminUsernamePatch', schema: admin.AdminUsernamePatch, description: '管理端改用户名请求' },
  { name: 'AdminPasswordPatch', schema: admin.AdminPasswordPatch, description: '管理端改密码请求' },
  { name: 'AdminUserIdParams', schema: admin.AdminUserIdParams, description: '管理端用户 id 路径参数' },
  { name: 'StorageStatsResponse', schema: admin.StorageStatsResponse, description: '存储统计响应' },
  { name: 'AdminOpsStatus', schema: admin.AdminOpsStatus, description: '运维中心聚合状态（admin 只读；各区块可降级为 null + warnings）' },
  { name: 'AdminOpsAction', schema: admin.AdminOpsAction, description: '运维中心一键操作状态（队列/执行/结果）' },
  { name: 'AdminOpsActionRequest', schema: admin.AdminOpsActionRequest, description: '运维中心一键操作请求（动作白名单）' },
  { name: 'AdminOpsActionParams', schema: admin.AdminOpsActionParams, description: '运维操作 requestId 路径参数（UUID）' },
  { name: 'ImportTemplateColumn', schema: admin.ImportTemplateColumn, description: '导入模板列定义' },
  { name: 'ImportTemplateResponse', schema: admin.ImportTemplateResponse, description: '导入模板响应（物品侧映射）' },
  { name: 'ImportPreviewResponse', schema: admin.ImportPreviewResponse, description: '导入预览响应（P1）' },
  { name: 'ImportPreviewRequest', schema: admin.ImportPreviewRequest, description: '导入预览请求（P1）' },
  { name: 'ImportApplyRequest', schema: admin.ImportApplyRequest, description: '导入应用请求（P1）' },
  { name: 'ImportApplyResponse', schema: admin.ImportApplyResponse, description: '导入应用响应（批次与逐行结果）' },
  { name: 'ImportBatchParams', schema: admin.ImportBatchParams, description: '导入批次路径参数' },
  { name: 'ImportRollbackResponse', schema: admin.ImportRollbackResponse, description: '导入回滚响应' },
];

/** 首页组件（§7.15）。 */
const HOME_SCHEMAS: readonly OpenApiSchemaRegistration[] = [
  { name: 'HomeCounts', schema: home.HomeCounts, description: '首页计数' },
  { name: 'HomeSummaryResponse', schema: home.HomeSummaryResponse, description: '首页聚合响应' },
];

/** 平台域 schema 的全部组件注册项。 */
export const PLATFORM_SCHEMAS: readonly OpenApiSchemaRegistration[] = [
  ...CATALOG_SCHEMAS,
  ...SEARCH_SCHEMAS,
  ...MEDIA_SCHEMAS,
  ...MODEL_LIBRARY_SCHEMAS,
  ...AI_SCHEMAS,
  ...NOTIFY_SCHEMAS,
  ...JOB_SCHEMAS,
  ...ADMIN_SCHEMAS,
  ...HOME_SCHEMAS,
];
