/**
 * 模型库纯视图模型：角色能力、状态徽标、行主操作、门禁缺口与错误文案。
 *
 * 职责：把服务端 DTO 与稳定错误码映射为界面可直接消费的标签/色调/动作建议；
 * 页面与组件只组合这些派生结果，不在 JSX 里重复判定。
 *
 * 边界：不发起请求、不读写缓存、不复制服务端权限与发布门禁；
 * 「能否管理」以服务端 `manageable` / 工作台可见性为准，本模块只做页面级渲染开关
 * （viewer 不渲染管理入口），不替代 403。
 *
 * 依赖方向：只依赖 `@guiwei/shared` 的 DTO 类型与 `AppError` 类型；不依赖 React/路由。
 *
 * 关键不变量：
 * - 系统与家庭共用同一组标签与动作，作用域只影响徽标与「提升」是否出现；
 * - 行主操作唯一：按状态派生一个主动作，危险动作（删除）与治理动作（提升）只进菜单；
 * - 错误文案按 `code` 映射，不解析 `detail`；未知码保留可读兜底。
 *
 * 权威文档：`docs/design/pages/models.md` §4–§9。
 */
import type {
  ApiRole,
  ModelBatchStatus,
  ModelDerivedStatus,
  ModelLibraryDetail,
  ModelLibraryScope,
  ModelReviewStatus,
  ModelRunStatus,
  ModelRunView,
  ModelTargetStatus,
  ModelTargetView,
  WorkbenchModelView,
} from "@guiwei/shared";

import { isAppError, type AppError } from "../../data/http/app-error";

/** 模型库页面能力（由身份域角色派生；服务端仍是权威）。 */
export interface ModelLibraryCapabilities {
  /** 是否管理员（owner/admin）：可管理全局系统库与系统模型。 */
  readonly admin: boolean;
  /** 家庭内是否有写权限：可管理工作台与家庭模型（viewer 为 false）。 */
  readonly canWrite: boolean;
  /** 是否渲染工作台与管理入口（viewer 页面级不渲染）。 */
  readonly showWorkbench: boolean;
}

/**
 * 由会话角色派生页面能力。
 *
 * @param role 身份域角色；未认证/无家庭为 null。
 * @returns 页面级能力；null 角色返回全部 false（由会话门负责跳转）。
 */
export function modelLibraryCapabilities(role: ApiRole | null): ModelLibraryCapabilities {
  const admin = role === "owner" || role === "admin";
  const canWrite = admin || role === "editor";
  return { admin, canWrite, showWorkbench: canWrite };
}

/** 作用域中文名（徽标文本）。 */
export const SCOPE_LABELS: Readonly<Record<ModelLibraryScope, string>> = {
  system: "系统",
  family: "家庭",
};

/** 作用域徽标色调。 */
export function scopeTone(scope: ModelLibraryScope): "accent" | "neutral" {
  return scope === "system" ? "accent" : "neutral";
}

/** 作用域在标签数组里的常见重复形态（与作用域 Badge 表达同一语义）。 */
const SCOPE_LIKE_TAGS: readonly string[] = ["系统模型", "家庭模型"];

/**
 * 计算目录/详情可见的标签：trim + 去重，并排除与分类、作用域重复的标签。
 *
 * 分类是单一元数据、作用域由 Badge 表达；若 `tags[]` 里同时出现相同词（预览种子、
 * 手工录入），同一屏会出现两个相同胶囊。这里只做显示投影，不修改数据。
 *
 * @param category 模型分类；null 表示未分类。
 * @param tags 服务端返回的标签数组（保持原顺序）。
 * @param scope 模型作用域；提供时同时排除该作用域 Badge 文案（系统/家庭）的重复标签。
 * @returns 按原顺序返回的可见标签；输入不被修改。
 */
export function visibleModelTags(
  category: string | null,
  tags: readonly string[],
  scope?: ModelLibraryScope,
): readonly string[] {
  /** 比较键：trim + 小写，中文不受影响，英文标签按大小写不敏感去重。 */
  const normalize = (value: string): string => value.trim().toLocaleLowerCase();
  const excluded = new Set<string>(SCOPE_LIKE_TAGS.map(normalize));
  if (category !== null) {
    const categoryKey = normalize(category);
    if (categoryKey.length > 0) excluded.add(categoryKey);
  }
  if (scope !== undefined) excluded.add(normalize(SCOPE_LABELS[scope]));

  const seen = new Set<string>();
  const visible: string[] = [];
  for (const raw of tags) {
    const tag = raw.trim();
    if (tag.length === 0) continue;
    const key = normalize(tag);
    if (excluded.has(key) || seen.has(key)) continue;
    seen.add(key);
    visible.push(tag);
  }
  return visible;
}

/** 模型状态（由当前指针派生）中文名。 */
export const MODEL_STATE_LABELS: Readonly<Record<ModelDerivedStatus, string>> = {
  draft: "尚未发布",
  published: "已发布",
};

/** 模型状态徽标色调。 */
export function modelStateTone(status: ModelDerivedStatus): "success" | "warning" {
  return status === "published" ? "success" : "warning";
}

/** revision 审核状态中文名。 */
export const REVIEW_STATUS_LABELS: Readonly<Record<ModelReviewStatus, string>> = {
  pending: "待审核",
  approved: "已通过",
  rejected: "已拒绝",
};

/** revision 审核状态徽标色调。 */
export function reviewStatusTone(status: ModelReviewStatus): "warning" | "success" | "danger" {
  if (status === "approved") return "success";
  if (status === "rejected") return "danger";
  return "warning";
}

/** target 状态中文名。 */
export const TARGET_STATUS_LABELS: Readonly<Record<ModelTargetStatus, string>> = {
  queued: "排队中",
  running: "生成中",
  review_pending: "待审核",
  done: "完成",
  failed: "失败",
  cancelled: "已取消",
};

/** target 状态徽标色调。 */
export function targetStatusTone(
  status: ModelTargetStatus,
): "neutral" | "accent" | "warning" | "success" | "danger" | "muted" {
  if (status === "done") return "success";
  if (status === "failed") return "danger";
  if (status === "review_pending") return "warning";
  if (status === "running" || status === "queued") return "accent";
  return "muted";
}

/** 是否为未终结 target（可继续推进或取消）。 */
export function isActiveTarget(status: ModelTargetStatus): boolean {
  return status === "queued" || status === "running" || status === "review_pending";
}

/** run 状态中文名。 */
export const RUN_STATUS_LABELS: Readonly<Record<ModelRunStatus, string>> = {
  queued: "排队中",
  running: "生成中",
  succeeded: "成功（候选待审核）",
  failed: "失败",
  cancelled: "已取消",
};

/** 内容链阶段的稳定顺序（与共享契约的阶段字符串一致）。 */
export const RUN_STAGE_ORDER = [
  "authoring",
  "validating",
  "compiling",
  "rendering",
  "reviewing",
  "drafting",
] as const;

/** 内容链阶段中文名。 */
export const RUN_STAGE_LABELS: Readonly<Record<(typeof RUN_STAGE_ORDER)[number], string>> = {
  authoring: "创作内容",
  validating: "校验",
  compiling: "编译",
  rendering: "渲染预览",
  reviewing: "检查评价",
  drafting: "整理候选",
};

/**
 * 读取阶段中文名。
 *
 * 已知阶段返回中文标签；未知阶段原样返回，避免把内容链新增阶段显示成空白；
 * `null`/`undefined`/空串返回 null（调用方不渲染阶段）。
 *
 * @param stage 内容链端口阶段字符串。
 * @returns 中文标签、原字符串或 null。
 */
export function runStageLabel(stage?: string | null): string | null {
  if (stage === undefined || stage === null || stage === "") return null;
  return RUN_STAGE_LABELS[stage as keyof typeof RUN_STAGE_LABELS] ?? stage;
}

/** run 状态徽标色调。 */
export function runStatusTone(
  status: ModelRunStatus,
): "neutral" | "accent" | "warning" | "success" | "danger" | "muted" {
  if (status === "succeeded") return "success";
  if (status === "failed") return "danger";
  if (status === "queued" || status === "running") return "accent";
  return "muted";
}

/** run 是否仍可取消（终态不可取消）。 */
export function isRunCancelable(run: Pick<ModelRunView, "status"> | null): boolean {
  return run !== null && (run.status === "queued" || run.status === "running");
}

/** batch 状态中文名。 */
export const BATCH_STATUS_LABELS: Readonly<Record<ModelBatchStatus, string>> = {
  open: "未开始",
  running: "进行中",
  done: "完成",
  failed: "失败",
  cancelled: "已取消",
};

/** batch 状态徽标色调。 */
export function batchStatusTone(
  status: ModelBatchStatus,
): "neutral" | "accent" | "warning" | "success" | "danger" | "muted" {
  if (status === "done") return "success";
  if (status === "failed") return "danger";
  if (status === "running") return "accent";
  if (status === "open") return "warning";
  return "muted";
}

/** 行主操作种类；每行只有一个主操作。 */
export type WorkbenchPrimaryAction =
  | { readonly kind: "generate"; readonly label: string }
  | { readonly kind: "view-run"; readonly label: string }
  | { readonly kind: "review"; readonly label: string }
  | { readonly kind: "publish"; readonly label: string }
  | { readonly kind: "view-published"; readonly label: string };

/**
 * 派生工作台行唯一主操作。
 *
 * 判定顺序与设计一致：活跃 target/run → 查看运行；待审核候选 → 审核/预览确认；
 * approved 未发布 → 发布；草稿 → 生成新版本；否则查看当前版本。
 *
 * @param row 工作台模型行。
 * @param pendingCandidateDigest 待审核候选 revision（若有）；家庭模型此处为「预览并确认」。
 * @param approvedCandidateDigest 已通过审核但未发布的 revision（若有）。
 * @param scope 模型作用域（家庭模型的审核动作是「预览并确认」）。
 * @returns 主操作描述。
 */
export function workbenchPrimaryAction(
  row: WorkbenchModelView,
  pendingCandidateDigest: string | null,
  approvedCandidateDigest: string | null,
  scope: ModelLibraryScope,
): WorkbenchPrimaryAction {
  if (row.activeRun !== null) {
    return { kind: "view-run", label: row.activeRun.cancelRequested ? "查看运行（取消中）" : "查看运行" };
  }
  if (row.latestTarget !== null && isActiveTarget(row.latestTarget.status)) {
    return { kind: "view-run", label: "查看运行" };
  }
  if (pendingCandidateDigest !== null) {
    return {
      kind: "review",
      label: scope === "family" ? "预览并确认" : "预览并审核",
    };
  }
  if (approvedCandidateDigest !== null) {
    return { kind: "publish", label: "发布当前版本" };
  }
  if (row.status === "draft") {
    return { kind: "generate", label: "生成新版本" };
  }
  return { kind: "view-published", label: "查看当前版本" };
}

/** 门禁缺口条目（发布/提升被拒时的可读原因）。 */
export interface ModelGateIssue {
  readonly code: string;
  readonly message: string;
}

/** 已知门禁/校验错误码 → 可执行文案。 */
const ERROR_COPY: Readonly<Record<string, string>> = {
  MODEL_SCOPE_INVALID: "作用域与操作不匹配；系统模型走审核+发布，家庭模型走预览确认。",
  MODEL_TARGET_CONFLICT: "该模型已有未终结 target 或 run；请先处理当前运行，或等待其结束。",
  MODEL_RUN_NOT_CANCELABLE: "Run 已结束，不能取消；请刷新当前状态。",
  MODEL_REVIEW_CONFLICT: "审核状态已变化；请重新加载审核材料后再决定。",
  MODEL_REVISION_NOT_PUBLISHABLE:
    "发布门禁未满足：revision 需属于本模型、已通过审核、RuntimeProfile 为当前值且资产完整。",
  MODEL_NOT_PROMOTABLE: "提升前置不满足：模型已是系统作用域，或缺少满足条件的已发布 revision。",
  MODEL_IN_USE: "模型仍被物品绑定或工作台引用；请先解绑、取消生成或等待运行结束。",
  MODEL_ASSET_INVALID: "内容资产摘要或大小校验失败；无法读取该 revision。",
  MODEL_PROFILE_PREFLIGHT_GAP: "RuntimeProfile 仍有缺口，补齐前不能切换。",
  MODEL_PROFILE_PLAN_STALE: "Profile 计划已过期；请重新预演后再切换。",
  MODEL_RELEASE_INVALID: "发行物格式、摘要或资产校验失败；未执行任何写入。",
  MODEL_RELEASE_CONFLICT: "导入冲突：目标仍有引用或被删除的模型；整包未应用。",
  MODEL_RELEASE_PLAN_STALE: "导入计划已过期；请重新预演后再应用。",
  MODEL_RELEASE_LOCKED: "另一导入或 Profile 切换正在进行；请稍后重试。",
  MODEL_VALIDATION_FAILED: "候选内容校验失败；请重新生成或调整要求。",
  MODEL_GENERATION_FAILED: "生成执行失败；可调整要求后重新生成（重试会新建 target 与 run）。",
  MODEL_BUDGET_EXCEEDED: "生成预算已用尽；请稍后再试。",
  MODEL_REFERENCE_UNSUPPORTED: "参考输入格式不支持；请替换参考照片或文字要求。",
  PRECONDITION_REQUIRED: "缺少实体版本前置条件；请重新加载后再保存。",
  CONFLICT: "内容已在其他位置更新；请重新加载后再操作。",
  INVALID_CURSOR: "分页游标无效；已从第一页重新加载。",
  VALIDATION_FAILED: "请求参数不合法；请检查填写内容。",
  FORBIDDEN: "当前角色没有该操作权限。",
  NOT_FOUND: "内容不存在或已被删除；跨家庭内容不区分「存在但无权」。",
  NOT_READY: "依赖服务尚未就绪；可以稍后重试。",
  PAYLOAD_TOO_LARGE: "内容超出大小限制。",
  UNSUPPORTED_FORMAT: "内容格式不支持。",
};

/**
 * 把 `AppError` 映射为模型库可读文案。
 *
 * @param error 任意错误；非 `AppError` 使用兜底短句。
 * @param fallback 兜底文案。
 * @returns 可直接展示的一句话；不回显服务端 `detail`。
 */
export function describeModelLibraryError(error: unknown, fallback = "操作没有完成，可以重试或稍后再来。"): string {
  if (!isAppError(error)) return fallback;
  return ERROR_COPY[error.code] ?? fallback;
}

/** 错误是否属于冲突类（就地提示重新加载，不自动重试）。 */
export function isConflictError(error: unknown): boolean {
  if (!isAppError(error)) return false;
  return (
    error.code === "CONFLICT" ||
    error.status === 409 ||
    error.code === "MODEL_PROFILE_PLAN_STALE" ||
    error.code === "MODEL_RELEASE_PLAN_STALE"
  );
}

/** 错误是否表示删除引用守卫命中（展示引用清单）。 */
export function isModelInUseError(error: unknown): error is AppError {
  return isAppError(error) && error.code === "MODEL_IN_USE";
}

/** 从 `MODEL_IN_USE` 错误中读取引用清单（结构由服务端 Problem 扩展字段给出）。 */
export function referencesFromError(error: unknown): {
  bindings: number;
  activeTargets: number;
  activeRuns: number;
} | null {
  if (!isAppError(error) || error.current === undefined || error.current === null) return null;
  const current = error.current as {
    bindings?: unknown;
    activeTargets?: unknown;
    activeRuns?: unknown;
  };
  if (typeof current.bindings !== "number" && typeof current.activeTargets !== "number") {
    return null;
  }
  return {
    bindings: typeof current.bindings === "number" ? current.bindings : 0,
    activeTargets: typeof current.activeTargets === "number" ? current.activeTargets : 0,
    activeRuns: typeof current.activeRuns === "number" ? current.activeRuns : 0,
  };
}

/** 摘要短标签：`sha256:` 前缀 + 前 8 位十六进制（仅管理面使用，不当作可读身份传播）。 */
export function shortDigest(digest: string): string {
  return digest.replace(/^sha256:/u, "").slice(0, 8);
}

/** 时间展示（本地时区，精确到分钟）；非法值返回空串。 */
export function formatModelTime(raw: string | null | undefined): string {
  if (!raw) return "";
  const date = new Date(raw);
  if (Number.isNaN(date.getTime())) return "";
  return new Intl.DateTimeFormat(undefined, {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).format(date);
}

/** 测量摘要：三轴尺寸（cm）；未知键返回空数组。 */
export function measurementFacts(measurements: Readonly<Record<string, unknown>>): readonly string[] {
  const axes = ["widthCm", "heightCm", "depthCm"] as const;
  const labels = ["宽", "高", "深"] as const;
  const facts: string[] = [];
  for (const [index, key] of axes.entries()) {
    const value = measurements[key];
    if (typeof value === "number" && Number.isFinite(value)) {
      facts.push(`${labels[index]} ${Number(value.toFixed(1))} cm`);
    }
  }
  return facts;
}

/** 轮询间隔：run/target 活跃时 1.5s，终态停止。 */
export const MODEL_RUN_POLL_MS = 1_500;

/** 详情当前 revision 的候选状态视图。 */
export interface PendingCandidateView {
  readonly contentDigest: string;
  readonly reviewStatus: ModelReviewStatus;
  readonly published: boolean;
}

/**
 * 从 revision 列表中挑出待处理候选（优先 pending，其次 approved 未发布）。
 *
 * @param revisions 工作台 revision 列表（按服务端顺序）。
 * @returns 待审核与可发布候选摘要；无候选为 null。
 */
export function pendingCandidatesOf(
  revisions: readonly { contentDigest: string; reviewStatus: ModelReviewStatus; published: boolean }[],
): { pending: PendingCandidateView | null; approved: PendingCandidateView | null } {
  const pending = revisions.find((revision) => revision.reviewStatus === "pending") ?? null;
  const approved =
    revisions.find((revision) => revision.reviewStatus === "approved" && !revision.published) ?? null;
  return { pending, approved };
}

/** 详情页唯一主操作；与工作台行同一套状态派生，详情只保留一个 primary。 */
export type ModelDetailPrimaryAction =
  | { readonly kind: "generate"; readonly label: string }
  | { readonly kind: "review"; readonly label: string; readonly contentDigest: string }
  | { readonly kind: "publish"; readonly label: string; readonly contentDigest: string }
  | { readonly kind: "view"; readonly label: string; readonly contentDigest: string };

/**
 * 派生模型详情的唯一主操作。
 *
 * 判定顺序：待审核候选（家庭：确认并发布 / 系统：预览并审核）→ 已通过未发布候选（发布）→
 * 无当前版本（生成新版本）→ 查看当前版本。只读角色（`manageable=false`）没有管理动作，
 * 只保留「查看当前版本」；连当前版本都没有时返回 null，由详情渲染只读说明。
 *
 * @param detail 模型详情。
 * @param pending 待审核候选；无则为 null。
 * @param approved 已通过但未发布的候选；无则为 null。
 * @param manageable 当前用户是否可管理该模型（服务端 `manageable` 与页面写权限的合取）。
 * @returns 主操作描述；只读且无当前版本时返回 null。
 */
export function detailPrimaryAction(
  detail: ModelLibraryDetail,
  pending: PendingCandidateView | null,
  approved: PendingCandidateView | null,
  manageable: boolean,
): ModelDetailPrimaryAction | null {
  if (manageable && pending !== null) {
    return {
      kind: "review",
      label: detail.scope === "family" ? "确认并发布" : "预览并审核",
      contentDigest: pending.contentDigest,
    };
  }
  if (manageable && approved !== null) {
    return { kind: "publish", label: "发布当前版本", contentDigest: approved.contentDigest };
  }
  if (detail.currentRevision === null) {
    return manageable ? { kind: "generate", label: "生成新版本" } : null;
  }
  return {
    kind: "view",
    label: "查看当前版本",
    contentDigest: detail.currentRevision.contentDigest,
  };
}

/** 详情页模型状态（含不可用原因）。 */
export interface ModelDetailStateView {
  readonly status: ModelDerivedStatus;
  /** 当前 revision 不可用原因；可用时 null。 */
  readonly unavailableReason: string | null;
}

/**
 * 派生详情页模型状态。
 *
 * @param detail 模型详情。
 * @param activeProfile 当前 RuntimeProfile；未知时传 null（不判定过期）。
 * @returns 草稿/已发布与不可用原因。
 */
export function modelDetailState(
  detail: ModelLibraryDetail,
  activeProfile: string | null,
): ModelDetailStateView {
  if (detail.currentRevision === null) {
    return { status: "draft", unavailableReason: null };
  }
  if (activeProfile !== null && detail.currentRevision.runtimeProfile !== activeProfile) {
    return {
      status: "published",
      unavailableReason: `当前版本属于 RuntimeProfile ${detail.currentRevision.runtimeProfile}，与当前运行环境不一致。`,
    };
  }
  if (detail.currentRevision.previews.length === 0) {
    return { status: "published", unavailableReason: "当前版本缺少预览资产。" };
  }
  return { status: "published", unavailableReason: null };
}

/**
 * 生产规格的可读摘要（spec 由内容链解释；这里只读取 `ModelTargetSpec` 的稳定字段）。
 *
 * @param spec target 的 spec 原始对象。
 * @returns 人类可读事实；未知字段忽略。
 */
export function targetSpecFacts(spec: Readonly<Record<string, unknown>>): readonly string[] {
  const facts: string[] = [];
  const instruction = spec["instruction"];
  if (typeof instruction === "string" && instruction.trim().length > 0) {
    facts.push(instruction.trim());
  }
  const description = spec["description"];
  if (typeof description === "string" && description.trim().length > 0) {
    facts.push(description.trim());
  }
  const references = spec["referenceFileIds"];
  if (Array.isArray(references) && references.length > 0) {
    facts.push(`参考照片 ${references.length} 张`);
  }
  return facts;
}

/** target 是否可启动 run。 */
export function canStartTargetRun(target: ModelTargetView | undefined): boolean {
  return target !== undefined && target.status === "queued";
}

/** 生成 target 的输入（表单值 → `ModelTargetSpec` 稳定子集）。 */
export interface ModelTargetInput {
  /** 生产模式：`create` 从空 Source 生成；`instruction` 在已有模型上按自然语言要求生成。 */
  readonly mode: "create" | "instruction";
  /** 参考照片文件 id（≤4；生成表单上传得到）。 */
  readonly referenceFileIds?: readonly string[];
  /** 自然语言生成/修订要求（1–2000 字符）。 */
  readonly instruction: string;
  /** 编译主色（可选；缺省由服务端取标准色）。 */
  readonly color?: string;
}

/**
 * 把表单输入转换为服务端 `ModelTargetSpec`（strict schema，只输出已知字段）。
 *
 * @param input 表单输入。
 * @returns 可直接提交 `POST /models/:id/targets` 的 spec 对象。
 */
export function targetSpecOf(input: ModelTargetInput): Record<string, unknown> {
  const instruction = input.instruction.trim();
  const spec: Record<string, unknown> = { mode: input.mode };
  if (instruction.length > 0) spec["instruction"] = instruction;
  if (input.referenceFileIds !== undefined && input.referenceFileIds.length > 0) {
    spec["referenceFileIds"] = input.referenceFileIds.slice(0, 4);
  }
  if (input.color !== undefined) spec["color"] = input.color;
  return spec;
}
