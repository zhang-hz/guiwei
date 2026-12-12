/**
 * 模型库 UI 测试夹具：目录项、工作台行、详情、revision、引用清单、发行/Profile 计划。
 *
 * 职责：为 `features/model-library` 组件与视图模型测试提供共享 DTO 构造器；默认值满足
 * 服务端读投影的形状，测试只覆盖与断言相关的差异字段。
 *
 * 边界：不进入生产入口（只被测试 import）；不模拟服务端校验语义——需要非法输入时由测试
 * 显式构造并断言客户端展示，不把这里当作契约来源。
 *
 * 依赖方向：只依赖 `@guiwei/shared` 的 DTO 类型；禁止依赖 React/页面。
 *
 * 关键不变量：摘要固定为 `sha256:` + 64 位十六进制；时间固定 UTC，测试不依赖本机时区格式。
 */
import type {
  ModelCatalogItem,
  ModelLibraryDetail,
  ModelLibraryHealthView,
  ModelLibraryStateView,
  ModelProfilePlanView,
  ModelReferencesView,
  ModelReleasePlanView,
  ModelRevisionSummary,
  WorkbenchModelView,
} from "@guiwei/shared";

/** 固定摘要：`a` 重复 64 位。 */
export const DIGEST_A = `sha256:${"a".repeat(64)}`;
/** 固定摘要：`b` 重复 64 位。 */
export const DIGEST_B = `sha256:${"b".repeat(64)}`;
/** 固定摘要：`c` 重复 64 位。 */
export const DIGEST_C = `sha256:${"c".repeat(64)}`;

/** 构造目录项（默认已发布系统模型）。 */
export function makeCatalogItem(overrides: Partial<ModelCatalogItem> = {}): ModelCatalogItem {
  return {
    id: "model-catalog-1",
    scope: "system",
    name: "木盒",
    description: "收纳用的木盒",
    category: "收纳",
    tags: ["木质", "桌面"],
    coverUrl: "https://example.test/cover.webp",
    currentRevision: {
      contentDigest: DIGEST_A,
      runtimeProfile: "clay-kit/3",
      previewUrls: ["https://example.test/hero.webp"],
      measurements: { widthCm: 30.08, heightCm: 17.2, depthCm: 22.56 },
    },
    publishedAt: "2026-01-02T03:04:00Z",
    updatedAt: "2026-01-03T04:05:00Z",
    ...overrides,
  };
}

/** 构造工作台行（默认已发布、无活跃运行）。 */
export function makeWorkbenchRow(overrides: Partial<WorkbenchModelView> = {}): WorkbenchModelView {
  return {
    id: "model-workbench-1",
    scope: "family",
    name: "藤篮",
    category: "收纳",
    tags: [],
    status: "published",
    currentRevision: {
      contentDigest: DIGEST_B,
      runtimeProfile: "clay-kit/3",
      publishedAt: "2026-01-04T05:06:00Z",
    },
    pendingReviewCount: 0,
    latestTarget: null,
    activeRun: null,
    manageable: true,
    version: 3,
    updatedAt: "2026-01-05T06:07:00Z",
    ...overrides,
  };
}

/** 构造详情（默认可管理家庭模型、有当前版本与工作台摘要）。 */
export function makeDetail(overrides: Partial<ModelLibraryDetail> = {}): ModelLibraryDetail {
  return {
    id: "model-detail-1",
    scope: "family",
    name: "藤篮",
    description: "手编藤篮",
    category: "收纳",
    tags: ["藤编"],
    coverUrl: null,
    currentRevision: {
      contentDigest: DIGEST_B,
      runtimeProfile: "clay-kit/3",
      publishedAt: "2026-01-04T05:06:00Z",
      previews: [
        { view: "hero", assetDigest: DIGEST_A, contentUrl: "https://example.test/hero.webp" },
      ],
      measurements: { widthCm: 28, heightCm: 16, depthCm: 20 },
    },
    manageable: true,
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-05T06:07:00Z",
    version: 4,
    workbenchSummary: {
      revisionCount: 3,
      pendingReviewCount: 1,
      activeTargetCount: 0,
      activeRunCount: 0,
    },
    ...overrides,
  };
}

/** 构造 revision 摘要（默认待审候选）。 */
export function makeRevisionSummary(
  overrides: Partial<ModelRevisionSummary> = {},
): ModelRevisionSummary {
  return {
    contentDigest: DIGEST_C,
    runtimeProfile: "clay-kit/3",
    reviewStatus: "pending",
    reviewNote: null,
    createdAt: "2026-01-05T00:00:00Z",
    published: false,
    ...overrides,
  };
}

/** 构造引用清单（默认零引用）。 */
export function makeReferences(overrides: Partial<ModelReferencesView> = {}): ModelReferencesView {
  return {
    modelId: "model-detail-1",
    bindings: 0,
    activeTargets: 0,
    activeRuns: 0,
    ...overrides,
  };
}

/** 构造环境状态视图。 */
export function makeLibraryState(
  overrides: Partial<ModelLibraryStateView> = {},
): ModelLibraryStateView {
  return {
    activeRuntimeProfile: "clay-kit/3",
    catalogVersion: 12,
    currentReleaseDigest: DIGEST_A,
    modelCounts: { system: 4, family: 6 },
    updatedAt: "2026-01-05T06:07:00Z",
    ...overrides,
  };
}

/** 构造健康视图。 */
export function makeLibraryHealth(
  overrides: Partial<ModelLibraryHealthView> = {},
): ModelLibraryHealthView {
  return {
    publishedModels: 8,
    draftModels: 2,
    pendingRevisions: 1,
    profileStaleModels: 0,
    assetMissingModels: 0,
    danglingBindings: 0,
    activeRuns: 0,
    catalogVersion: 12,
    activeRuntimeProfile: "clay-kit/3",
    currentReleaseDigest: DIGEST_A,
    ...overrides,
  };
}

/** 构造发行导入预演计划（默认 apply 且有冲突）。 */
export function makeReleasePlan(
  overrides: Partial<ModelReleasePlanView> = {},
): ModelReleasePlanView {
  return {
    action: "apply",
    manifestDigest: DIGEST_A,
    runtimeProfile: "clay-kit/3",
    create: [{ id: "model-new", name: "新模型", currentRevisionDigest: null }],
    update: [],
    remove: [{ id: "model-old", name: "旧模型", currentRevisionDigest: DIGEST_B, bindings: 2 }],
    conflicts: [
      {
        kind: "bound_model_removal",
        modelId: "model-old",
        detail: "模型仍被物品绑定，不能删除",
      },
    ],
    planDigest: DIGEST_C,
    ...overrides,
  };
}

/** 构造 RuntimeProfile preflight 计划（默认有缺口、不可切换）。 */
export function makeProfilePlan(
  overrides: Partial<ModelProfilePlanView> = {},
): ModelProfilePlanView {
  return {
    activeProfile: "clay-kit/3",
    targetProfile: "clay-kit/4",
    revisionMappings: [],
    bindingCount: 0,
    gaps: [
      {
        kind: "not_approved",
        modelId: "model-old",
        fromDigest: DIGEST_B,
        detail: "当前版本未通过审核",
      },
    ],
    canApply: false,
    planDigest: DIGEST_C,
    ...overrides,
  };
}
