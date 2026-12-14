/**
 * 模型库 URL 状态：页签、作用域/状态筛选、搜索与详情/生成/Run/批次的唯一读写入口。
 *
 * 职责：把查询参数解析为页面状态，并把状态变化写回 `URLSearchParams`；目录维度/筛选/搜索用 `replace`，
 * 打开详情、revision 预览、生成表单、Run 面板与批次用 `push`（由调用方传入 `history.replace` 语义）。
 *
 * 边界：不持有 React 状态、不访问路由；不解释业务语义（作用域过滤谓词由服务端执行）。
 *
 * 依赖方向：只依赖 `@guiwei/shared` 的稳定枚举与 `URLSearchParams`。
 *
 * 关键不变量：
 * - 非法值回落默认并清理参数，不渲染空白页；
 * - `tab` 缺省为目录；`compose`/`run`/`revision`/`batch` 是覆盖层状态，关闭时删除对应参数；
 * - `compose=1` 表示生成表单打开；`item` 是生成上下文物品，不参与目录筛选；
 * - 系统/家庭共用同一组参数，不存在家庭专属参数。
 *
 * 权威文档：`docs/design/pages/models.md` §2；`docs/design/06-admin-console.md` §2.4。
 */
import type { ModelDerivedStatus, ModelLibraryScope } from "@guiwei/shared";

/** 模型库页签。 */
export type ModelLibraryTab = "catalog" | "workbench";

/** 目录维度（空串表示全部可见作用域）；不是文本筛选条件，不参与「筛选空态」判定。 */
export type ModelLibraryScopeFilter = "" | ModelLibraryScope;

/** 工作台状态筛选（空串表示全部；状态由当前指针派生）。 */
export type ModelLibraryStatusFilter = "" | ModelDerivedStatus;

/** 规范化后的模型库 URL 状态。 */
export interface ModelLibraryUrlState {
  readonly tab: ModelLibraryTab;
  readonly scope: ModelLibraryScopeFilter;
  readonly status: ModelLibraryStatusFilter;
  readonly q: string;
  readonly category: string;
  readonly tag: string;
  /** 详情覆盖层目标模型。 */
  readonly modelId: string | null;
  /** 生成表单是否打开。 */
  readonly compose: boolean;
  /** 生成上下文物品 id（来自 `/import?item=` 深链）。 */
  readonly item: string | null;
  /** revision 预览目标内容摘要（精确 revision）。 */
  readonly revisionDigest: string | null;
  /** Run 面板目标。 */
  readonly runId: string | null;
  /** 批次详情目标。 */
  readonly batchId: string | null;
}

/** 默认状态：目录页签、全部作用域、无筛选与覆盖层。 */
export const DEFAULT_MODEL_LIBRARY_URL_STATE: ModelLibraryUrlState = {
  tab: "catalog",
  scope: "",
  status: "",
  q: "",
  category: "",
  tag: "",
  modelId: null,
  compose: false,
  item: null,
  revisionDigest: null,
  runId: null,
  batchId: null,
};

/** 解析页签；未知值回落目录。 */
export function parseModelLibraryTab(raw: string | null): ModelLibraryTab {
  return raw === "workbench" ? "workbench" : "catalog";
}

/** 解析作用域筛选；未知值回落全部。 */
export function parseModelLibraryScope(raw: string | null): ModelLibraryScopeFilter {
  return raw === "system" || raw === "family" ? raw : "";
}

/** 解析工作台状态筛选；未知值回落全部。 */
export function parseModelLibraryStatus(raw: string | null): ModelLibraryStatusFilter {
  return raw === "draft" || raw === "published" ? raw : "";
}

/** 读取非空字符串参数（去首尾空白）；空串视为缺失。 */
function readText(params: URLSearchParams, key: string, maxLength: number): string {
  const raw = params.get(key)?.trim() ?? "";
  return raw.length > maxLength ? raw.slice(0, maxLength) : raw;
}

/**
 * 从 URL 查询参数解析模型库状态。
 *
 * @param params 当前查询参数。
 * @returns 规范化状态；非法值已回落默认。
 */
export function parseModelLibraryUrlState(params: URLSearchParams): ModelLibraryUrlState {
  return {
    tab: parseModelLibraryTab(params.get("tab")),
    scope: parseModelLibraryScope(params.get("scope")),
    status: parseModelLibraryStatus(params.get("status")),
    q: readText(params, "q", 80),
    category: readText(params, "category", 64),
    tag: readText(params, "tag", 32),
    modelId: params.get("model")?.trim() || null,
    compose: params.get("compose") === "1",
    item: params.get("item")?.trim() || null,
    revisionDigest: params.get("revision")?.trim() || null,
    runId: params.get("run")?.trim() || null,
    batchId: params.get("batch")?.trim() || null,
  };
}

/** 一次状态补丁；`undefined` 字段不修改。 */
export type ModelLibraryUrlPatch = Partial<{
  tab: ModelLibraryTab;
  scope: ModelLibraryScopeFilter;
  status: ModelLibraryStatusFilter;
  q: string;
  category: string;
  tag: string;
  modelId: string | null;
  compose: boolean;
  item: string | null;
  revisionDigest: string | null;
  runId: string | null;
  batchId: string | null;
}>;

/** 状态字段 → 查询参数名（关闭覆盖层时删除参数）。 */
const FIELD_TO_PARAM = {
  tab: "tab",
  scope: "scope",
  status: "status",
  q: "q",
  category: "category",
  tag: "tag",
  modelId: "model",
  compose: "compose",
  item: "item",
  revisionDigest: "revision",
  runId: "run",
  batchId: "batch",
} as const;

/** 为空的筛选值不写入 URL（保持地址可读与可分享）。 */
const OMITTED_WHEN_EMPTY = new Set(["scope", "status", "q", "category", "tag"]);

/**
 * 应用一次状态补丁，返回新的查询参数。
 *
 * @param current 当前查询参数（不被修改）。
 * @param patch 状态补丁。
 * @returns 新查询参数；空筛选/关闭的覆盖层参数会被删除。
 */
export function writeModelLibraryUrlState(
  current: URLSearchParams,
  patch: ModelLibraryUrlPatch,
): URLSearchParams {
  const next = new URLSearchParams(current);
  for (const [field, value] of Object.entries(patch) as [
    keyof ModelLibraryUrlPatch,
    string | boolean | null | undefined,
  ][]) {
    const param = FIELD_TO_PARAM[field];
    if (value === undefined) continue;
    // `compose` 是布尔覆盖层：true 写 `1`，false 删除；不写入 `0`。
    if (field === "compose") {
      if (value === true) next.set(param, "1");
      else next.delete(param);
      continue;
    }
    if (value === null || value === "") {
      if (OMITTED_WHEN_EMPTY.has(field) || value === null) {
        next.delete(param);
      }
      continue;
    }
    next.set(param, String(value));
  }
  // 关闭详情时同步清掉依赖它的覆盖层参数，避免「幽灵预览」。
  if (patch.modelId === null) {
    next.delete("revision");
    next.delete("run");
    next.delete("batch");
  }
  return next;
}

/**
 * 是否存在文本/状态筛选（用于「清除筛选」次级动作）。
 *
 * `scope` 是目录维度而不是筛选条件：系统/家庭目录为空时应显示目录空态，
 * 不能因为作用域已选中就误判为「筛选无结果」。
 */
export function hasModelLibraryFilters(state: ModelLibraryUrlState): boolean {
  return Boolean(state.q || state.category || state.tag || state.status);
}

/**
 * 目录是否被文本筛选（搜索/分类/标签）命中为空。
 *
 * 目录空态判定只看这三项；作用域切换属于目录维度切换，不产生筛选空态。
 */
export function hasModelLibraryQueryFilters(state: ModelLibraryUrlState): boolean {
  return Boolean(state.q || state.category || state.tag);
}

/** 清除筛选：保留当前页签、目录维度（`scope`）与覆盖层。 */
export function clearModelLibraryFilters(
  _state: ModelLibraryUrlState,
): ModelLibraryUrlPatch {
  return {
    status: "",
    q: "",
    category: "",
    tag: "",
  };
}
