/**
 * 模型库共享契约：Model/Revision/Target/Batch/Run 视图、请求 schema、游标查询与资产引用。
 *
 * 职责：作为模型库 HTTP 契约的唯一机器可读真值（请求体、查询参数、路径参数、响应 DTO），
 * 服务端路由、管理台前端与契约测试都从本文件取 schema；服务端实现不复制第二套 DTO。
 *
 * 边界：只表达传输层形状与稳定枚举，不包含权限判定、事务语义或 SQL；`spec` 等由内容生产链
 * 解释的字段以 `z.record(z.string(), z.unknown())` 透传形状，未知内部字段不在此处再解释。
 * 不负责：生成/评价/渲染内部 DTO（由内容链模块拥有）、旧 Clay 模型域 DTO（随旧端点退役）。
 *
 * 依赖方向：只依赖 `zod` 与同目录 `common.ts`；禁止依赖服务端实现或数据库类型。
 *
 * 关键不变量：
 * - 摘要统一 `sha256:` + 64 位小写十六进制；
 * - 版本化写使用 `If-Match` 头（头语义在 HTTP 层），请求体不重复携带实体版本；
 * - 时间 ISO-8601 UTC；模型 id 与资产摘要不复用。
 *
 * 权威文档：`docs/architecture/implementation/model-library.md` §11；
 * 领域语义见 `docs/architecture/backend/model-library.md`。
 */
import { z } from 'zod';

import {
  CursorQuery,
  EmptyRequest,
  Page,
  Timestamp,
  Id,
} from './common.js';

/** 模型作用域：系统库或家庭库；同一套流程只按属性与权限过滤。 */
export const ModelLibraryScope = z.enum(['system', 'family']);
/** {@link ModelLibraryScope} 的 TypeScript 类型。 */
export type ModelLibraryScope = z.infer<typeof ModelLibraryScope>;

/** revision 当前审核状态（不是审批层级，也不保留审核历史）。 */
export const ModelReviewStatus = z.enum(['pending', 'approved', 'rejected']);
/** {@link ModelReviewStatus} 的 TypeScript 类型。 */
export type ModelReviewStatus = z.infer<typeof ModelReviewStatus>;

/** 工作台 target 状态；终态为 done/failed/cancelled。 */
export const ModelTargetStatus = z.enum([
  'queued',
  'running',
  'review_pending',
  'done',
  'failed',
  'cancelled',
]);
/** {@link ModelTargetStatus} 的 TypeScript 类型。 */
export type ModelTargetStatus = z.infer<typeof ModelTargetStatus>;

/** 工作台 batch 状态；由 target 汇总推进。 */
export const ModelBatchStatus = z.enum(['open', 'running', 'done', 'failed', 'cancelled']);
/** {@link ModelBatchStatus} 的 TypeScript 类型。 */
export type ModelBatchStatus = z.infer<typeof ModelBatchStatus>;

/** Run 状态；每个 target 至多一个 run（0..1），重试是新建 target+run。 */
export const ModelRunStatus = z.enum(['queued', 'running', 'succeeded', 'failed', 'cancelled']);
/** {@link ModelRunStatus} 的 TypeScript 类型。 */
export type ModelRunStatus = z.infer<typeof ModelRunStatus>;

/** 目录/工作台模型状态（由当前指针派生，不是数据库状态列）。 */
export const ModelDerivedStatus = z.enum(['draft', 'published']);
/** {@link ModelDerivedStatus} 的 TypeScript 类型。 */
export type ModelDerivedStatus = z.infer<typeof ModelDerivedStatus>;

/** 内容寻址摘要：`sha256:` 前缀 + 64 位小写十六进制。 */
export const ModelAssetDigest = z
  .string()
  .regex(/^sha256:[0-9a-f]{64}$/u, '必须是 sha256: + 64 位小写十六进制');
/** {@link ModelAssetDigest} 的 TypeScript 类型。 */
export type ModelAssetDigest = z.infer<typeof ModelAssetDigest>;

/**
 * revision 资产清单项。
 *
 * 约束：`role` 为四视图/cover/evidence/ir 之一；同一 revision 内 `digest` 可重复（不同角色复用同一
 * 字节），`ir` 项必须与 `irAssetDigest` 一致；`sizeBytes` 与媒体元数据一致，否则登记失败。
 */
export const ModelRevisionAsset = z.strictObject({
  /** 内容寻址摘要。 */
  digest: ModelAssetDigest,
  /** 资产角色。 */
  role: z.enum([
    'preview_hero',
    'preview_front',
    'preview_right',
    'preview_back',
    'preview_left',
    'cover',
    'evidence',
    'ir',
  ]),
  /** 同角色多资产时的稳定序号（从 0 开始）。 */
  ordinal: z.number().int().nonnegative(),
  /** 字节数；必须与媒体元数据一致。 */
  sizeBytes: z.number().int().nonnegative(),
  /** 媒体类型（如 image/webp、application/json）。 */
  mime: z.string().min(1).max(255),
});
/** {@link ModelRevisionAsset} 的 TypeScript 类型。 */
export type ModelRevisionAsset = z.infer<typeof ModelRevisionAsset>;

/** 测量摘要：三轴尺寸（cm）与几何统计；未知字段允许内容链扩展。 */
export const ModelMeasurements = z.record(z.string(), z.unknown());
/** {@link ModelMeasurements} 的 TypeScript 类型。 */
export type ModelMeasurements = z.infer<typeof ModelMeasurements>;

/** 版本向量（IR/Kit/编译器/渲染器/视图集/评价规则）；键集合由内容链定义。 */
export const ModelVersionVector = z.record(z.string(), z.unknown());
/** {@link ModelVersionVector} 的 TypeScript 类型。 */
export type ModelVersionVector = z.infer<typeof ModelVersionVector>;

/** 评价证据摘要（规则版本、唯一评分、九维问题摘要、证据资产摘要集合）。 */
export const ModelEvaluationSummary = z.record(z.string(), z.unknown());
/** {@link ModelEvaluationSummary} 的 TypeScript 类型。 */
export type ModelEvaluationSummary = z.infer<typeof ModelEvaluationSummary>;

/** 目录项当前 revision 投影。 */
export const ModelCatalogRevision = z.strictObject({
  /** revision 内容身份。 */
  contentDigest: ModelAssetDigest,
  /** 内容所属 RuntimeProfile。 */
  runtimeProfile: z.string().min(1).max(64),
  /** 预览图内容地址，按 hero/front/right/back/left 顺序；缺失视图省略。 */
  previewUrls: z.array(z.string()),
  /** 编译测量摘要。 */
  measurements: ModelMeasurements,
});
/** {@link ModelCatalogRevision} 的 TypeScript 类型。 */
export type ModelCatalogRevision = z.infer<typeof ModelCatalogRevision>;

/** 目录项：系统目录与家庭目录共用同一投影，唯一差异是查询过滤谓词。 */
export const ModelCatalogItem = z.strictObject({
  /** 模型 id。 */
  id: Id,
  /** 作用域。 */
  scope: ModelLibraryScope,
  /** 展示名（1–80 字符）。 */
  name: z.string().min(1).max(80),
  /** 简介（≤2000 字符）。 */
  description: z.string().max(2000).nullable(),
  /** 分类标识（≤64 字符）。 */
  category: z.string().max(64).nullable(),
  /** 标签（≤20 个、每个 ≤32 字符）。 */
  tags: z.array(z.string().max(32)).max(20),
  /** 目录封面地址：显式封面，否则当前 revision 的 hero 预览。 */
  coverUrl: z.string().nullable(),
  /** 当前发布 revision 投影；目录只返回已发布模型，因此非空。 */
  currentRevision: ModelCatalogRevision,
  /** 当前指针最近一次设置时间（ISO-8601 UTC）。 */
  publishedAt: Timestamp,
  /** 最近更新时间。 */
  updatedAt: Timestamp,
});
/** {@link ModelCatalogItem} 的 TypeScript 类型。 */
export type ModelCatalogItem = z.infer<typeof ModelCatalogItem>;

/** 目录响应（游标分页）。 */
export const ModelCatalogListResponse = Page(ModelCatalogItem);
/** {@link ModelCatalogListResponse} 的 TypeScript 类型。 */
export type ModelCatalogListResponse = z.infer<typeof ModelCatalogListResponse>;

/** 详情页当前 revision 投影。 */
export const ModelDetailRevision = z.strictObject({
  /** revision 内容身份。 */
  contentDigest: ModelAssetDigest,
  /** 内容所属 RuntimeProfile。 */
  runtimeProfile: z.string().min(1).max(64),
  /** 当前指针设置时间。 */
  publishedAt: Timestamp,
  /** 预览视图（按 hero/front/right/back/left 顺序）。 */
  previews: z.array(
    z.strictObject({
      /** 视图标识。 */
      view: z.enum(['hero', 'front', 'right', 'back', 'left']),
      /** 资产摘要。 */
      assetDigest: ModelAssetDigest,
      /** 内容地址。 */
      contentUrl: z.string(),
    }),
  ),
  /** 编译测量摘要。 */
  measurements: ModelMeasurements,
});
/** {@link ModelDetailRevision} 的 TypeScript 类型。 */
export type ModelDetailRevision = z.infer<typeof ModelDetailRevision>;

/** 管理者可见的工作台摘要（仅 `manageable` 时返回）。 */
export const ModelWorkbenchSummary = z.strictObject({
  /** revision 总数（含草稿/待审/已发布）。 */
  revisionCount: z.number().int().nonnegative(),
  /** 待审 revision 数。 */
  pendingReviewCount: z.number().int().nonnegative(),
  /** 未终结 target 数。 */
  activeTargetCount: z.number().int().nonnegative(),
  /** 活跃 run 数。 */
  activeRunCount: z.number().int().nonnegative(),
});
/** {@link ModelWorkbenchSummary} 的 TypeScript 类型。 */
export type ModelWorkbenchSummary = z.infer<typeof ModelWorkbenchSummary>;

/** 模型详情：公开元数据 + 当前 revision + 是否可管理。 */
export const ModelLibraryDetail = z.strictObject({
  /** 模型 id。 */
  id: Id,
  /** 作用域。 */
  scope: ModelLibraryScope,
  /** 展示名。 */
  name: z.string().min(1).max(80),
  /** 简介。 */
  description: z.string().max(2000).nullable(),
  /** 分类。 */
  category: z.string().max(64).nullable(),
  /** 标签。 */
  tags: z.array(z.string().max(32)).max(20),
  /** 封面地址。 */
  coverUrl: z.string().nullable(),
  /** 当前发布 revision；草稿为 null。 */
  currentRevision: ModelDetailRevision.nullable(),
  /** 当前执行者能否管理该模型。 */
  manageable: z.boolean(),
  /** 创建时间。 */
  createdAt: Timestamp,
  /** 更新时间。 */
  updatedAt: Timestamp,
  /** 乐观锁版本。 */
  version: z.number().int().positive(),
  /** 工作台摘要；仅管理者可见。 */
  workbenchSummary: ModelWorkbenchSummary.optional(),
});
/** {@link ModelLibraryDetail} 的 TypeScript 类型。 */
export type ModelLibraryDetail = z.infer<typeof ModelLibraryDetail>;

/** revision manifest：精确内容身份与资产清单，不含 Source 与工作内容。 */
export const ModelRevisionManifest = z.strictObject({
  /** 所属模型 id。 */
  modelId: Id,
  /** revision 内容身份。 */
  contentDigest: ModelAssetDigest,
  /** 内容所属 RuntimeProfile。 */
  runtimeProfile: z.string().min(1).max(64),
  /** 运行 IR 摘要与内容地址。 */
  ir: z.strictObject({
    /** 内容寻址摘要。 */
    assetDigest: ModelAssetDigest,
    /** 字节数。 */
    sizeBytes: z.number().int().nonnegative(),
    /** 媒体类型。 */
    mime: z.string().min(1).max(255),
    /** 内容地址。 */
    contentUrl: z.string(),
  }),
  /** 预览资产清单。 */
  previews: z.array(
    z.strictObject({
      /** 视图标识。 */
      view: z.enum(['hero', 'front', 'right', 'back', 'left']),
      /** 资产摘要。 */
      assetDigest: ModelAssetDigest,
      /** 内容地址。 */
      contentUrl: z.string(),
    }),
  ),
  /** 评价证据资产引用与评价摘要。 */
  evidence: z.strictObject({
    /** 证据资产摘要集合。 */
    assetDigests: z.array(ModelAssetDigest),
    /** 评价证据摘要。 */
    evaluation: ModelEvaluationSummary,
  }),
  /** 版本向量。 */
  versionVector: ModelVersionVector,
  /** 编译测量摘要。 */
  measurements: ModelMeasurements,
  /** 审核当前状态；仅管理者可见。 */
  review: z
    .strictObject({
      /** 当前审核状态。 */
      status: ModelReviewStatus,
      /** 审核备注。 */
      note: z.string().max(2000).nullable(),
      /** 最近审核时间。 */
      reviewedAt: Timestamp.nullable(),
      /** 最近审核执行者。 */
      reviewedBy: Id.nullable(),
    })
    .optional(),
  /** 该 revision 是否为当前发布指针。 */
  published: z.boolean(),
});
/** {@link ModelRevisionManifest} 的 TypeScript 类型。 */
export type ModelRevisionManifest = z.infer<typeof ModelRevisionManifest>;

/** 工作台 revision 列表项：仅身份摘要与审核状态。 */
export const ModelRevisionSummary = z.strictObject({
  /** revision 内容身份。 */
  contentDigest: ModelAssetDigest,
  /** 所属 RuntimeProfile。 */
  runtimeProfile: z.string().min(1).max(64),
  /** 当前审核状态。 */
  reviewStatus: ModelReviewStatus,
  /** 审核备注。 */
  reviewNote: z.string().max(2000).nullable(),
  /** 登记时间。 */
  createdAt: Timestamp,
  /** 是否为当前发布指针。 */
  published: z.boolean(),
});
/** {@link ModelRevisionSummary} 的 TypeScript 类型。 */
export type ModelRevisionSummary = z.infer<typeof ModelRevisionSummary>;

/** revision 列表响应。 */
export const ModelRevisionListResponse = Page(ModelRevisionSummary);
/** {@link ModelRevisionListResponse} 的 TypeScript 类型。 */
export type ModelRevisionListResponse = z.infer<typeof ModelRevisionListResponse>;

/** 工作台列表项 `WorkbenchModelView`。 */
export const WorkbenchModelView = z.strictObject({
  /** 模型 id。 */
  id: Id,
  /** 作用域。 */
  scope: ModelLibraryScope,
  /** 展示名。 */
  name: z.string().min(1).max(80),
  /** 分类。 */
  category: z.string().max(64).nullable(),
  /** 标签。 */
  tags: z.array(z.string().max(32)).max(20),
  /** 由当前指针派生的状态。 */
  status: ModelDerivedStatus,
  /** 当前发布 revision 摘要；草稿为 null。 */
  currentRevision: z
    .strictObject({
      /** revision 内容身份。 */
      contentDigest: ModelAssetDigest,
      /** 内容所属 RuntimeProfile。 */
      runtimeProfile: z.string().min(1).max(64),
      /** 当前指针设置时间。 */
      publishedAt: Timestamp,
    })
    .nullable(),
  /** 待审 revision 数。 */
  pendingReviewCount: z.number().int().nonnegative(),
  /** 最近 target 摘要；无 target 为 null。 */
  latestTarget: z
    .strictObject({
      /** target id。 */
      id: Id,
      /** target 状态。 */
      status: ModelTargetStatus,
      /** 最近更新时间。 */
      updatedAt: Timestamp,
    })
    .nullable(),
  /** 当前活跃 run 摘要；无活跃 run 为 null。 */
  activeRun: z
    .strictObject({
      /** run id。 */
      id: Id,
      /** run 状态。 */
      status: z.enum(['queued', 'running']),
      /** 是否已请求取消。 */
      cancelRequested: z.boolean(),
    })
    .nullable(),
  /** 当前执行者能否管理该模型。 */
  manageable: z.boolean(),
  /** 乐观锁版本。 */
  version: z.number().int().positive(),
  /** 更新时间。 */
  updatedAt: Timestamp,
});
/** {@link WorkbenchModelView} 的 TypeScript 类型。 */
export type WorkbenchModelView = z.infer<typeof WorkbenchModelView>;

/** 工作台列表响应。 */
export const WorkbenchModelListResponse = Page(WorkbenchModelView);
/** {@link WorkbenchModelListResponse} 的 TypeScript 类型。 */
export type WorkbenchModelListResponse = z.infer<typeof WorkbenchModelListResponse>;

/** target 工作台视图。 */
export const ModelTargetView = z.strictObject({
  /** target id。 */
  id: Id,
  /** 所属模型 id。 */
  modelId: Id,
  /** 所属批次 id（可空）。 */
  batchId: Id.nullable(),
  /** 生成上下文物品 id（可空；不是绑定）。 */
  itemId: Id.nullable(),
  /** target 状态。 */
  status: ModelTargetStatus,
  /** 生产规格（由内容链 schema 定义，模型库只透传形状）。 */
  spec: z.record(z.string(), z.unknown()),
  /** 创建者。 */
  createdBy: Id.nullable(),
  /** 创建时间。 */
  createdAt: Timestamp,
  /** 更新时间。 */
  updatedAt: Timestamp,
});
/** {@link ModelTargetView} 的 TypeScript 类型。 */
export type ModelTargetView = z.infer<typeof ModelTargetView>;

/** target 列表响应。 */
export const ModelTargetListResponse = Page(ModelTargetView);
/** {@link ModelTargetListResponse} 的 TypeScript 类型。 */
export type ModelTargetListResponse = z.infer<typeof ModelTargetListResponse>;

/** batch 工作台视图。 */
export const ModelBatchView = z.strictObject({
  /** batch id。 */
  id: Id,
  /** 批次名（1–80 字符）。 */
  name: z.string().min(1).max(80),
  /** 批次状态。 */
  status: ModelBatchStatus,
  /** 创建者。 */
  createdBy: Id.nullable(),
  /** 创建时间。 */
  createdAt: Timestamp,
  /** 更新时间。 */
  updatedAt: Timestamp,
});
/** {@link ModelBatchView} 的 TypeScript 类型。 */
export type ModelBatchView = z.infer<typeof ModelBatchView>;

/**
 * 批次详情：批次本身 + 逐项 target 状态（工作台面板消费）。
 *
 * 约束：只返回执行者可见/可管理模型下的 target；终态与进行中 target 一并返回，
 * 排序为 `createdAt ASC, id ASC`（批次内稳定的时间顺序）。批次不进入目录、不导出。
 */
export const ModelBatchDetailView = ModelBatchView.extend({
  /** 批次内逐项 target 工作台视图。 */
  targets: z.array(ModelTargetView),
});
/** {@link ModelBatchDetailView} 的 TypeScript 类型。 */
export type ModelBatchDetailView = z.infer<typeof ModelBatchDetailView>;

/** batch 列表响应。 */
export const ModelBatchListResponse = Page(ModelBatchView);
/** {@link ModelBatchListResponse} 的 TypeScript 类型。 */
export type ModelBatchListResponse = z.infer<typeof ModelBatchListResponse>;

/** Run 工作台视图；阶段/等待原因/预览引用来自内容生产链只读端口。 */
export const ModelRunView = z.strictObject({
  /** run id。 */
  id: Id,
  /** 所属 target id。 */
  targetId: Id,
  /** 所属模型 id。 */
  modelId: Id,
  /** run 状态。 */
  status: ModelRunStatus,
  /** 是否已请求取消（执行中）。 */
  cancelRequested: z.boolean(),
  /** 内容链阶段（内容链定义，不解释内部结构）。 */
  stage: z.string().max(64).optional(),
  /** 等待原因（内容链定义）。 */
  waitingReason: z.string().max(64).optional(),
  /** 工作预览引用（内容链只读端口返回）。 */
  previewRefs: z.array(z.string()).optional(),
  /** 评价证据摘要（内容链只读端口返回）。 */
  evaluation: z.record(z.string(), z.unknown()).optional(),
  /** 失败分类码（脱敏）。 */
  errorCode: z.string().max(64).optional(),
  /** 失败摘要（脱敏）。 */
  errorSummary: z.string().max(2000).optional(),
  /** 创建时间。 */
  createdAt: Timestamp,
  /** 开始时间。 */
  startedAt: Timestamp.nullable(),
  /** 结束时间。 */
  finishedAt: Timestamp.nullable(),
});
/** {@link ModelRunView} 的 TypeScript 类型。 */
export type ModelRunView = z.infer<typeof ModelRunView>;

/** 删除前置引用清单。 */
export const ModelReferencesView = z.strictObject({
  /** 模型 id。 */
  modelId: Id,
  /** 指向该模型的物品绑定数。 */
  bindings: z.number().int().nonnegative(),
  /** 未终结 target 数。 */
  activeTargets: z.number().int().nonnegative(),
  /** 活跃 run 数。 */
  activeRuns: z.number().int().nonnegative(),
});
/** {@link ModelReferencesView} 的 TypeScript 类型。 */
export type ModelReferencesView = z.infer<typeof ModelReferencesView>;

/** 环境级状态视图（管理员）。 */
export const ModelLibraryStateView = z.strictObject({
  /** 当前 RuntimeProfile。 */
  activeRuntimeProfile: z.string().min(1).max(64),
  /** 目录版本（ETag 缓存失效）。 */
  catalogVersion: z.number().int().positive(),
  /** 最近成功导入且当前集未偏离的发行物摘要；无则 null。 */
  currentReleaseDigest: ModelAssetDigest.nullable(),
  /** 环境级计数：模型总数（按作用域）。 */
  modelCounts: z.strictObject({
    /** 系统作用域模型数。 */
    system: z.number().int().nonnegative(),
    /** 家庭作用域模型数。 */
    family: z.number().int().nonnegative(),
  }),
  /** 状态更新时间。 */
  updatedAt: Timestamp,
});
/** {@link ModelLibraryStateView} 的 TypeScript 类型。 */
export type ModelLibraryStateView = z.infer<typeof ModelLibraryStateView>;

/** 环境健康视图（管理员只读）。 */
export const ModelLibraryHealthView = z.strictObject({
  /** 已发布模型数。 */
  publishedModels: z.number().int().nonnegative(),
  /** 草稿模型数。 */
  draftModels: z.number().int().nonnegative(),
  /** 待审 revision 数。 */
  pendingRevisions: z.number().int().nonnegative(),
  /** 当前 profile 过期（当前指针 revision 的 profile 非当前值）的模型数。 */
  profileStaleModels: z.number().int().nonnegative(),
  /** 当前 revision 资产缺失数。 */
  assetMissingModels: z.number().int().nonnegative(),
  /** 悬空绑定数（只统计物品域可读的绑定快照；不可读时 null）。 */
  danglingBindings: z.number().int().nonnegative().nullable(),
  /** 进行中的 run 数。 */
  activeRuns: z.number().int().nonnegative(),
  /** 当前 catalog_version。 */
  catalogVersion: z.number().int().positive(),
  /** 当前 RuntimeProfile。 */
  activeRuntimeProfile: z.string().min(1).max(64),
  /** 最近导入发行物摘要提示。 */
  currentReleaseDigest: ModelAssetDigest.nullable(),
});
/** {@link ModelLibraryHealthView} 的 TypeScript 类型。 */
export type ModelLibraryHealthView = z.infer<typeof ModelLibraryHealthView>;

/** 路径参数：单个模型。 */
export const ModelLibraryModelParams = z.strictObject({ modelId: Id });
/** {@link ModelLibraryModelParams} 的 TypeScript 类型。 */
export type ModelLibraryModelParams = z.infer<typeof ModelLibraryModelParams>;

/** 路径参数：模型 + revision 内容摘要。 */
export const ModelLibraryRevisionParams = z.strictObject({
  modelId: Id,
  contentDigest: ModelAssetDigest,
});
/** {@link ModelLibraryRevisionParams} 的 TypeScript 类型。 */
export type ModelLibraryRevisionParams = z.infer<typeof ModelLibraryRevisionParams>;

/** 路径参数：模型 + target。 */
export const ModelLibraryTargetParams = z.strictObject({ modelId: Id, targetId: Id });
/** {@link ModelLibraryTargetParams} 的 TypeScript 类型。 */
export type ModelLibraryTargetParams = z.infer<typeof ModelLibraryTargetParams>;

/** 路径参数：run。 */
export const ModelLibraryRunParams = z.strictObject({ runId: Id });
/** {@link ModelLibraryRunParams} 的 TypeScript 类型。 */
export type ModelLibraryRunParams = z.infer<typeof ModelLibraryRunParams>;

/** 路径参数：batch。 */
export const ModelLibraryBatchParams = z.strictObject({ batchId: Id });
/** {@link ModelLibraryBatchParams} 的 TypeScript 类型。 */
export type ModelLibraryBatchParams = z.infer<typeof ModelLibraryBatchParams>;

/** 路径参数：内容寻址资产（不带 `sha256:` 前缀的 64 位十六进制）。 */
export const ModelAssetParams = z.strictObject({
  sha256: z.string().regex(/^[0-9a-f]{64}$/u, '必须是 64 位小写十六进制'),
});
/** {@link ModelAssetParams} 的 TypeScript 类型。 */
export type ModelAssetParams = z.infer<typeof ModelAssetParams>;

/** 目录查询：作用域、关键词、分类、标签与游标分页。 */
export const ModelCatalogQuery = CursorQuery.extend({
  /** 作用域过滤；缺省返回执行者可见的 system + 本家庭 family 目录。 */
  scope: ModelLibraryScope.optional(),
  /** 名称/描述包含匹配（1–80 字符）。 */
  q: z.string().trim().min(1).max(80).optional(),
  /** 分类过滤。 */
  category: z.string().trim().min(1).max(64).optional(),
  /** 标签过滤（单个标签）。 */
  tag: z.string().trim().min(1).max(32).optional(),
});
/** {@link ModelCatalogQuery} 的 TypeScript 类型。 */
export type ModelCatalogQuery = z.infer<typeof ModelCatalogQuery>;

/** 工作台查询：作用域、草稿/已发布筛选与游标分页。 */
export const WorkbenchQuery = CursorQuery.extend({
  /** 作用域过滤。 */
  scope: ModelLibraryScope.optional(),
  /** 状态过滤（由当前指针派生）。 */
  status: ModelDerivedStatus.optional(),
});
/** {@link WorkbenchQuery} 的 TypeScript 类型。 */
export type WorkbenchQuery = z.infer<typeof WorkbenchQuery>;

/** revision 列表查询：审核状态与游标分页。 */
export const ModelRevisionListQuery = CursorQuery.extend({
  /** 审核状态过滤。 */
  reviewStatus: ModelReviewStatus.optional(),
});
/** {@link ModelRevisionListQuery} 的 TypeScript 类型。 */
export type ModelRevisionListQuery = z.infer<typeof ModelRevisionListQuery>;

/** target 列表查询：状态与游标分页。 */
export const ModelTargetListQuery = CursorQuery.extend({
  /** target 状态过滤。 */
  status: ModelTargetStatus.optional(),
});
/** {@link ModelTargetListQuery} 的 TypeScript 类型。 */
export type ModelTargetListQuery = z.infer<typeof ModelTargetListQuery>;

/** batch 列表查询：按模型筛选与游标分页。 */
export const ModelBatchListQuery = CursorQuery.extend({
  /** 只返回包含该模型 target 的批次。 */
  modelId: Id.optional(),
});
/** {@link ModelBatchListQuery} 的 TypeScript 类型。 */
export type ModelBatchListQuery = z.infer<typeof ModelBatchListQuery>;

/** 模型创建请求；作用域为 family 时 `familyId` 取自会话，请求体不得携带。 */
export const CreateModelRequest = z.strictObject({
  /** 作用域。 */
  scope: ModelLibraryScope,
  /** 展示名（1–80 字符）。 */
  name: z.string().trim().min(1).max(80),
  /** 简介（≤2000 字符）。 */
  description: z.string().max(2000).nullable().optional(),
  /** 分类（≤64 字符）。 */
  category: z.string().trim().min(1).max(64).nullable().optional(),
  /** 标签（≤20 个、每个 ≤32 字符）。 */
  tags: z.array(z.string().trim().min(1).max(32)).max(20).optional(),
  /** 封面资产摘要；为空时目录使用当前 revision hero。 */
  coverAssetDigest: ModelAssetDigest.nullable().optional(),
});
/** {@link CreateModelRequest} 的 TypeScript 类型。 */
export type CreateModelRequest = z.infer<typeof CreateModelRequest>;

/** 元数据更新请求（至少一项）；公开元数据修改立即生效。 */
export const UpdateModelMetadataRequest = z
  .strictObject({
    /** 展示名。 */
    name: z.string().trim().min(1).max(80).optional(),
    /** 简介。 */
    description: z.string().max(2000).nullable().optional(),
    /** 分类。 */
    category: z.string().trim().min(1).max(64).nullable().optional(),
    /** 标签。 */
    tags: z.array(z.string().trim().min(1).max(32)).max(20).optional(),
    /** 封面资产摘要。 */
    coverAssetDigest: ModelAssetDigest.nullable().optional(),
  })
  .refine((value) => Object.keys(value).length > 0, { message: '至少需要提供一个元数据字段' });
/** {@link UpdateModelMetadataRequest} 的 TypeScript 类型。 */
export type UpdateModelMetadataRequest = z.infer<typeof UpdateModelMetadataRequest>;

/** target 创建请求；`spec` 由内容生产链 schema 校验形状（模型库不解释内部字段）。 */
export const CreateModelTargetRequest = z.strictObject({
  /** 生产规格对象（内容链定义）。 */
  spec: z.record(z.string(), z.unknown()).refine(
    (value) => Object.keys(value).length > 0,
    { message: '生产规格不能为空对象' },
  ),
  /** 所属批次（可选；加入批次要求可管理该批次内全部模型）。 */
  batchId: Id.optional(),
  /** 生成上下文物品（可选；不是绑定）。 */
  itemId: Id.optional(),
});
/** {@link CreateModelTargetRequest} 的 TypeScript 类型。 */
export type CreateModelTargetRequest = z.infer<typeof CreateModelTargetRequest>;

/** 批次创建请求。 */
export const CreateModelBatchRequest = z.strictObject({
  /** 批次名（1–80 字符）。 */
  name: z.string().trim().min(1).max(80),
});
/** {@link CreateModelBatchRequest} 的 TypeScript 类型。 */
export type CreateModelBatchRequest = z.infer<typeof CreateModelBatchRequest>;

/** 把 target 加入批次请求。 */
export const AddModelTargetToBatchRequest = z.strictObject({
  /** target 所属模型 id。 */
  modelId: Id,
  /** target id。 */
  targetId: Id,
});
/** {@link AddModelTargetToBatchRequest} 的 TypeScript 类型。 */
export type AddModelTargetToBatchRequest = z.infer<typeof AddModelTargetToBatchRequest>;

/** 审核请求：使用期望审核状态做前置条件（不需要 If-Match）。 */
export const ReviewModelRevisionRequest = z.strictObject({
  /** 审核决定。 */
  decision: z.enum(['approved', 'rejected']),
  /** 审核备注（≤2000 字符）。 */
  note: z.string().trim().max(2000).nullable().optional(),
  /** 期望的当前审核状态；不匹配返回 409 `MODEL_REVIEW_CONFLICT`。 */
  expectedReviewStatus: ModelReviewStatus,
});
/** {@link ReviewModelRevisionRequest} 的 TypeScript 类型。 */
export type ReviewModelRevisionRequest = z.infer<typeof ReviewModelRevisionRequest>;

/** 系统模型发布请求（`If-Match` 携带模型版本）。 */
export const PublishModelRevisionRequest = z.strictObject({
  /** 要发布的 revision 内容摘要。 */
  contentDigest: ModelAssetDigest,
});
/** {@link PublishModelRevisionRequest} 的 TypeScript 类型。 */
export type PublishModelRevisionRequest = z.infer<typeof PublishModelRevisionRequest>;

/**
 * 家庭预览确认请求（`If-Match` 携带模型版本）。
 *
 * 同一事务完成：审核置 approved、移动当前指针、绑定 target 关联物品（可选实例参数）、target 置 done。
 */
export const PreviewConfirmModelRequest = z.strictObject({
  /** 要确认的 revision 内容摘要。 */
  contentDigest: ModelAssetDigest,
  /** 物品实例参数（展示尺寸/颜色覆盖等，物品域定义）；缺省保留原值。 */
  instance: z.record(z.string(), z.unknown()).optional(),
});
/** {@link PreviewConfirmModelRequest} 的 TypeScript 类型。 */
export type PreviewConfirmModelRequest = z.infer<typeof PreviewConfirmModelRequest>;

/** Run 继续请求：仅在内容链端口报告等待补充要求时可用。 */
export const ContinueModelRunRequest = z.strictObject({
  /** 用户补充反馈（1–2000 字符）。 */
  feedback: z.string().trim().min(1).max(2000),
});
/** {@link ContinueModelRunRequest} 的 TypeScript 类型。 */
export type ContinueModelRunRequest = z.infer<typeof ContinueModelRunRequest>;

/** 启动 run 请求（空体；`Idempotency-Key` 必填）。 */
export const StartModelRunRequest = EmptyRequest;
/** {@link StartModelRunRequest} 的 TypeScript 类型。 */
export type StartModelRunRequest = z.infer<typeof StartModelRunRequest>;

/** 无体动作请求（取消/提升/重试检查等；`Idempotency-Key` 必填）。 */
export const ModelLibraryActionRequest = EmptyRequest;
/** {@link ModelLibraryActionRequest} 的 TypeScript 类型。 */
export type ModelLibraryActionRequest = z.infer<typeof ModelLibraryActionRequest>;

/** 启动 run 响应：202 + runId。 */
export const StartModelRunResponse = z.strictObject({
  /** 新建 run id；target 已置 running。 */
  runId: Id,
});
/** {@link StartModelRunResponse} 的 TypeScript 类型。 */
export type StartModelRunResponse = z.infer<typeof StartModelRunResponse>;

/** 运行命令受理响应（continue/check：202 + 运行 id 与 running 状态）。 */
export const ModelRunCommandResponse = z.strictObject({
  /** 运行 id。 */
  runId: Id,
  /** 受理后的运行状态（命令只受理运行中 Run）。 */
  status: z.literal('running'),
});
/** {@link ModelRunCommandResponse} 的 TypeScript 类型。 */
export type ModelRunCommandResponse = z.infer<typeof ModelRunCommandResponse>;

/** 家庭预览确认响应：更新后的模型详情与绑定摘要。 */
export const PreviewConfirmModelResponse = z.strictObject({
  /** 更新后的模型详情。 */
  model: ModelLibraryDetail,
  /** 本次绑定/迁移的物品 id；未关联物品为 null。 */
  boundItemId: Id.nullable(),
  /** 物品绑定到的 revision 内容摘要。 */
  contentDigest: ModelAssetDigest,
});
/** {@link PreviewConfirmModelResponse} 的 TypeScript 类型。 */
export type PreviewConfirmModelResponse = z.infer<typeof PreviewConfirmModelResponse>;

// ---------------------------------------------------------------------------
// 发行物（双向全量替换）与 RuntimeProfile（preflight + 原子 cutover）
// 契约见 `docs/architecture/implementation/model-library.md` §7、§8、§11.4–§11.5。
// ---------------------------------------------------------------------------

/** 发行物格式版本；只有受支持版本可被导入，不做旧格式兼容。 */
export const ModelReleaseFormatVersion = z.literal(1);
/** {@link ModelReleaseFormatVersion} 的 TypeScript 类型。 */
export type ModelReleaseFormatVersion = z.infer<typeof ModelReleaseFormatVersion>;

/** 发行物全局资产项：资产在全量清单中按摘要只列一次。 */
export const ModelReleaseAsset = z.strictObject({
  /** 内容寻址摘要。 */
  digest: ModelAssetDigest,
  /** 字节数；必须与导出环境媒体元数据一致。 */
  sizeBytes: z.number().int().nonnegative(),
  /** 媒体类型（如 image/webp、application/json）。 */
  mime: z.string().min(1).max(255),
});
/** {@link ModelReleaseAsset} 的 TypeScript 类型。 */
export type ModelReleaseAsset = z.infer<typeof ModelReleaseAsset>;

/** 发行物中的公开元数据（不含创建者/家庭/草稿/工作台字段）。 */
export const ModelReleaseMetadata = z.strictObject({
  /** 展示名（1–80 字符）。 */
  name: z.string().min(1).max(80),
  /** 简介。 */
  description: z.string().max(2000).nullable(),
  /** 分类。 */
  category: z.string().min(1).max(64).nullable(),
  /** 标签（≤20 个）。 */
  tags: z.array(z.string().min(1).max(32)).max(20),
  /** 封面资产摘要；为空时目录使用当前 revision hero。 */
  coverAssetDigest: ModelAssetDigest.nullable(),
});
/** {@link ModelReleaseMetadata} 的 TypeScript 类型。 */
export type ModelReleaseMetadata = z.infer<typeof ModelReleaseMetadata>;

/**
 * 发行物中的当前 revision：只含内容身份、资产清单、版本向量、测量与评价摘要。
 *
 * 不包含 Source/草稿/非当前 revision/审核记录；目标环境把 `contentDigest` 视为导出环境签发的
 * 不可变身份，不重算包含 Source 的内容摘要。
 */
export const ModelReleaseRevision = z.strictObject({
  /** 导出环境签发的 revision 内容摘要。 */
  contentDigest: ModelAssetDigest,
  /** 内容所属 RuntimeProfile。 */
  runtimeProfile: z.string().min(1).max(64),
  /** 运行 IR 资产摘要（与资产清单中的 `ir` 项一致）。 */
  irAssetDigest: ModelAssetDigest,
  /** revision 资产清单（含 IR、预览、证据与封面）。 */
  assets: z.array(ModelRevisionAsset).min(1),
  /** 版本向量（内容链定义）。 */
  versionVector: ModelVersionVector,
  /** 编译测量摘要。 */
  measurements: ModelMeasurements,
  /** 评价证据摘要。 */
  evaluation: ModelEvaluationSummary,
});
/** {@link ModelReleaseRevision} 的 TypeScript 类型。 */
export type ModelReleaseRevision = z.infer<typeof ModelReleaseRevision>;

/** 发行物中的单个系统模型：公开元数据 + 当前 revision。 */
export const ModelReleaseModel = z.strictObject({
  /** 模型 id（导出环境签发；导入时同 id upsert，不做 id 改写）。 */
  id: Id,
  /** 公开元数据。 */
  metadata: ModelReleaseMetadata,
  /** 当前指针设置时间。 */
  publishedAt: Timestamp,
  /** 当前 revision。 */
  currentRevision: ModelReleaseRevision,
});
/** {@link ModelReleaseModel} 的 TypeScript 类型。 */
export type ModelReleaseModel = z.infer<typeof ModelReleaseModel>;

/**
 * 发行物文档：导出环境全部已发布系统模型当前集的不可变 JSON。
 *
 * 字段顺序不是语义；`manifestDigest = sha256(canonical({formatVersion, runtimeProfile, models,
 * assets}))`，不覆盖 `exportedAt` 与自身。
 */
export const ModelReleaseManifest = z.strictObject({
  /** 格式版本。 */
  formatVersion: ModelReleaseFormatVersion,
  /** 导出环境的当前 RuntimeProfile。 */
  runtimeProfile: z.string().min(1).max(64),
  /** 导出时间（不参与摘要）。 */
  exportedAt: Timestamp,
  /** 系统模型当前集，按 `id` 升序。 */
  models: z.array(ModelReleaseModel),
  /** 全量资产清单，按 `digest` 升序且同一摘要只列一次。 */
  assets: z.array(ModelReleaseAsset),
  /** 发行物摘要（规范化摘要）。 */
  manifestDigest: ModelAssetDigest,
});
/** {@link ModelReleaseManifest} 的 TypeScript 类型。 */
export type ModelReleaseManifest = z.infer<typeof ModelReleaseManifest>;

/** 发行物导出响应：完整发行物与摘要。 */
export const ModelReleaseExportResponse = z.strictObject({
  /** 发行物文档。 */
  manifest: ModelReleaseManifest,
  /** 发行物摘要（与 `manifest.manifestDigest` 相同）。 */
  manifestDigest: ModelAssetDigest,
});
/** {@link ModelReleaseExportResponse} 的 TypeScript 类型。 */
export type ModelReleaseExportResponse = z.infer<typeof ModelReleaseExportResponse>;

/** 发行物整包上传响应：服务端解包校验并暂存全部资产后返回清单（不写模型/目录）。 */
export const ModelReleasePackageUploadResponse = z.strictObject({
  /** 发行物文档（服务端解析与规范化后的版本，后续预演/应用以它为准）。 */
  manifest: ModelReleaseManifest,
  /** 发行物摘要（与 `manifest.manifestDigest` 相同）。 */
  manifestDigest: ModelAssetDigest,
  /** 已暂存（或已是暂存引用）的资产数量。 */
  stagedAssets: z.number().int().nonnegative(),
});
/** {@link ModelReleasePackageUploadResponse} 的 TypeScript 类型。 */
export type ModelReleasePackageUploadResponse = z.infer<typeof ModelReleasePackageUploadResponse>;

/** 发行物导入 dry-run 请求（只读，不写任何数据）。 */
export const ModelReleaseImportPreviewRequest = z.strictObject({
  /** 待导入发行物。 */
  manifest: ModelReleaseManifest,
});
/** {@link ModelReleaseImportPreviewRequest} 的 TypeScript 类型。 */
export type ModelReleaseImportPreviewRequest = z.infer<typeof ModelReleaseImportPreviewRequest>;

/** 发行物导入计划中的模型条目。 */
export const ModelReleasePlanEntry = z.strictObject({
  /** 模型 id。 */
  id: Id,
  /** 展示名。 */
  name: z.string().min(1).max(80),
  /** 目标环境当前指针摘要；新增模型为 null。 */
  currentRevisionDigest: ModelAssetDigest.nullable(),
  /** 目标环境指向该模型的物品绑定数（remove 条目用于展示引用；其他条目恒为 0）。 */
  bindings: z.number().int().nonnegative().optional(),
});
/** {@link ModelReleasePlanEntry} 的 TypeScript 类型。 */
export type ModelReleasePlanEntry = z.infer<typeof ModelReleasePlanEntry>;

/** 导入冲突分类（`MODEL_RELEASE_CONFLICT` 的稳定标识）。 */
export const ModelReleaseConflictKind = z.enum([
  'family_scope_collision',
  'bound_model_removal',
  'active_workbench_removal',
  'invalid_revision',
  'duplicate_id',
  'asset_missing',
  'asset_checksum_mismatch',
]);
/** {@link ModelReleaseConflictKind} 的 TypeScript 类型。 */
export type ModelReleaseConflictKind = z.infer<typeof ModelReleaseConflictKind>;

/** 导入冲突项：预演即返回，apply 时整包失败并原样返回。 */
export const ModelReleaseConflict = z.strictObject({
  /** 冲突分类。 */
  kind: ModelReleaseConflictKind,
  /** 涉及的模型 id（可空）。 */
  modelId: Id.optional(),
  /** 涉及的物品 id（可空）。 */
  itemId: Id.optional(),
  /** 人类可读详情（不含存储路径与堆栈）。 */
  detail: z.string().min(1).max(500),
});
/** {@link ModelReleaseConflict} 的 TypeScript 类型。 */
export type ModelReleaseConflict = z.infer<typeof ModelReleaseConflict>;

/** 导入预演计划：新增/更新/移除/冲突与计划凭证。 */
export const ModelReleasePlanView = z.strictObject({
  /** 目标状态与发行物完全一致时为 `noop`，否则 `apply`。 */
  action: z.enum(['noop', 'apply']),
  /** 发行物摘要。 */
  manifestDigest: ModelAssetDigest,
  /** 发行物 RuntimeProfile。 */
  runtimeProfile: z.string().min(1).max(64),
  /** 将新增的系统模型（按 id 升序）。 */
  create: z.array(ModelReleasePlanEntry),
  /** 将更新的系统模型（按 id 升序）。 */
  update: z.array(ModelReleasePlanEntry),
  /** 将删除的目标独有系统模型（按 id 升序，附引用计数）。 */
  remove: z.array(ModelReleasePlanEntry),
  /** 冲突清单；非空时 apply 整包失败。 */
  conflicts: z.array(ModelReleaseConflict).max(200),
  /** apply 必须携带的计划摘要。 */
  planDigest: ModelAssetDigest,
});
/** {@link ModelReleasePlanView} 的 TypeScript 类型。 */
export type ModelReleasePlanView = z.infer<typeof ModelReleasePlanView>;

/** 发行物导入 apply 请求：必须携带预演返回的计划摘要。 */
export const ModelReleaseImportApplyRequest = z.strictObject({
  /** 待导入发行物。 */
  manifest: ModelReleaseManifest,
  /** 预演返回的计划摘要。 */
  planDigest: ModelAssetDigest,
});
/** {@link ModelReleaseImportApplyRequest} 的 TypeScript 类型。 */
export type ModelReleaseImportApplyRequest = z.infer<typeof ModelReleaseImportApplyRequest>;

/** 发行物导入 apply 响应；`applied=false` 表示目标状态已与发行物一致（no-op）。 */
export const ModelReleaseApplyResponse = z.strictObject({
  /** 是否发生写入；no-op 为 false。 */
  applied: z.boolean(),
  /** 发行物摘要。 */
  manifestDigest: ModelAssetDigest,
});
/** {@link ModelReleaseApplyResponse} 的 TypeScript 类型。 */
export type ModelReleaseApplyResponse = z.infer<typeof ModelReleaseApplyResponse>;

/** RuntimeProfile 升级 preflight 请求（只读，不写表）。 */
export const ModelProfilePreflightRequest = z.strictObject({
  /** 目标 RuntimeProfile（1–64 字符）。 */
  targetProfile: z.string().min(1).max(64),
});
/** {@link ModelProfilePreflightRequest} 的 TypeScript 类型。 */
export type ModelProfilePreflightRequest = z.infer<typeof ModelProfilePreflightRequest>;

/** preflight 缺口分类。 */
export const ModelProfileGapKind = z.enum([
  'uncompilable',
  'not_approved',
  'asset_missing',
  'binding_without_mapping',
]);
/** {@link ModelProfileGapKind} 的 TypeScript 类型。 */
export type ModelProfileGapKind = z.infer<typeof ModelProfileGapKind>;

/** preflight 缺口项；任一缺口阻塞 cutover。 */
export const ModelProfileGap = z.strictObject({
  /** 缺口分类。 */
  kind: ModelProfileGapKind,
  /** 涉及模型 id（可空）。 */
  modelId: Id.optional(),
  /** 原 profile 的 revision 摘要（可空）。 */
  fromDigest: ModelAssetDigest.optional(),
  /** 涉及的物品 id（可空）。 */
  itemId: Id.optional(),
  /** 人类可读详情（不含存储路径与堆栈）。 */
  detail: z.string().min(1).max(500),
});
/** {@link ModelProfileGap} 的 TypeScript 类型。 */
export type ModelProfileGap = z.infer<typeof ModelProfileGap>;

/** revision 的 profile 迁移映射：同一模型同一原 revision 恒映射到同一目标 revision。 */
export const ModelProfileRevisionMapping = z.strictObject({
  /** 模型 id。 */
  modelId: Id,
  /** 原 profile 的 revision 摘要。 */
  fromDigest: ModelAssetDigest,
  /** 目标 profile 的 revision 摘要。 */
  toDigest: ModelAssetDigest,
});
/** {@link ModelProfileRevisionMapping} 的 TypeScript 类型。 */
export type ModelProfileRevisionMapping = z.infer<typeof ModelProfileRevisionMapping>;

/** RuntimeProfile 升级计划：映射、缺口与计划凭证。 */
export const ModelProfilePlanView = z.strictObject({
  /** 当前 RuntimeProfile。 */
  activeProfile: z.string().min(1).max(64),
  /** 目标 RuntimeProfile。 */
  targetProfile: z.string().min(1).max(64),
  /** revision 映射（按 modelId、fromDigest 升序）。 */
  revisionMappings: z.array(ModelProfileRevisionMapping),
  /** 将被迁移的物品绑定数。 */
  bindingCount: z.number().int().nonnegative(),
  /** 缺口清单；非空时阻塞切换。 */
  gaps: z.array(ModelProfileGap).max(500),
  /** 无缺口时为真。 */
  canApply: z.boolean(),
  /** cutover 必须携带的计划摘要。 */
  planDigest: ModelAssetDigest,
});
/** {@link ModelProfilePlanView} 的 TypeScript 类型。 */
export type ModelProfilePlanView = z.infer<typeof ModelProfilePlanView>;

/** RuntimeProfile 原子 cutover 请求：必须携带 preflight 返回的摘要与映射。 */
export const ModelProfileCutoverRequest = z.strictObject({
  /** 目标 RuntimeProfile。 */
  targetProfile: z.string().min(1).max(64),
  /** preflight 返回的计划摘要。 */
  planDigest: ModelAssetDigest,
  /** preflight 返回的 revision 映射（顺序不敏感，按模型/摘要规范化比较）。 */
  revisionMappings: z.array(ModelProfileRevisionMapping),
});
/** {@link ModelProfileCutoverRequest} 的 TypeScript 类型。 */
export type ModelProfileCutoverRequest = z.infer<typeof ModelProfileCutoverRequest>;

/** RuntimeProfile cutover 响应；`applied=false` 表示目标值等于当前值（no-op）。 */
export const ModelProfileCutoverResponse = z.strictObject({
  /** 是否发生切换与写入。 */
  applied: z.boolean(),
  /** 切换后的当前 RuntimeProfile。 */
  activeProfile: z.string().min(1).max(64),
  /** 已迁移的物品绑定数；no-op 为 0。 */
  migratedBindings: z.number().int().nonnegative(),
});
/** {@link ModelProfileCutoverResponse} 的 TypeScript 类型。 */
export type ModelProfileCutoverResponse = z.infer<typeof ModelProfileCutoverResponse>;

/**
 * 导入资产暂存：`PUT /model-assets/:sha256?mime=` 的查询参数。
 *
 * 摘要来自路径参数；`mime` 由调用方声明，缺省按 `application/octet-stream` 登记。
 */
export const ModelAssetStageQuery = z.strictObject({
  /** 媒体类型；缺省 `application/octet-stream`。 */
  mime: z.string().min(1).max(255).optional(),
});
/** {@link ModelAssetStageQuery} 的 TypeScript 类型。 */
export type ModelAssetStageQuery = z.infer<typeof ModelAssetStageQuery>;

/** 导入资产暂存响应（重复上传同摘要同内容是 no-op）。 */
export const ModelAssetStageResponse = z.strictObject({
  /** 资产内容摘要。 */
  digest: ModelAssetDigest,
  /** 字节数。 */
  sizeBytes: z.number().int().positive(),
  /** 已登记的媒体类型。 */
  mime: z.string().min(1).max(255),
});
/** {@link ModelAssetStageResponse} 的 TypeScript 类型。 */
export type ModelAssetStageResponse = z.infer<typeof ModelAssetStageResponse>;
