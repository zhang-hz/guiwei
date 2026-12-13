/**
 * 客户端物品中心的纯视图模型：URL 状态、查询参数与展示分段。
 *
 * 职责：
 * - 把 `/items` 的查询串解析为可分享、可刷新还原的筛选状态（分段 / 关键词 / 房间 / 分类 / 标签 /
 *   状态 / 排序 / 每页 / 游标）；
 * - 把状态映射为共享 `ItemsQuery`（服务端筛选口径与管理台一致，不在客户端二次过滤）；
 * - 提供分段定义与空态/计数文案，页面只消费结果。
 *
 * 边界：不判断权限、不读网络与时钟；`cursor` 含服务端不透明游标，客户端只负责保存与回传；
 * 非法参数回落默认并由页面清理 URL（与找物页一致，避免深链渲染空白）。
 */
import type { ItemStatus, ItemsQuery } from "@guiwei/shared";

/** 物品中心分段：全部 / 收藏 / 低库存 / 临期 / 借出中 / 待归位。 */
export type ItemCenterSegment = "all" | "favorite" | "low" | "expiring" | "borrowed" | "inbox";

/** 分段常量（顺序即界面顺序）。 */
export const ITEM_CENTER_SEGMENTS: readonly { value: ItemCenterSegment; label: string; hint: string }[] = [
  { value: "all", label: "全部", hint: "家里所有物品" },
  { value: "favorite", label: "收藏", hint: "我收藏的物品" },
  { value: "low", label: "低库存", hint: "需要补货的物品" },
  { value: "expiring", label: "临期", hint: "即将或已经到期" },
  { value: "borrowed", label: "借出中", hint: "当前借给别人的物品" },
  { value: "inbox", label: "待归位", hint: "还没放回位置的物品" },
];

/**
 * 首屏快捷分段（顺序即界面顺序）：只保留用户最常用的 3 个，其余状态筛选去「筛选」Sheet。
 * 这是同一筛选状态的快捷视图，不是第二套筛选 UI。
 */
export const ITEM_CENTER_QUICK_SEGMENTS: readonly { value: ItemCenterSegment; label: string }[] = [
  { value: "all", label: "全部" },
  { value: "inbox", label: "待归位" },
  { value: "favorite", label: "收藏" },
];

/** 分段集合（用于解析校验）。 */
const SEGMENT_VALUES: readonly string[] = ITEM_CENTER_SEGMENTS.map((segment) => segment.value);

/** 物品中心排序白名单（与 `ItemsQuery.sort` 一致）。 */
export type ItemCenterSort = "updatedAt" | "createdAt" | "name" | "lastUsedAt";

/** 排序选项。 */
export const ITEM_CENTER_SORT_OPTIONS: readonly { value: ItemCenterSort; label: string }[] = [
  { value: "updatedAt", label: "最近更新" },
  { value: "lastUsedAt", label: "最近使用" },
  { value: "createdAt", label: "最近添加" },
  { value: "name", label: "按名称" },
];

/** 每页条数选项（服务端 `limit` 上限由 `cursorQuery` 约束，客户端固定取常用值）。 */
export const ITEM_CENTER_LIMITS: readonly number[] = [20, 40, 80];

/** 默认每页条数（移动端首屏约 8–10 行，20 条足够一屏半）。 */
export const ITEM_CENTER_DEFAULT_LIMIT = 20;

/** 状态筛选选项（借出中由分段表达，这里只列可手动筛选的常用状态）。 */
export const ITEM_CENTER_STATUS_OPTIONS: readonly { value: ItemStatus; label: string }[] = [
  { value: "stored", label: "在库" },
  { value: "lent", label: "借出中" },
  { value: "lost", label: "遗失" },
  { value: "discarded", label: "已丢弃" },
  { value: "donated", label: "已捐出" },
  { value: "wishlist", label: "想买" },
];

/** 物品中心 URL 状态。 */
export interface ItemCenterState {
  /** 分段（收藏/低库存/临期/借出/待归位）。 */
  segment: ItemCenterSegment;
  /** 关键词（已 trim）。 */
  q: string;
  /** 房间 id。 */
  roomId: string | null;
  /** 分类 id（uuid）。 */
  categoryId: string | null;
  /** 标签 id（uuid）。 */
  tagId: string | null;
  /** 状态筛选（与分段可组合；`lent` 也可直接筛）。 */
  status: ItemStatus | null;
  sort: ItemCenterSort;
  limit: number;
  /** 当前游标；null 表示第一页。 */
  cursor: string | null;
  /** 游标返回栈。 */
  prev: readonly string[];
}

/** UUID 形态校验（分类/标签/房间筛选只接受服务端 id，避免把中文当 id 发请求）。 */
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;

/** 是否为 UUID；预览夹具使用非 UUID 稳定 id，这里只排除明显是文本的值。 */
export function isIdLike(value: string | null | undefined): boolean {
  if (!value) return false;
  return UUID_PATTERN.test(value) || /^[a-z0-9][a-z0-9-]{2,63}$/u.test(value);
}

/** 默认状态。 */
export function defaultItemCenterState(): ItemCenterState {
  return {
    segment: "all",
    q: "",
    roomId: null,
    categoryId: null,
    tagId: null,
    status: null,
    sort: "updatedAt",
    limit: ITEM_CENTER_DEFAULT_LIMIT,
    cursor: null,
    prev: [],
  };
}

function normalizeText(raw: string | null, max: number): string {
  if (!raw) return "";
  return raw.trim().slice(0, max);
}

function normalizeId(raw: string | null): string | null {
  const value = raw?.trim();
  return value && isIdLike(value) ? value.slice(0, 128) : null;
}

function normalizeStatus(raw: string | null): ItemStatus | null {
  if (!raw) return null;
  return ITEM_CENTER_STATUS_OPTIONS.some((option) => option.value === raw) ? (raw as ItemStatus) : null;
}

function normalizeSort(raw: string | null): ItemCenterSort {
  return ITEM_CENTER_SORT_OPTIONS.some((option) => option.value === raw)
    ? (raw as ItemCenterSort)
    : "updatedAt";
}

function normalizeLimit(raw: string | null): number {
  const parsed = raw === null ? Number.NaN : Number(raw);
  return ITEM_CENTER_LIMITS.includes(parsed) ? parsed : ITEM_CENTER_DEFAULT_LIMIT;
}

/** 游标栈上限：防止 URL 无限增长。 */
const MAX_CURSOR_STACK = 40;

/**
 * 解析 URL 查询参数为物品中心状态。
 *
 * 兼容旧入口：`favorite=1` / `low=1` / `expiring=1` / `borrowed=1` / `inbox=1` 映射为对应分段
 * （分段是客户端概念，不进服务端查询，服务端仍按各自布尔参数筛选）。
 */
export function parseItemCenterState(params: URLSearchParams): ItemCenterState {
  const defaults = defaultItemCenterState();
  const rawSegment = params.get("view") ?? params.get("segment") ?? "";
  let segment: ItemCenterSegment = SEGMENT_VALUES.includes(rawSegment)
    ? (rawSegment as ItemCenterSegment)
    : defaults.segment;
  for (const candidate of SEGMENT_VALUES) {
    if (params.get(candidate) === "1" || params.get(candidate) === "true") segment = candidate as ItemCenterSegment;
  }
  const rawPrev = params.get("prev");
  const prev =
    rawPrev === null
      ? []
      : rawPrev
          .split(",")
          .map((entry) => entry.slice(0, 512))
          .slice(-MAX_CURSOR_STACK);
  return {
    segment,
    q: normalizeText(params.get("q"), 200),
    roomId: normalizeId(params.get("room")),
    categoryId: normalizeId(params.get("category")),
    tagId: normalizeId(params.get("tag")),
    status: normalizeStatus(params.get("status") ?? null),
    sort: normalizeSort(params.get("sort") ?? null),
    limit: normalizeLimit(params.get("limit") ?? null),
    cursor: params.get("cursor")?.trim().slice(0, 512) || null,
    prev,
  };
}

/** 状态 → URL 查询参数（只写非默认值，保持地址可读）。 */
export function buildItemCenterSearchParams(state: ItemCenterState): URLSearchParams {
  const params = new URLSearchParams();
  if (state.segment !== "all") params.set("view", state.segment);
  if (state.q) params.set("q", state.q);
  if (state.roomId) params.set("room", state.roomId);
  if (state.categoryId) params.set("category", state.categoryId);
  if (state.tagId) params.set("tag", state.tagId);
  if (state.status) params.set("status", state.status);
  if (state.sort !== "updatedAt") params.set("sort", state.sort);
  if (state.limit !== ITEM_CENTER_DEFAULT_LIMIT) params.set("limit", String(state.limit));
  if (state.cursor) params.set("cursor", state.cursor);
  if (state.prev.length > 0) params.set("prev", state.prev.join(","));
  return params;
}

/** 状态 → 服务端 `ItemsQuery`（游标由查询层补）。 */
export function itemsQueryFromCenterState(state: ItemCenterState): ItemsQuery {
  const query: ItemsQuery = { limit: state.limit, sort: state.sort };
  if (state.q) query.q = state.q;
  if (state.roomId) query.roomId = state.roomId;
  if (state.categoryId) query.categoryId = state.categoryId;
  if (state.tagId) query.tagId = state.tagId;
  if (state.status) query.status = state.status;
  switch (state.segment) {
    case "favorite":
      query.favorite = true;
      break;
    case "low":
      query.low = true;
      break;
    case "expiring":
      query.expiring = true;
      break;
    case "borrowed":
      query.borrowed = true;
      break;
    case "inbox":
      query.inbox = true;
      break;
    default:
      break;
  }
  if (state.cursor) query.cursor = state.cursor;
  return query;
}

/** 是否有除分段外的筛选条件（用于「清除筛选」与空态）。 */
export function hasCenterFilters(state: ItemCenterState): boolean {
  return Boolean(state.q || state.roomId || state.categoryId || state.tagId || state.status);
}

/** 清除筛选（保留分段/排序/每页，重置游标栈）。 */
export function clearCenterFilters(state: ItemCenterState): ItemCenterState {
  return {
    ...state,
    q: "",
    roomId: null,
    categoryId: null,
    tagId: null,
    status: null,
    cursor: null,
    prev: [],
  };
}

/** 任何筛选/排序变化都必须重置游标栈：旧游标在新结果集内无意义。 */
function withReset(state: ItemCenterState, patch: Partial<ItemCenterState>): ItemCenterState {
  return { ...state, ...patch, cursor: null, prev: [] };
}

/** 切换分段。 */
export function setSegment(state: ItemCenterState, segment: ItemCenterSegment): ItemCenterState {
  if (state.segment === segment) return state;
  return withReset(state, { segment });
}

/** 设置关键词。 */
export function setCenterSearch(state: ItemCenterState, q: string): ItemCenterState {
  return withReset(state, { q: q.trim().slice(0, 200) });
}

/** 设置房间/分类/标签筛选。 */
export function setCenterFilters(
  state: ItemCenterState,
  patch: { roomId?: string | null; categoryId?: string | null; tagId?: string | null; status?: ItemStatus | null },
): ItemCenterState {
  return withReset(state, patch);
}

/** 设置排序。 */
export function setCenterSort(state: ItemCenterState, sort: ItemCenterSort): ItemCenterState {
  if (state.sort === sort) return state;
  return withReset(state, { sort });
}

/** 设置每页条数。 */
export function setCenterLimit(state: ItemCenterState, limit: number): ItemCenterState {
  const next = ITEM_CENTER_LIMITS.includes(limit) ? limit : ITEM_CENTER_DEFAULT_LIMIT;
  return withReset(state, { limit: next });
}

/** 下一页：把当前游标压栈。 */
export function centerNextPage(state: ItemCenterState, nextCursor: string | null): ItemCenterState {
  if (!nextCursor) return state;
  return {
    ...state,
    cursor: nextCursor,
    prev: [...state.prev, state.cursor ?? ""].slice(-MAX_CURSOR_STACK),
  };
}

/** 上一页：弹出游标栈。 */
export function centerPrevPage(state: ItemCenterState): ItemCenterState {
  if (state.prev.length === 0) return state;
  const stack = [...state.prev];
  const previous = stack.pop() ?? "";
  return { ...state, cursor: previous === "" ? null : previous, prev: stack };
}

/** 是否可回上一页。 */
export function canCenterGoPrev(state: ItemCenterState): boolean {
  return state.prev.length > 0;
}

/** 分段标题文案（页头副标题）。 */
export function segmentHint(segment: ItemCenterSegment): string {
  return ITEM_CENTER_SEGMENTS.find((entry) => entry.value === segment)?.hint ?? "家里所有物品";
}

/**
 * 页头副标题：只写当前分段与数量（不写加载器术语）。
 *
 * @param segment 当前分段。
 * @param total 服务端命中的总件数。
 * @returns 例：「共 12 件」「待归位 · 共 3 件」。
 */
export function centerSubtitle(segment: ItemCenterSegment, total: number | null): string {
  const label = segment === "all" ? null : ITEM_CENTER_SEGMENTS.find((entry) => entry.value === segment)?.label ?? null;
  if (total === null) return label ?? "全部物品";
  return label === null ? `共 ${total} 件` : `${label} · 共 ${total} 件`;
}

/**
 * 列表末端加载更多文案：加载计数只出现在这里，不在页头重复。
 *
 * @param total 服务端命中总数。
 * @param loaded 当前已加载条数。
 * @returns 例：「加载更多（已加载 20 / 共 43）」。
 */
export function centerLoadMoreText(total: number, loaded: number): string {
  return `加载更多（已加载 ${loaded} / 共 ${total}）`;
}

/**
 * 「筛选」入口的计数：只数房间/分类/状态这三个显式筛选项，
 * 不含快捷分段、排序与搜索词（搜索有独立输入框，不再重复表达）。
 *
 * @param state 物品中心状态。
 * @returns 0 表示未启用任何筛选项（按钮不显示数字）。
 */
export function countCenterFilters(state: ItemCenterState): number {
  let count = 0;
  if (state.roomId !== null) count += 1;
  if (state.categoryId !== null) count += 1;
  if (state.status !== null) count += 1;
  return count;
}

/** 排序说明文案（仅只读展示；排序在筛选 Sheet 内改）。 */
export function centerSortLabel(sort: ItemCenterSort): string {
  return ITEM_CENTER_SORT_OPTIONS.find((option) => option.value === sort)?.label ?? "最近更新";
}

/** 排序方向（仅用于展示图标；服务端白名单不接收方向）。 */
export function centerSortDirection(sort: ItemCenterSort): "asc" | "desc" {
  return sort === "name" ? "asc" : "desc";
}
