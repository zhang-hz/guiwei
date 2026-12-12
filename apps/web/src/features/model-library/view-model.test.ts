/**
 * 模型库纯视图模型单测：角色能力、状态/色调映射、行主操作、错误文案与详情状态。
 *
 * 覆盖评审缺口（UI 状态矩阵）中不需要渲染的部分：把「角色 × 作用域 × 状态 × 动作」的
 * 派生规则锁在纯函数层，组件测试只验证展示与交互编排。
 *
 * 边界：不启动查询/不渲染组件；错误对象用 `AppError` 构造，断言只针对稳定错误码。
 */
import { describe, expect, it } from "vitest";

import type {
  ModelCatalogItem,
  ModelLibraryDetail,
  ModelProfilePlanView,
  ModelReleasePlanView,
  ModelRunView,
  ModelTargetView,
} from "@guiwei/shared";

import { AppError } from "../../data/http/app-error";
import {
  BATCH_STATUS_LABELS,
  MODEL_STATE_LABELS,
  MODEL_RUN_POLL_MS,
  REVIEW_STATUS_LABELS,
  RUN_STATUS_LABELS,
  SCOPE_LABELS,
  TARGET_STATUS_LABELS,
  batchStatusTone,
  canStartTargetRun,
  describeModelLibraryError,
  isActiveTarget,
  isConflictError,
  isModelInUseError,
  isRunCancelable,
  measurementFacts,
  modelDetailState,
  modelLibraryCapabilities,
  modelStateTone,
  pendingCandidatesOf,
  referencesFromError,
  reviewStatusTone,
  runStatusTone,
  scopeTone,
  shortDigest,
  targetSpecFacts,
  targetSpecOf,
  targetStatusTone,
  visibleModelTags,
  workbenchPrimaryAction,
} from "./view-model";
import { DIGEST_A, DIGEST_B, DIGEST_C, makeCatalogItem, makeDetail, makeWorkbenchRow } from "./test-fixtures";

/** 构造目标视图（只填断言所需字段）。 */
function target(status: ModelTargetView["status"]): ModelTargetView {
  return {
    id: "target-1",
    modelId: "model-detail-1",
    batchId: null,
    itemId: null,
    status,
    spec: {},
    createdBy: null,
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:00:00Z",
  } satisfies ModelTargetView;
}

/** 构造 run 视图（只填断言所需字段）。 */
function run(status: ModelRunView["status"]): ModelRunView {
  return {
    id: "run-1",
    targetId: "target-1",
    modelId: "model-detail-1",
    status,
    cancelRequested: false,
    createdAt: "2026-01-01T00:00:00Z",
    startedAt: null,
    finishedAt: null,
  } satisfies ModelRunView;
}

describe("模型库角色能力", () => {
  it("owner/admin 可管理系统库；editor 可写家庭；viewer/未登录只读", () => {
    expect(modelLibraryCapabilities("owner")).toEqual({ admin: true, canWrite: true, showWorkbench: true });
    expect(modelLibraryCapabilities("admin")).toEqual({ admin: true, canWrite: true, showWorkbench: true });
    expect(modelLibraryCapabilities("editor")).toEqual({ admin: false, canWrite: true, showWorkbench: true });
    expect(modelLibraryCapabilities("viewer")).toEqual({ admin: false, canWrite: false, showWorkbench: false });
    expect(modelLibraryCapabilities(null)).toEqual({ admin: false, canWrite: false, showWorkbench: false });
  });
});

describe("作用域与状态映射", () => {
  it("系统/家庭有不同徽标色调与文案", () => {
    expect(SCOPE_LABELS.system).toBe("系统");
    expect(SCOPE_LABELS.family).toBe("家庭");
    expect(scopeTone("system")).toBe("accent");
    expect(scopeTone("family")).toBe("neutral");
  });

  it("当前指针派生状态只有草稿/已发布两态", () => {
    expect(MODEL_STATE_LABELS).toEqual({ draft: "尚未发布", published: "已发布" });
    expect(modelStateTone("published")).toBe("success");
    expect(modelStateTone("draft")).toBe("warning");
  });

  it("审核/target/run/batch 每个枚举都有中文名与色调", () => {
    expect(Object.values(REVIEW_STATUS_LABELS)).toEqual(["待审核", "已通过", "已拒绝"]);
    expect(reviewStatusTone("pending")).toBe("warning");
    expect(reviewStatusTone("approved")).toBe("success");
    expect(reviewStatusTone("rejected")).toBe("danger");
    expect(Object.keys(TARGET_STATUS_LABELS)).toHaveLength(6);
    expect(targetStatusTone("done")).toBe("success");
    expect(targetStatusTone("failed")).toBe("danger");
    expect(targetStatusTone("review_pending")).toBe("warning");
    expect(targetStatusTone("queued")).toBe("accent");
    expect(targetStatusTone("cancelled")).toBe("muted");
    expect(Object.keys(RUN_STATUS_LABELS)).toHaveLength(5);
    expect(runStatusTone("succeeded")).toBe("success");
    expect(runStatusTone("running")).toBe("accent");
    expect(runStatusTone("cancelled")).toBe("muted");
    expect(Object.keys(BATCH_STATUS_LABELS)).toHaveLength(5);
    expect(batchStatusTone("done")).toBe("success");
    expect(batchStatusTone("open")).toBe("warning");
    expect(batchStatusTone("running")).toBe("accent");
    expect(batchStatusTone("cancelled")).toBe("muted");
    expect(MODEL_RUN_POLL_MS).toBeGreaterThan(0);
  });

  it("未终结 target 只有排队/生成中/待审核；run 只有排队/生成中可取消", () => {
    expect(isActiveTarget("queued")).toBe(true);
    expect(isActiveTarget("running")).toBe(true);
    expect(isActiveTarget("review_pending")).toBe(true);
    expect(isActiveTarget("done")).toBe(false);
    expect(isActiveTarget("failed")).toBe(false);
    expect(isActiveTarget("cancelled")).toBe(false);
    expect(isRunCancelable(run("queued"))).toBe(true);
    expect(isRunCancelable(run("running"))).toBe(true);
    expect(isRunCancelable(run("succeeded"))).toBe(false);
    expect(isRunCancelable(null)).toBe(false);
  });
});

describe("工作台行唯一主操作", () => {
  it("活跃 run 优先；取消中带后缀", () => {
    const row = makeWorkbenchRow({
      activeRun: { id: "run-1", status: "running", cancelRequested: true },
    });
    expect(workbenchPrimaryAction(row, null, null, "family")).toEqual({
      kind: "view-run",
      label: "查看运行（取消中）",
    });
    const queued = makeWorkbenchRow({
      activeRun: { id: "run-1", status: "queued", cancelRequested: false },
    });
    expect(workbenchPrimaryAction(queued, null, null, "family").label).toBe("查看运行");
  });

  it("未终结 target 进入查看运行", () => {
    const row = makeWorkbenchRow({
      latestTarget: { id: "target-1", status: "review_pending", updatedAt: "2026-01-01T00:00:00Z" },
    });
    expect(workbenchPrimaryAction(row, null, null, "system")).toEqual({
      kind: "view-run",
      label: "查看运行",
    });
  });

  it("待审核候选按作用域给出不同动作文案", () => {
    const row = makeWorkbenchRow();
    expect(workbenchPrimaryAction(row, DIGEST_A, null, "family")).toEqual({
      kind: "review",
      label: "预览并确认",
    });
    expect(workbenchPrimaryAction(row, DIGEST_A, null, "system")).toEqual({
      kind: "review",
      label: "预览并审核",
    });
  });

  it("approved 未发布 → 发布；草稿 → 生成；其余 → 查看当前版本", () => {
    const row = makeWorkbenchRow();
    expect(workbenchPrimaryAction(row, null, DIGEST_B, "system")).toEqual({
      kind: "publish",
      label: "发布当前版本",
    });
    const draft = makeWorkbenchRow({ status: "draft", currentRevision: null });
    expect(workbenchPrimaryAction(draft, null, null, "family")).toEqual({
      kind: "generate",
      label: "生成新版本",
    });
    expect(workbenchPrimaryAction(row, null, null, "family")).toEqual({
      kind: "view-published",
      label: "查看当前版本",
    });
  });
});

describe("错误码文案与冲突判定", () => {
  it("已知错误码映射稳定文案，不解析 detail", () => {
    const error = new AppError({
      code: "MODEL_IN_USE",
      status: 409,
      title: "模型仍被引用",
      detail: "内部细节不应显示",
    });
    expect(describeModelLibraryError(error)).toContain("解绑");
    expect(describeModelLibraryError(error)).not.toContain("内部细节");
    expect(describeModelLibraryError(new AppError({ code: "UNKNOWN_CODE", status: 400, title: "x" }))).toBe(
      "操作没有完成，可以重试或稍后再来。",
    );
    expect(describeModelLibraryError(new Error("boom"), "自定义兜底")).toBe("自定义兜底");
  });

  it("冲突判定覆盖 409、CONFLICT 与计划过期码", () => {
    expect(isConflictError(new AppError({ code: "CONFLICT", status: 409, title: "x" }))).toBe(true);
    expect(isConflictError(new AppError({ code: "ANY", status: 409, title: "x" }))).toBe(true);
    expect(
      isConflictError(new AppError({ code: "MODEL_PROFILE_PLAN_STALE", status: 409, title: "x" })),
    ).toBe(true);
    expect(
      isConflictError(new AppError({ code: "MODEL_RELEASE_PLAN_STALE", status: 409, title: "x" })),
    ).toBe(true);
    expect(isConflictError(new AppError({ code: "NOT_FOUND", status: 404, title: "x" }))).toBe(false);
    expect(isConflictError(new Error("x"))).toBe(false);
  });

  it("引用守卫错误可读出绑定/target/run 计数，结构缺失按 0", () => {
    const inUse = new AppError({
      code: "MODEL_IN_USE",
      status: 409,
      title: "模型仍被引用",
      current: { bindings: 2, activeTargets: 1, activeRuns: 3 },
    });
    expect(isModelInUseError(inUse)).toBe(true);
    expect(referencesFromError(inUse)).toEqual({ bindings: 2, activeTargets: 1, activeRuns: 3 });
    const partial = new AppError({
      code: "MODEL_IN_USE",
      status: 409,
      title: "模型仍被引用",
      current: { bindings: 1 },
    });
    expect(referencesFromError(partial)).toEqual({ bindings: 1, activeTargets: 0, activeRuns: 0 });
    expect(referencesFromError(new AppError({ code: "MODEL_IN_USE", status: 409, title: "x" }))).toBeNull();
    expect(referencesFromError(new AppError({ code: "NOT_FOUND", status: 404, title: "x" }))).toBeNull();
    expect(isModelInUseError(new AppError({ code: "NOT_FOUND", status: 404, title: "x" }))).toBe(false);
  });
});

describe("展示工具", () => {
  it("摘要只显示 8 位短标签；非法时间返回空串", () => {
    expect(shortDigest(DIGEST_A)).toBe("aaaaaaaa");
    expect(shortDigest("plain")).toBe("plain");
    expect(shortDigest("sha256:1234567890abcdef")).toBe("12345678");
  });

  it("测量摘要只读取三轴 cm 数值并保留一位小数", () => {
    expect(measurementFacts({ widthCm: 30.08, heightCm: 17.2, depthCm: 22.56 })).toEqual([
      "宽 30.1 cm",
      "高 17.2 cm",
      "深 22.6 cm",
    ]);
    expect(measurementFacts({ widthCm: "not-a-number", nodes: 5 })).toEqual([]);
  });

  it("候选挑选优先 pending，其次 approved 未发布", () => {
    const revisions = [
      { contentDigest: DIGEST_A, reviewStatus: "rejected" as const, published: false },
      { contentDigest: DIGEST_B, reviewStatus: "approved" as const, published: true },
      { contentDigest: DIGEST_C, reviewStatus: "approved" as const, published: false },
    ];
    const result = pendingCandidatesOf(revisions);
    expect(result.pending).toBeNull();
    expect(result.approved?.contentDigest).toBe(DIGEST_C);
    const pending = pendingCandidatesOf([
      { contentDigest: DIGEST_A, reviewStatus: "pending" as const, published: false },
      ...revisions,
    ]);
    expect(pending.pending?.contentDigest).toBe(DIGEST_A);
    expect(pendingCandidatesOf([])).toEqual({ pending: null, approved: null });
  });

  it("详情状态区分草稿、Profile 不一致、缺预览与可用", () => {
    expect(modelDetailState(makeDetail({ currentRevision: null }), "clay-kit/3")).toEqual({
      status: "draft",
      unavailableReason: null,
    });
    expect(modelDetailState(makeDetail(), "clay-kit/3")).toEqual({
      status: "published",
      unavailableReason: null,
    });
    expect(modelDetailState(makeDetail(), "clay-kit/4").unavailableReason).toContain("clay-kit/3");
    const noPreview = makeDetail();
    if (noPreview.currentRevision !== null) {
      noPreview.currentRevision.previews = [];
    }
    expect(modelDetailState(noPreview, "clay-kit/3").unavailableReason).toContain("缺少预览资产");
  });

  it("target 规格只读取稳定字段：要求、描述与参考照片数", () => {
    expect(
      targetSpecFacts({
        instruction: "  做一个木质收纳盒  ",
        description: "带盖",
        referenceFileIds: ["file-1", "file-2"],
      }),
    ).toEqual(["做一个木质收纳盒", "带盖", "参考照片 2 张"]);
    expect(targetSpecFacts({ mode: "create", color: 3 })).toEqual([]);
    expect(canStartTargetRun(target("queued"))).toBe(true);
    expect(canStartTargetRun(target("running"))).toBe(false);
    expect(canStartTargetRun(undefined)).toBe(false);
  });

  it("表单输入转换为 target spec：去空白、参考照片最多 4 张、颜色可选", () => {
    expect(
      targetSpecOf({
        mode: "instruction",
        instruction: "  添加提手 ",
        referenceFileIds: ["f1", "f2", "f3", "f4", "f5"],
        color: "#C9805C",
      }),
    ).toEqual({
      mode: "instruction",
      instruction: "添加提手",
      referenceFileIds: ["f1", "f2", "f3", "f4"],
      color: "#C9805C",
    });
    expect(targetSpecOf({ mode: "create", instruction: "   " })).toEqual({ mode: "create" });
  });
});

// 保证测试夹具的默认值形态能直接喂给组件测试（避免夹具与 DTO 漂移时只在一处失败）。
describe("共享夹具与 DTO 形状", () => {
  it("目录项与详情默认夹具字段完整", () => {
    const item: ModelCatalogItem = makeCatalogItem();
    expect(item.currentRevision.contentDigest).toMatch(/^sha256:[0-9a-f]{64}$/u);
    const detail: ModelLibraryDetail = makeDetail();
    expect(detail.currentRevision?.runtimeProfile).toBe("clay-kit/3");
  });

  it("发行/Profile 计划夹具可被视图直接消费", () => {
    const release: ModelReleasePlanView = {
      action: "apply",
      manifestDigest: DIGEST_A,
      runtimeProfile: "clay-kit/3",
      create: [],
      update: [],
      remove: [],
      conflicts: [],
      planDigest: DIGEST_B,
    };
    const profile: ModelProfilePlanView = {
      activeProfile: "clay-kit/3",
      targetProfile: "clay-kit/4",
      revisionMappings: [],
      bindingCount: 0,
      gaps: [],
      canApply: true,
      planDigest: DIGEST_C,
    };
    expect(release.action).toBe("apply");
    expect(profile.canApply).toBe(true);
  });
});

describe("可见标签投影（visibleModelTags）", () => {
  it("排除与分类同值的标签（trim 与大小写不敏感），分类 Tag 只出现一次", () => {
    expect(visibleModelTags("收纳", ["收纳", " 收纳 ", "木质", "WOOD", "wood"])).toEqual([
      "木质",
      "WOOD",
    ]);
  });

  it("排除作用域标签：系统模型/家庭模型与该作用域 Badge 文案", () => {
    expect(visibleModelTags(null, ["系统模型", "家庭模型", "木质"], "system")).toEqual(["木质"]);
    expect(visibleModelTags(null, ["系统", "木质"], "system")).toEqual(["木质"]);
    // 只排除当前作用域的 Badge 文案；另一作用域的裸词是普通标签。
    expect(visibleModelTags(null, ["家庭", "木质"], "system")).toEqual(["家庭", "木质"]);
  });

  it("trim + 去重并保持首次出现顺序，空标签丢弃", () => {
    expect(visibleModelTags(null, [" 木质 ", "木质", "桌面", "", "  ", "桌面"])).toEqual([
      "木质",
      "桌面",
    ]);
  });

  it("未分类/空数组/纯空白标签返回空列表，且不修改输入", () => {
    expect(visibleModelTags(null, [])).toEqual([]);
    expect(visibleModelTags(null, ["  "])).toEqual([]);
    const tags = ["收纳", "木质"];
    visibleModelTags("收纳", tags);
    expect(tags).toEqual(["收纳", "木质"]);
  });
});
