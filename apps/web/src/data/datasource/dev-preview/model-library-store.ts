/**
 * DEV 预览模型库内存存储：模型/候选 revision/target/run/batch 状态与只读视图派生。
 *
 * 职责：为 `model-library.ts` 的 `ModelLibraryApi` 预览实现提供内存状态与派生函数：
 * 种子模型、候选 revision 装配、target/run 按时间推进、工作台/详情/manifest 视图、批次汇总。
 *
 * 边界：不做 HTTP/React；不模拟发行链与 RuntimeProfile（由 API 实现明确 NOT_READY）；
 * 候选内容使用内联 manifest/SVG/IR（`model-content-fixtures`），不访问网络。
 *
 * 依赖方向：`@guiwei/shared` 类型、同目录内容夹具与 `../../http/app-error`；禁止依赖页面。
 *
 * 关键不变量：
 * - 目录只返回已发布模型；工作台返回全部可管理模型；
 * - target/run 状态机按时间推进只在读取时发生；每个 target 至多一个 run；
 * - 批次状态由 target 汇总；预览时钟与 id 单调递增。
 */
import type {
  ModelBatchView,
  ModelLibraryDetail,
  ModelLibraryScope,
  ModelRevisionAsset,
  ModelRevisionManifest,
  ModelRunView,
  ModelTargetStatus,
  ModelTargetView,
} from "@guiwei/shared";

import { AppError } from "../../http/app-error";
import { previewDigest, previewIrUrl, previewSvg } from "./model-content-fixtures";

/** 预览生成阶段时长（毫秒）。 */
export const PREVIEW_RUN_MS = 2_400;

/** 生成模拟结果模式。 */
export type PreviewModelLibraryMode = "ok" | "dead";

/** 预览模型库依赖。 */
export interface PreviewModelLibraryOptions {
  /** 生成模拟结果模式。 */
  readonly mode?: PreviewModelLibraryMode;
}

/** 预览时间（相对当前时间，保证「更新时间」可读）。 */
export function iso(offsetMs = 0): string {
  return new Date(Date.now() + offsetMs).toISOString();
}

/** 预览 revision（内存）。 */
export interface PreviewRevision {
  readonly contentDigest: string;
  readonly name: string;
  readonly runtimeProfile: string;
  readonly createdAt: string;
  reviewStatus: "pending" | "approved" | "rejected";
  reviewNote: string | null;
  published: boolean;
}

/** 预览模型（内存）。 */
export interface PreviewModel {
  id: string;
  scope: ModelLibraryScope;
  name: string;
  description: string | null;
  category: string | null;
  tags: string[];
  version: number;
  createdAt: string;
  updatedAt: string;
  currentDigest: string | null;
  publishedAt: string | null;
  revisions: PreviewRevision[];
  targets: PreviewTarget[];
}

/** 预览 target（内存）。 */
export interface PreviewTarget {
  readonly id: string;
  readonly modelId: string;
  batchId: string | null;
  status: ModelTargetStatus;
  readonly spec: Record<string, unknown>;
  readonly createdAt: string;
  updatedAt: string;
  runId: string | null;
  runStartedAt: number | null;
}

/** 预览 run（内存）。 */
export interface PreviewRun {
  readonly id: string;
  readonly targetId: string;
  readonly modelId: string;
  status: "queued" | "running" | "succeeded" | "failed" | "cancelled";
  cancelRequested: boolean;
  readonly createdAt: string;
  startedAt: string | null;
  finishedAt: string | null;
  errorSummary?: string;
}

/** 预览批次（内存）。 */
export interface PreviewBatch {
  readonly id: string;
  name: string;
  status: "open" | "running" | "done" | "failed" | "cancelled";
  readonly createdAt: string;
  updatedAt: string;
}

let sequence = 0;

/** 下一个预览 id（时间递增保证稳定排序）。 */
export function nextId(prefix: string): string {
  sequence += 1;
  return `${prefix}-preview-${sequence.toString(36).padStart(4, "0")}`;
}


/** 预览模型库内存存储句柄。 */
export interface PreviewModelLibraryStore {
  readonly models: Map<string, PreviewModel>;
  readonly runs: Map<string, PreviewRun>;
  readonly batches: Map<string, PreviewBatch>;
  readonly activeProfile: string;
  readonly mode: PreviewModelLibraryMode;
  readonly requireModel: (modelId: string) => PreviewModel;
  readonly requireVersion: (
    model: PreviewModel,
    ifMatch: number | string | null | undefined,
  ) => void;
  readonly revisionManifest: (
    model: PreviewModel,
    revision: PreviewRevision,
  ) => ModelRevisionManifest;
  readonly detailOf: (model: PreviewModel) => ModelLibraryDetail;
  readonly isTerminalTarget: (status: ModelTargetStatus) => boolean;
  readonly advanceTargets: () => void;
  readonly runViewOf: (run: PreviewRun) => ModelRunView;
  readonly targetViewOf: (target: PreviewTarget) => ModelTargetView;
  readonly batchViewOf: (batch: PreviewBatch) => ModelBatchView;
  readonly refreshBatch: (batch: PreviewBatch) => void;
}

/**
 * 创建 DEV 预览模型库内存存储。
 *
 * @param options 生成模式等可调项。
 * @returns 内存状态与派生函数集合。
 */
export function createPreviewModelLibraryStore(
  options: PreviewModelLibraryOptions = {},
): PreviewModelLibraryStore {
  const mode = options.mode ?? "ok";
  const models = new Map<string, PreviewModel>();
  const runs = new Map<string, PreviewRun>();
  const batches = new Map<string, PreviewBatch>();
  const activeProfile = "clay-kit/3";

  /** 装配一个已发布系统模型 + 一个家庭模型，保证目录/工作台首屏非空。 */
  const seedModel = (
    id: string,
    scope: ModelLibraryScope,
    name: string,
    category: string,
    seed: string,
  ): PreviewModel => {
    const contentDigest = previewDigest(seed);
    const revision: PreviewRevision = {
      contentDigest,
      name,
      runtimeProfile: activeProfile,
      createdAt: iso(-86_400_000),
      reviewStatus: "approved",
      reviewNote: null,
      published: true,
    };
    const now = iso(-3_600_000);
    const model: PreviewModel = {
      id,
      scope,
      name,
      description: `${name}的预览数据`,
      category,
      tags: [category],
      version: 1,
      createdAt: now,
      updatedAt: now,
      currentDigest: contentDigest,
      publishedAt: now,
      revisions: [revision],
      targets: [],
    };
    models.set(id, model);
    return model;
  };

  seedModel("model-preview-system-box", "system", "预览木盒", "收纳", "system-box");
  seedModel("model-preview-family-basket", "family", "预览藤篮", "收纳", "family-basket");

  const requireModel = (modelId: string): PreviewModel => {
    const model = models.get(modelId);
    if (model === undefined) {
      throw new AppError({ code: "NOT_FOUND", status: 404, title: "模型不存在或不可见" });
    }
    return model;
  };

  const requireVersion = (model: PreviewModel, ifMatch: number | string | null | undefined): void => {
    const expected = typeof ifMatch === "number" ? ifMatch : Number.NaN;
    if (!Number.isFinite(expected) || expected !== model.version) {
      throw new AppError({
        code: "CONFLICT",
        status: 409,
        title: "模型已被更新，请重新加载后再操作",
        currentVersion: model.version,
      });
    }
  };

  /** 候选 revision 的内容视图（五视图 + 证据 + IR）。 */
  const revisionManifest = (model: PreviewModel, revision: PreviewRevision): ModelRevisionManifest => {
    const assets: ModelRevisionAsset[] = [
      { digest: previewDigest(`${revision.contentDigest}:ir`), role: "ir", ordinal: 0, sizeBytes: 512, mime: "application/json" },
      { digest: previewDigest(`${revision.contentDigest}:hero`), role: "preview_hero", ordinal: 0, sizeBytes: 1024, mime: "image/svg+xml" },
    ];
    const previews = (["hero", "front", "right", "back", "left"] as const).map((view, index) => ({
      view,
      assetDigest: assets[Math.min(index, assets.length - 1)]?.digest ?? previewDigest(view),
      contentUrl: previewSvg(revision.name, view),
    }));
    return {
      modelId: model.id,
      contentDigest: revision.contentDigest,
      runtimeProfile: revision.runtimeProfile,
      ir: {
        assetDigest: assets[0]?.digest ?? previewDigest("ir"),
        sizeBytes: 512,
        mime: "application/json",
        contentUrl: previewIrUrl(revision.contentDigest),
      },
      previews,
      evidence: {
        assetDigests: [previewDigest(`${revision.contentDigest}:evidence`)],
        evaluation: { verdict: "pending", score: null },
      },
      versionVector: { ir: "2", kit: "clay-kit/3" },
      measurements: { widthCm: 30.1, heightCm: 17.2, depthCm: 22.6 },
      review: {
        status: revision.reviewStatus,
        note: revision.reviewNote,
        reviewedAt: null,
        reviewedBy: null,
      },
      published: revision.published,
    };
  };

  const detailOf = (model: PreviewModel): ModelLibraryDetail => {
    const current = model.revisions.find((revision) => revision.contentDigest === model.currentDigest);
    return {
      id: model.id,
      scope: model.scope,
      name: model.name,
      description: model.description,
      category: model.category,
      tags: model.tags,
      coverUrl: current === undefined ? null : previewSvg(model.name, "hero"),
      currentRevision:
        current === undefined
          ? null
          : {
              contentDigest: current.contentDigest,
              runtimeProfile: current.runtimeProfile,
              publishedAt: model.publishedAt ?? current.createdAt,
              previews: (["hero", "front", "right", "back", "left"] as const).map((view) => ({
                view,
                assetDigest: previewDigest(`${current.contentDigest}:${view}`),
                contentUrl: previewSvg(model.name, view),
              })),
              measurements: { widthCm: 30.1, heightCm: 17.2, depthCm: 22.6 },
            },
      manageable: true,
      createdAt: model.createdAt,
      updatedAt: model.updatedAt,
      version: model.version,
      workbenchSummary: {
        revisionCount: model.revisions.length,
        pendingReviewCount: model.revisions.filter((revision) => revision.reviewStatus === "pending").length,
        activeTargetCount: model.targets.filter((target) => !isTerminalTarget(target.status)).length,
        activeRunCount: [...runs.values()].filter(
          (run) => run.modelId === model.id && (run.status === "queued" || run.status === "running"),
        ).length,
      },
    };
  };

  const isTerminalTarget = (status: ModelTargetStatus): boolean =>
    status === "done" || status === "failed" || status === "cancelled";

  const advanceTargets = (): void => {
    for (const model of models.values()) {
      for (const target of model.targets) {
        if (target.runId === null || target.status !== "running") continue;
        const run = runs.get(target.runId);
        if (run === undefined || run.status !== "running") continue;
        if (target.runStartedAt === null || Date.now() - target.runStartedAt < PREVIEW_RUN_MS) continue;
        if (mode === "dead") {
          run.status = "failed";
          run.finishedAt = iso();
          run.errorSummary = "预览模拟：内容链执行失败";
          target.status = "failed";
        } else {
          const contentDigest = previewDigest(`${target.id}:revision`);
          model.revisions.push({
            contentDigest,
            name: model.name,
            runtimeProfile: activeProfile,
            createdAt: iso(),
            reviewStatus: "pending",
            reviewNote: null,
            published: false,
          });
          run.status = "succeeded";
          run.finishedAt = iso();
          target.status = "review_pending";
        }
        target.updatedAt = iso();
      }
    }
  };

  const runViewOf = (run: PreviewRun): ModelRunView => {
    const succeeded = run.status === "succeeded";
    const model = models.get(run.modelId);
    const latestCandidate = model?.revisions.find((revision) => !revision.published)?.contentDigest;
    return {
      id: run.id,
      targetId: run.targetId,
      modelId: run.modelId,
      status: run.status,
      cancelRequested: run.cancelRequested,
      ...(run.status === "running" ? { stage: "rendering" } : {}),
      ...(succeeded && latestCandidate !== undefined ? { previewRefs: [latestCandidate] } : {}),
      ...(run.errorSummary === undefined ? {} : { errorSummary: run.errorSummary }),
      createdAt: run.createdAt,
      startedAt: run.startedAt,
      finishedAt: run.finishedAt,
    };
  };

  const targetViewOf = (target: PreviewTarget): ModelTargetView => ({
    id: target.id,
    modelId: target.modelId,
    batchId: target.batchId,
    itemId: null,
    status: target.status,
    spec: target.spec,
    createdBy: null,
    createdAt: target.createdAt,
    updatedAt: target.updatedAt,
  });

  const batchViewOf = (batch: PreviewBatch): ModelBatchView => ({
    id: batch.id,
    name: batch.name,
    status: batch.status,
    createdBy: null,
    createdAt: batch.createdAt,
    updatedAt: batch.updatedAt,
  });

  const refreshBatch = (batch: PreviewBatch): void => {
    const targets = [...models.values()].flatMap((model) => model.targets).filter((target) => target.batchId === batch.id);
    if (targets.length === 0) return;
    if (targets.every((target) => isTerminalTarget(target.status))) {
      batch.status = targets.some((target) => target.status === "failed") ? "failed" : "done";
    } else if (targets.some((target) => target.status !== "queued")) {
      batch.status = "running";
    }
    batch.updatedAt = iso();
  };

  return {
    models,
    runs,
    batches,
    activeProfile,
    mode,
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
  };
}
