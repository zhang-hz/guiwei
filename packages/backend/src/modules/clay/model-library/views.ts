/**
 * 模型库视图组装：数据库行 + 派生字段 → `@guiwei/shared` 的模型库 DTO。
 *
 * 职责：把目录/详情/manifest/工作台/target/batch/run 的响应形状集中组装，避免服务与路由各写一份；
 * 只做确定性映射与空值处理，不做权限判定与数据库访问。
 *
 * 边界：不计算内容摘要（登记时计算）、不读取媒体文件、不隐藏字段以外的业务语义。
 * 依赖方向：只依赖 `@guiwei/shared` DTO 与本地行类型/纯函数。
 *
 * 关键不变量：manifest 不返回 Source/工作内容；`review` 字段仅管理者可见；目录项不含其他家庭信息。
 *
 * 权威文档：`docs/architecture/implementation/model-library.md` §5.2、§5.5、§11.3、§11.5。
 */
import type {
  ModelBatchView,
  ModelCatalogItem,
  ModelLibraryDetail,
  ModelRevisionManifest,
  ModelRevisionSummary,
  ModelRunView,
  ModelTargetView,
  WorkbenchModelView,
} from '@guiwei/shared';

import {
  assetsOf,
  catalogRevisionOf,
  heroPreviewUrl,
  modelAssetUrl,
  modelStatusOf,
  previewsFromAssets,
} from './content.js';
import type {
  ModelBatchRow,
  ModelRevisionRow,
  ModelRow,
  ModelRunRow,
  ModelTargetRow,
  ModelExecutionView,
} from './types.js';

/**
 * 组装目录项。
 *
 * @param model 模型行（已确认已发布、profile 当前、资产完整）。
 * @param revision 当前 revision 行。
 * @returns 目录项 DTO。
 */
export function catalogItemOf(model: ModelRow, revision: ModelRevisionRow): ModelCatalogItem {
  return {
    id: model.id,
    scope: model.scope,
    name: model.name,
    description: model.description,
    category: model.category,
    tags: [...model.tags],
    coverUrl: heroPreviewUrl(revision),
    currentRevision: catalogRevisionOf(revision),
    publishedAt: requireDate(model.published_at, 'published_at').toISOString(),
    updatedAt: model.updated_at.toISOString(),
  };
}

/**
 * 组装模型详情。
 *
 * @param model 模型行。
 * @param currentRevision 当前发布 revision 行；草稿为 null。
 * @param manageable 当前执行者是否可管理。
 * @param workbenchSummary 管理者可见的工作台摘要（非管理者不传）。
 * @returns 详情 DTO。
 */
export function detailOf(
  model: ModelRow,
  currentRevision: ModelRevisionRow | null,
  manageable: boolean,
  workbenchSummary?: ModelLibraryDetail['workbenchSummary'],
): ModelLibraryDetail {
  return {
    id: model.id,
    scope: model.scope,
    name: model.name,
    description: model.description,
    category: model.category,
    tags: [...model.tags],
    coverUrl: currentRevision === null ? null : heroPreviewUrl(currentRevision),
    currentRevision:
      currentRevision === null
        ? null
        : {
            contentDigest: currentRevision.content_digest,
            runtimeProfile: currentRevision.runtime_profile,
            publishedAt: requireDate(model.published_at, 'published_at').toISOString(),
            previews: previewsFromAssets(currentRevision.assets),
            measurements: currentRevision.measurements,
          },
    manageable,
    createdAt: model.created_at.toISOString(),
    updatedAt: model.updated_at.toISOString(),
    version: model.version,
    ...(workbenchSummary === undefined ? {} : { workbenchSummary }),
  };
}

/**
 * 组装 revision manifest。
 *
 * @param revision revision 行。
 * @param published 是否为当前发布指针。
 * @param includeReview 是否包含审核当前状态（仅管理者）。
 * @returns manifest DTO。
 */
export function manifestOf(
  revision: ModelRevisionRow,
  published: boolean,
  includeReview: boolean,
): ModelRevisionManifest {
  const assets = assetsOf(revision.assets);
  const ir = assets.find((asset) => asset.role === 'ir');
  if (ir === undefined) {
    throw new TypeError('revision 资产清单缺少 ir 项（数据库约束应已保证）');
  }
  return {
    modelId: revision.model_id,
    contentDigest: revision.content_digest,
    runtimeProfile: revision.runtime_profile,
    ir: {
      assetDigest: ir.digest,
      sizeBytes: ir.sizeBytes,
      mime: ir.mime,
      contentUrl: modelAssetUrl(ir.digest),
    },
    previews: previewsFromAssets(revision.assets),
    evidence: {
      assetDigests: assets.filter((asset) => asset.role === 'evidence').map((asset) => asset.digest),
      evaluation: revision.evaluation,
    },
    versionVector: revision.version_vector,
    measurements: revision.measurements,
    ...(includeReview
      ? {
          review: {
            status: revision.review_status,
            note: revision.review_note,
            reviewedAt: revision.reviewed_at === null ? null : revision.reviewed_at.toISOString(),
            reviewedBy: revision.reviewed_by,
          },
        }
      : {}),
    published,
  };
}

/**
 * 组装工作台 revision 列表项。
 *
 * @param revision revision 行。
 * @param published 是否为当前发布指针。
 * @returns revision 摘要 DTO。
 */
export function revisionSummaryOf(revision: ModelRevisionRow, published: boolean): ModelRevisionSummary {
  return {
    contentDigest: revision.content_digest,
    runtimeProfile: revision.runtime_profile,
    reviewStatus: revision.review_status,
    reviewNote: revision.review_note,
    createdAt: revision.created_at.toISOString(),
    published,
  };
}

/**
 * 组装工作台模型行。
 *
 * @param input 模型行、最近 target、活跃 run、待审数与可管理标志。
 * @returns 工作台行 DTO。
 */
export function workbenchModelOf(input: {
  readonly model: ModelRow;
  readonly currentRevision: ModelRevisionRow | null;
  readonly pendingReviewCount: number;
  readonly latestTarget: ModelTargetRow | null;
  readonly activeRun: ModelRunRow | null;
  readonly manageable: boolean;
}): WorkbenchModelView {
  const { model, currentRevision } = input;
  return {
    id: model.id,
    scope: model.scope,
    name: model.name,
    category: model.category,
    tags: [...model.tags],
    status: modelStatusOf(model),
    currentRevision:
      currentRevision === null
        ? null
        : {
            contentDigest: currentRevision.content_digest,
            runtimeProfile: currentRevision.runtime_profile,
            publishedAt: requireDate(model.published_at, 'published_at').toISOString(),
          },
    pendingReviewCount: input.pendingReviewCount,
    latestTarget:
      input.latestTarget === null
        ? null
        : {
            id: input.latestTarget.id,
            status: input.latestTarget.status,
            updatedAt: input.latestTarget.updated_at.toISOString(),
          },
    activeRun:
      input.activeRun === null
        ? null
        : {
            id: input.activeRun.id,
            status: input.activeRun.status === 'queued' ? 'queued' : 'running',
            cancelRequested: input.activeRun.cancel_requested_at !== null,
          },
    manageable: input.manageable,
    version: model.version,
    updatedAt: model.updated_at.toISOString(),
  };
}

/**
 * 组装 target 视图。
 *
 * @param target target 行。
 * @returns target DTO。
 */
export function targetViewOf(target: ModelTargetRow): ModelTargetView {
  return {
    id: target.id,
    modelId: target.model_id,
    batchId: target.batch_id,
    itemId: target.item_id,
    status: target.status,
    spec: target.spec,
    createdBy: target.created_by,
    createdAt: target.created_at.toISOString(),
    updatedAt: target.updated_at.toISOString(),
  };
}

/**
 * 组装批次视图。
 *
 * @param batch 批次行。
 * @returns 批次 DTO。
 */
export function batchViewOf(batch: ModelBatchRow): ModelBatchView {
  return {
    id: batch.id,
    name: batch.name,
    status: batch.status,
    createdBy: batch.created_by,
    createdAt: batch.created_at.toISOString(),
    updatedAt: batch.updated_at.toISOString(),
  };
}

/**
 * 组装 run 视图（可选合并内容链只读执行视图）。
 *
 * @param run run 行。
 * @param modelId 所属模型 id。
 * @param execution 内容链执行只读视图（端口不可用/未返回时为 undefined）。
 * @returns run DTO。
 */
export function runViewOf(
  run: ModelRunRow,
  modelId: string,
  execution: ModelExecutionView | undefined,
): ModelRunView {
  return {
    id: run.id,
    targetId: run.target_id,
    modelId,
    status: run.status,
    cancelRequested: run.cancel_requested_at !== null,
    ...(execution?.stage === undefined ? {} : { stage: execution.stage }),
    ...(execution?.waitingReason === undefined ? {} : { waitingReason: execution.waitingReason }),
    ...(execution?.previewRefs === undefined ? {} : { previewRefs: [...execution.previewRefs] }),
    ...(execution?.evaluation === undefined ? {} : { evaluation: execution.evaluation }),
    ...(run.error_code === null ? {} : { errorCode: run.error_code }),
    ...(run.error_summary === null ? {} : { errorSummary: run.error_summary }),
    createdAt: run.created_at.toISOString(),
    startedAt: run.started_at === null ? null : run.started_at.toISOString(),
    finishedAt: run.finished_at === null ? null : run.finished_at.toISOString(),
  };
}

/**
 * 断言当前指针时间存在（数据库 CHECK 保证指针与时间成对；缺失属实现缺陷）。
 *
 * @param value 时间值。
 * @param column 列名（错误消息用）。
 * @returns Date。
 */
export function requireDate(value: Date | null, column: string): Date {
  if (value === null) {
    throw new TypeError(`模型 ${column} 与当前指针不成对（数据库约束应已保证）`);
  }
  return value;
}
