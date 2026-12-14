/**
 * DEV 预览模型库端口（仅 DEV 构建）：`ModelLibraryApi` 的内存实现。
 *
 * 职责：无后端时让模型库页面走通「目录 → 工作台 → 生成 target/run → 候选预览 → 审核/发布
 * 或家庭预览确认 → 提升/删除」主路径；状态与视图派生在 `model-library-store.ts`。
 *
 * 边界：
 * - 不执行真实生成/编译/渲染：run 按时间推进到 succeeded 并登记候选 revision，候选内容为内联
 *   SVG 五视图与最小合法 Clay IR；不伪造远端资产；
 * - 发行链与 RuntimeProfile 依赖真实环境级服务，DEV 预览不模拟：所有环境级调用抛
 *   `NOT_READY`，页面显示明确「接口未就绪」，不静默假成功；
 * - 不模拟并发、ETag 与幂等重放；写结果 `replayed=false`。
 *
 * 依赖方向：`@guiwei/shared` 类型、`./model-library-store`、`../../http/app-error`；
 * 禁止依赖页面/feature。
 *
 * 关键不变量：写操作与真实后端语义一致（发布移动当前指针；预览确认同事务批准+发布+
 * 绑定关联物品摘要；删除前检查活跃 target/run；目录只返回已发布模型）。
 */
import type {
  CreateModelBatchRequest,
  CreateModelRequest,
  CreateModelTargetRequest,
  ModelCatalogItem,
  ModelLibraryHealthView,
  ModelLibraryStateView,
  ModelReferencesView,
  PreviewConfirmModelResponse,
  UpdateModelMetadataRequest,
  WorkbenchModelView,
} from "@guiwei/shared";

import { AppError } from "../../http/app-error";
import type { ReadResult, WriteResult } from "../../http/types";
import type { ModelLibraryApi } from "../types";
import {
  createPreviewModelLibraryStore,
  iso,
  nextId,
  type PreviewBatch,
  type PreviewModel,
  type PreviewModelLibraryOptions,
  type PreviewRun,
  type PreviewTarget,
} from "./model-library-store";
import { previewDigest, previewSvg } from "./model-content-fixtures";

export type { PreviewModelLibraryMode } from "./model-library-store";

/** 预览模型库端口集合。 */
export interface PreviewModelLibraryServices {
  /** 数据源分组实现。 */
  readonly modelLibrary: ModelLibraryApi;
}

/** 读结果包装（预览不产生 ETag）。 */
function readOk<T>(data: T): ReadResult<T> {
  return { data, etag: null, notModified: false };
}

/** 写结果包装（预览不产生 ETag/幂等重放）。 */
function writeOk<T>(data: T): WriteResult<T> {
  return { data, etag: null, replayed: false };
}

/** 环境级依赖未就绪：明确 NOT_READY，不静默假成功。 */
function notReady(what: string): Promise<never> {
  return Promise.reject(
    new AppError({
      code: "NOT_READY",
      status: 503,
      title: `${what}在当前环境未接入`,
      detail: "DEV 预览不模拟模型库环境级服务；请连接真实后端验证发行链与 RuntimeProfile。",
    }),
  );
}

/**
 * 创建 DEV 预览模型库服务。
 *
 * @param options 生成模式等可调项。
 * @returns `ModelLibraryApi` 端口。
 */
export function createPreviewModelLibrary(
  options: PreviewModelLibraryOptions = {},
): PreviewModelLibraryServices {
  const store = createPreviewModelLibraryStore(options);
  const {
    models,
    runs,
    batches,
    activeProfile,
    requireModel,
    requireVersion,
    revisionManifest,
    detailOf,
    isTerminalTarget,
    advanceTargets,
    runViewOf,
    targetViewOf,
    batchViewOf,
    refreshBatch,
  } = store;

  const modelLibrary: ModelLibraryApi = {
    async listCatalog(query) {
      advanceTargets();
      const items = [...models.values()]
        .filter((model) => query?.scope === undefined || model.scope === query.scope)
        .filter((model) => model.currentDigest !== null)
        .filter((model) => {
          if (query?.q === undefined) return true;
          const keyword = query.q.toLowerCase();
          return model.name.toLowerCase().includes(keyword) || (model.description ?? "").toLowerCase().includes(keyword);
        })
        .filter((model) => (query?.category === undefined ? true : model.category === query.category))
        .filter((model) => (query?.tag === undefined ? true : model.tags.includes(query.tag)))
        .map((model): ModelCatalogItem => {
          const current = model.revisions.find((revision) => revision.contentDigest === model.currentDigest);
          return {
            id: model.id,
            scope: model.scope,
            name: model.name,
            description: model.description,
            category: model.category,
            tags: model.tags,
            coverUrl: current === undefined ? null : previewSvg(model.name, "hero"),
            currentRevision: {
              contentDigest: current?.contentDigest ?? previewDigest(model.id),
              runtimeProfile: activeProfile,
              previewUrls: ["hero", "front", "right", "back", "left"].map((view) => previewSvg(model.name, view)),
              measurements: { widthCm: 30.1, heightCm: 17.2, depthCm: 22.6 },
            },
            publishedAt: model.publishedAt ?? model.createdAt,
            updatedAt: model.updatedAt,
          };
        })
        .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt));
      return readOk({ items, nextCursor: null, hasMore: false });
    },

    async listWorkbench(query) {
      advanceTargets();
      const items = [...models.values()]
        .filter((model) => query?.scope === undefined || model.scope === query.scope)
        .filter((model) => {
          if (query?.status === undefined) return true;
          return query.status === "draft" ? model.currentDigest === null : model.currentDigest !== null;
        })
        .map((model): WorkbenchModelView => {
          const current = model.revisions.find((revision) => revision.contentDigest === model.currentDigest);
          const latestTarget = model.targets.at(-1);
          const activeRun = [...runs.values()].find(
            (run) => run.modelId === model.id && (run.status === "queued" || run.status === "running"),
          );
          return {
            id: model.id,
            scope: model.scope,
            name: model.name,
            category: model.category,
            tags: model.tags,
            status: model.currentDigest === null ? "draft" : "published",
            currentRevision:
              current === undefined
                ? null
                : {
                    contentDigest: current.contentDigest,
                    runtimeProfile: current.runtimeProfile,
                    publishedAt: model.publishedAt ?? current.createdAt,
                  },
            pendingReviewCount: model.revisions.filter((revision) => revision.reviewStatus === "pending").length,
            latestTarget:
              latestTarget === undefined
                ? null
                : { id: latestTarget.id, status: latestTarget.status, updatedAt: latestTarget.updatedAt },
            activeRun:
              activeRun === undefined
                ? null
                : { id: activeRun.id, status: activeRun.status as "queued" | "running", cancelRequested: activeRun.cancelRequested },
            manageable: true,
            version: model.version,
            updatedAt: model.updatedAt,
          };
        })
        .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt));
      return readOk({ items, nextCursor: null, hasMore: false });
    },

    async getModel(modelId) {
      advanceTargets();
      return readOk(detailOf(requireModel(modelId)));
    },

    async listRevisions(modelId, query) {
      const model = requireModel(modelId);
      const items = model.revisions
        .filter((revision) => query?.reviewStatus === undefined || revision.reviewStatus === query.reviewStatus)
        .map((revision) => ({
          contentDigest: revision.contentDigest,
          runtimeProfile: revision.runtimeProfile,
          reviewStatus: revision.reviewStatus,
          reviewNote: revision.reviewNote,
          createdAt: revision.createdAt,
          published: revision.published,
        }));
      return readOk({ items, nextCursor: null, hasMore: false });
    },

    async getRevision(modelId, contentDigest) {
      const model = requireModel(modelId);
      const revision = model.revisions.find((entry) => entry.contentDigest === contentDigest);
      if (revision === undefined) {
        throw new AppError({ code: "NOT_FOUND", status: 404, title: "revision 不存在或不可见" });
      }
      return readOk(revisionManifest(model, revision));
    },

    async listTargets(modelId, query) {
      advanceTargets();
      const model = requireModel(modelId);
      const items = model.targets
        .filter((target) => query?.status === undefined || target.status === query.status)
        .map(targetViewOf);
      return readOk({ items, nextCursor: null, hasMore: false });
    },

    async getRun(runId) {
      advanceTargets();
      const run = runs.get(runId);
      if (run === undefined) {
        throw new AppError({ code: "NOT_FOUND", status: 404, title: "Run 不存在或不可见" });
      }
      return readOk(runViewOf(run));
    },

    async listBatches() {
      return readOk({
        items: [...batches.values()].map(batchViewOf),
        nextCursor: null,
        hasMore: false,
      });
    },

    async getBatch(batchId) {
      const batch = batches.get(batchId);
      if (batch === undefined) {
        throw new AppError({ code: "NOT_FOUND", status: 404, title: "批次不存在或不可见" });
      }
      advanceTargets();
      const targets = [...models.values()]
        .flatMap((model) => model.targets)
        .filter((target) => target.batchId === batchId)
        .map(targetViewOf);
      return readOk({ ...batchViewOf(batch), targets });
    },

    async getReferences(modelId) {
      const model = requireModel(modelId);
      return readOk({
        modelId,
        bindings: 0,
        activeTargets: model.targets.filter((target) => !isTerminalTarget(target.status)).length,
        activeRuns: [...runs.values()].filter(
          (run) => run.modelId === modelId && (run.status === "queued" || run.status === "running"),
        ).length,
      } satisfies ModelReferencesView);
    },

    async createModel(input: CreateModelRequest) {
      const now = iso();
      const model: PreviewModel = {
        id: nextId("model"),
        scope: input.scope,
        name: input.name,
        description: input.description ?? null,
        category: input.category ?? null,
        tags: input.tags ?? [],
        version: 1,
        createdAt: now,
        updatedAt: now,
        currentDigest: null,
        publishedAt: null,
        revisions: [],
        targets: [],
      };
      models.set(model.id, model);
      return writeOk(detailOf(model));
    },

    async updateModelMetadata(modelId, input: UpdateModelMetadataRequest, options) {
      const model = requireModel(modelId);
      requireVersion(model, options.ifMatch);
      if (input.name !== undefined) model.name = input.name;
      if (input.description !== undefined) model.description = input.description;
      if (input.category !== undefined) model.category = input.category;
      if (input.tags !== undefined) model.tags = input.tags;
      model.version += 1;
      model.updatedAt = iso();
      return writeOk(detailOf(model));
    },

    async deleteModel(modelId, options) {
      const model = requireModel(modelId);
      requireVersion(model, options.ifMatch);
      const activeTargets = model.targets.filter((target) => !isTerminalTarget(target.status)).length;
      if (activeTargets > 0) {
        throw new AppError({
          code: "MODEL_IN_USE",
          status: 409,
          title: "模型仍有活跃 target，不能删除",
          current: { modelId, bindings: 0, activeTargets, activeRuns: 0 } satisfies ModelReferencesView,
        });
      }
      models.delete(modelId);
      return writeOk(undefined);
    },

    async createTarget(modelId, input: CreateModelTargetRequest) {
      const model = requireModel(modelId);
      if (model.targets.some((target) => !isTerminalTarget(target.status))) {
        throw new AppError({ code: "MODEL_TARGET_CONFLICT", status: 409, title: "该模型已有未终结 target" });
      }
      const target: PreviewTarget = {
        id: nextId("target"),
        modelId,
        batchId: input.batchId ?? null,
        status: "queued",
        spec: input.spec,
        createdAt: iso(),
        updatedAt: iso(),
        runId: null,
        runStartedAt: null,
      };
      model.targets.push(target);
      model.updatedAt = iso();
      return writeOk(targetViewOf(target));
    },

    async startRun(modelId, targetId) {
      const model = requireModel(modelId);
      const target = model.targets.find((entry) => entry.id === targetId);
      if (target === undefined) {
        throw new AppError({ code: "NOT_FOUND", status: 404, title: "target 不存在" });
      }
      if (target.runId !== null) {
        throw new AppError({ code: "MODEL_TARGET_CONFLICT", status: 409, title: "target 已有 run" });
      }
      const run: PreviewRun = {
        id: nextId("run"),
        targetId,
        modelId,
        status: "running",
        cancelRequested: false,
        createdAt: iso(),
        startedAt: iso(),
        finishedAt: null,
      };
      runs.set(run.id, run);
      target.runId = run.id;
      target.status = "running";
      target.runStartedAt = Date.now();
      target.updatedAt = iso();
      return writeOk({ runId: run.id });
    },

    async cancelTarget(modelId, targetId) {
      const model = requireModel(modelId);
      const target = model.targets.find((entry) => entry.id === targetId);
      if (target === undefined) {
        throw new AppError({ code: "NOT_FOUND", status: 404, title: "target 不存在" });
      }
      if (target.status !== "queued") {
        throw new AppError({ code: "MODEL_TARGET_CONFLICT", status: 409, title: "仅排队中的 target 可取消" });
      }
      target.status = "cancelled";
      target.updatedAt = iso();
      return writeOk(targetViewOf(target));
    },

    async continueRun() {
      return writeOk({ runId: "run-preview", status: "running" as const });
    },

    async checkRun() {
      return writeOk({ runId: "run-preview", status: "running" as const });
    },

    async cancelRun(runId) {
      const run = runs.get(runId);
      if (run === undefined) {
        throw new AppError({ code: "NOT_FOUND", status: 404, title: "Run 不存在或不可见" });
      }
      if (run.status === "succeeded" || run.status === "failed") {
        throw new AppError({ code: "MODEL_RUN_NOT_CANCELABLE", status: 409, title: "Run 已结束，不能取消" });
      }
      run.status = "cancelled";
      run.cancelRequested = true;
      run.finishedAt = iso();
      const model = models.get(run.modelId);
      const target = model?.targets.find((entry) => entry.id === run.targetId);
      if (target !== undefined) {
        target.status = "cancelled";
        target.updatedAt = iso();
      }
      return writeOk(runViewOf(run));
    },

    async createBatch(input: CreateModelBatchRequest) {
      const batch: PreviewBatch = {
        id: nextId("batch"),
        name: input.name,
        status: "open",
        createdAt: iso(),
        updatedAt: iso(),
      };
      batches.set(batch.id, batch);
      return writeOk(batchViewOf(batch));
    },

    async addTargetToBatch(batchId, input) {
      const batch = batches.get(batchId);
      if (batch === undefined) {
        throw new AppError({ code: "NOT_FOUND", status: 404, title: "批次不存在" });
      }
      const target = models.get(input.modelId)?.targets.find((entry) => entry.id === input.targetId);
      if (target === undefined) {
        throw new AppError({ code: "NOT_FOUND", status: 404, title: "target 不存在" });
      }
      target.batchId = batchId;
      refreshBatch(batch);
      return writeOk(batchViewOf(batch));
    },

    async cancelBatch(batchId) {
      const batch = batches.get(batchId);
      if (batch === undefined) {
        throw new AppError({ code: "NOT_FOUND", status: 404, title: "批次不存在" });
      }
      batch.status = "cancelled";
      batch.updatedAt = iso();
      return writeOk(batchViewOf(batch));
    },

    async reviewRevision(modelId, contentDigest, input) {
      const model = requireModel(modelId);
      const revision = model.revisions.find((entry) => entry.contentDigest === contentDigest);
      if (revision === undefined) {
        throw new AppError({ code: "NOT_FOUND", status: 404, title: "revision 不存在" });
      }
      if (revision.reviewStatus !== input.expectedReviewStatus) {
        throw new AppError({ code: "MODEL_REVIEW_CONFLICT", status: 409, title: "审核状态已变化，请重新加载" });
      }
      revision.reviewStatus = input.decision;
      revision.reviewNote = input.note ?? null;
      if (model.targets.some((target) => !isTerminalTarget(target.status))) {
        for (const target of model.targets) {
          if (target.status === "review_pending") {
            target.status = input.decision === "approved" ? "done" : "failed";
            target.updatedAt = iso();
          }
        }
      }
      model.updatedAt = iso();
      return writeOk(revisionManifest(model, revision));
    },

    async publishModel(modelId, input, options) {
      const model = requireModel(modelId);
      requireVersion(model, options.ifMatch);
      const revision = model.revisions.find((entry) => entry.contentDigest === input.contentDigest);
      if (revision === undefined || revision.reviewStatus !== "approved") {
        throw new AppError({
          code: "MODEL_REVISION_NOT_PUBLISHABLE",
          status: 409,
          title: "发布门禁不满足：revision 未通过审核或不存在",
        });
      }
      for (const entry of model.revisions) entry.published = entry.contentDigest === input.contentDigest;
      model.currentDigest = input.contentDigest;
      model.publishedAt = iso();
      model.version += 1;
      model.updatedAt = iso();
      return writeOk(detailOf(model));
    },

    async previewConfirmModel(modelId, input, options) {
      const model = requireModel(modelId);
      requireVersion(model, options.ifMatch);
      if (model.scope !== "family") {
        throw new AppError({ code: "MODEL_SCOPE_INVALID", status: 422, title: "预览确认仅适用于家庭模型" });
      }
      const revision = model.revisions.find((entry) => entry.contentDigest === input.contentDigest);
      if (revision === undefined) {
        throw new AppError({ code: "MODEL_REVISION_NOT_PUBLISHABLE", status: 409, title: "候选 revision 不存在" });
      }
      for (const entry of model.revisions) entry.published = entry.contentDigest === input.contentDigest;
      revision.reviewStatus = "approved";
      model.currentDigest = input.contentDigest;
      model.publishedAt = iso();
      model.version += 1;
      model.updatedAt = iso();
      for (const target of model.targets) {
        if (target.status === "review_pending") {
          target.status = "done";
          target.updatedAt = iso();
        }
      }
      return writeOk({
        model: detailOf(model),
        boundItemId: null,
        contentDigest: input.contentDigest,
      } satisfies PreviewConfirmModelResponse);
    },

    async promoteModel(modelId, options) {
      const model = requireModel(modelId);
      requireVersion(model, options.ifMatch);
      if (model.scope !== "family") {
        throw new AppError({ code: "MODEL_NOT_PROMOTABLE", status: 409, title: "模型已是系统作用域" });
      }
      if (model.currentDigest === null) {
        throw new AppError({ code: "MODEL_NOT_PROMOTABLE", status: 409, title: "草稿模型不能提升为系统作用域" });
      }
      model.scope = "system";
      model.version += 1;
      model.updatedAt = iso();
      return writeOk(detailOf(model));
    },

    async getLibraryState() {
      return readOk({
        activeRuntimeProfile: activeProfile,
        catalogVersion: 1,
        currentReleaseDigest: null,
        modelCounts: {
          system: [...models.values()].filter((model) => model.scope === "system").length,
          family: [...models.values()].filter((model) => model.scope === "family").length,
        },
        updatedAt: iso(),
      } satisfies ModelLibraryStateView);
    },

    async getLibraryHealth() {
      return readOk({
        publishedModels: [...models.values()].filter((model) => model.currentDigest !== null).length,
        draftModels: [...models.values()].filter((model) => model.currentDigest === null).length,
        pendingRevisions: [...models.values()]
          .flatMap((model) => model.revisions)
          .filter((revision) => revision.reviewStatus === "pending").length,
        profileStaleModels: 0,
        assetMissingModels: 0,
        danglingBindings: 0,
        activeRuns: [...runs.values()].filter((run) => run.status === "queued" || run.status === "running").length,
        catalogVersion: 1,
        activeRuntimeProfile: activeProfile,
        currentReleaseDigest: null,
      } satisfies ModelLibraryHealthView);
    },

    async exportRelease() {
      return notReady("发行物导出");
    },

    async previewReleaseImport() {
      return notReady("发行物导入预演");
    },

    async applyReleaseImport() {
      return notReady("发行物导入应用");
    },

    async uploadReleasePackage() {
      return notReady("发行物整包上传");
    },

    async stageAsset() {
      return notReady("发行物资产暂存");
    },

    async preflightProfile() {
      return notReady("RuntimeProfile 预演");
    },

    async cutoverProfile() {
      return notReady("RuntimeProfile 切换");
    },
  };

  return { modelLibrary };
}

