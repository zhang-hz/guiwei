/**
 * 物品/低库存视图的纯逻辑：URL 状态、服务端查询参数、位置投影与展示格式化。
 *
 * 边界：
 * - URL 是视图状态的唯一来源（筛选/排序/密度/游标栈/Inspector 选中/回收站视图），
 *   刷新与分享可还原；筛选包含房间/分类/标签/状态/收藏/借出/低库存/临期；
 * - 服务端未提供的排序方向、统计字段不在客户端伪造；排序只提交 `AdminItemsQuery.sort` 白名单字段；
 * - 位置名称由 `GET /locations/tree` 投影，不在客户端拼柜体结构；缺失位置显式标注而不是空白；
 * - 本模块不依赖 React/网络/时钟（时间格式化接受 `now` 参数），便于单元测试。
 */
import type {
  AdminItemsQuery,
  CreateItemRequest,
  ItemStatus,
  ItemSummaryDTO,
  LocationTreeResponse,
} from "@guiwei/shared";

import { formatRecordDateTime } from "../../../lib/datetime";
import { ITEM_STATUS_LABELS } from "../../../features/item/model";

/** 视图作用域：物品页可自由筛选，低库存页固定 `filter=low`。 */
export type ItemsScope = "items" | "low-stock";

/** 服务端快捷筛选（`AdminItemsQuery.filter`）。 */
export type ItemsFilter = "" | "low" | "expiring" | "inbox";

/** 服务端排序白名单（与 `AdminItemsQuery.sort` 一致）。 */
export type ItemsSort = "updatedAt" | "createdAt" | "name";

/** 行密度；与全局 `<html data-admin-density>` 取值一致。 */
export type ItemsDensity = "compact" | "standard" | "comfortable";

/** 物品 URL 状态。 */
export interface ItemsUrlState {
  /** 回收站视图：只看已删除物品（写操作只保留恢复）。 */
  trash: boolean;
  /** 搜索关键词（已 trim）。 */
  q: string;
  /** 服务端快捷筛选；低库存作用域恒为 `low`。 */
  filter: ItemsFilter;
  /** 服务端排序字段。 */
  sort: ItemsSort;
  /** 显式密度；`null` 表示跟随全局偏好。 */
  density: ItemsDensity | null;
  /** 每页条数（25/50/100）。 */
  limit: number;
  /** Inspector 选中物品。 */
  item: string | null;
  /** 房间筛选（映射到 `roomId`）。 */
  room: string | null;
  /** 分类筛选文本（兼容旧深链：服务端按名称或「父 / 子」路径匹配）。 */
  category: string | null;
  /** 分类筛选 id（uuid，精确；分类选择器使用）。 */
  categoryId: string | null;
  /** 标签筛选文本（名称精确匹配）。 */
  tag: string | null;
  /** 标签筛选 id（uuid，精确）。 */
  tagId: string | null;
  /** 状态筛选。 */
  status: ItemStatus | null;
  /** 只看收藏。 */
  favorite: boolean;
  /** 只看借出中。 */
  borrowed: boolean;
  /** 当前游标；`null` 表示从第一页开始。 */
  cursor: string | null;
  /** 游标返回栈；空串表示第一页起点。 */
  prev: readonly string[];
}

/** 作用域配置。 */
export const ITEMS_SCOPE_CONFIG: Readonly<
  Record<ItemsScope, { fixedFilter: ItemsFilter | null }>
> = {
  items: { fixedFilter: null },
  "low-stock": { fixedFilter: "low" },
};

/** 默认每页条数（管理台上限 100，默认 50 与设计契约一致）。 */
export const ITEMS_DEFAULT_LIMIT = 50;

/** 可选每页条数。 */
export const ITEMS_LIMIT_OPTIONS: readonly number[] = [25, 50, 100];

/** 批量操作上限（服务端 1–200 行）。 */
export const MAX_BULK_ITEMS = 200;

/** 默认 URL 状态。 */
export function defaultItemsState(scope: ItemsScope = "items"): ItemsUrlState {
  return {
    q: "",
    filter: ITEMS_SCOPE_CONFIG[scope].fixedFilter ?? "",
    sort: "updatedAt",
    density: null,
    limit: ITEMS_DEFAULT_LIMIT,
    item: null,
    room: null,
    category: null,
    categoryId: null,
    tag: null,
    tagId: null,
    status: null,
    favorite: false,
    borrowed: false,
    trash: false,
    cursor: null,
    prev: [],
  };
}

/** 筛选下拉选项（低库存页不渲染该控件）。 */
export const ITEMS_FILTER_OPTIONS: readonly { value: ItemsFilter; label: string }[] = [
  { value: "", label: "全部物品" },
  { value: "low", label: "低库存" },
  { value: "expiring", label: "临期" },
  { value: "inbox", label: "待归位" },
];

/** 排序选项。 */
export const ITEMS_SORT_OPTIONS: readonly { value: ItemsSort; label: string }[] = [
  { value: "updatedAt", label: "最近更新" },
  { value: "createdAt", label: "最近创建" },
  { value: "name", label: "按名称" },
];

/** 状态筛选选项（借出中也在此列；与分段/快捷筛选可叠加）。 */
export const ITEMS_STATUS_OPTIONS: readonly { value: ItemStatus; label: string }[] = [
  { value: "stored", label: "在库" },
  { value: "lent", label: "借出中" },
  { value: "lost", label: "遗失" },
  { value: "discarded", label: "已丢弃" },
  { value: "donated", label: "已捐出" },
  { value: "wishlist", label: "想买" },
];

/** 密度选项（设置视图与紧凑切换共用文案）。 */
export const ITEMS_DENSITY_OPTIONS: readonly { value: ItemsDensity; label: string }[] = [
  { value: "compact", label: "紧凑" },
  { value: "standard", label: "标准" },
  { value: "comfortable", label: "舒适" },
];

const FILTER_VALUES: readonly string[] = ["low", "expiring", "inbox"];
const SORT_VALUES: readonly string[] = ["updatedAt", "createdAt", "name"];
const DENSITY_VALUES: readonly string[] = ["compact", "standard", "comfortable"];
/** 游标栈上限：防止 URL 无限增长（正常浏览远小于该值）。 */
const MAX_CURSOR_STACK = 40;

/** 是否为合法快捷筛选。 */
export function isItemsFilter(value: string): value is Exclude<ItemsFilter, ""> {
  return FILTER_VALUES.includes(value);
}

/** 是否为合法排序字段。 */
export function isItemsSort(value: string): value is ItemsSort {
  return SORT_VALUES.includes(value);
}

/** 是否为合法密度。 */
export function isItemsDensity(value: string): value is ItemsDensity {
  return DENSITY_VALUES.includes(value);
}

function normalizeLimit(raw: string | null): number {
  const parsed = raw === null ? Number.NaN : Number(raw);
  return ITEMS_LIMIT_OPTIONS.includes(parsed) ? parsed : ITEMS_DEFAULT_LIMIT;
}

function normalizeText(raw: string | null, max: number): string {
  if (!raw) return "";
  return raw.trim().slice(0, max);
}

function normalizeId(raw: string | null): string | null {
  const value = raw?.trim();
  return value ? value.slice(0, 128) : null;
}

/** 分类/标签/房间 id 形态：uuid 或预览夹具的稳定短 id，其余按文本处理。 */
const ID_LIKE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;
const SHORT_ID_LIKE = /^[a-z0-9][a-z0-9-]{2,63}$/u;

/** 是否为可用作筛选 id 的值（排除 UUID 形态的中文/路径文本）。 */
export function isFilterId(value: string | null | undefined): value is string {
  if (!value) return false;
  return ID_LIKE.test(value) || SHORT_ID_LIKE.test(value);
}

function normalizeStatus(raw: string | null): ItemStatus | null {
  if (!raw) return null;
  return ITEMS_STATUS_OPTIONS.some((option) => option.value === raw) ? (raw as ItemStatus) : null;
}

function normalizeCursor(raw: string | null): string | null {
  const value = raw?.trim();
  if (!value) return null;
  return value.slice(0, 512);
}

/** 解析 `prev` 游标栈：空串是「第一页起点」的合法占位。 */
function parsePrevStack(raw: string | null): string[] {
  // 区分「参数缺失」与「空字符串」：第一页进入第二页时 prev=[""]，
  // 序列化后是 `prev=`（存在但为空）；若按 falsy 丢弃会永远无法回到第一页。
  if (raw === null) return [];
  return raw
    .split(",")
    .map((entry) => entry.slice(0, 512))
    .slice(-MAX_CURSOR_STACK);
}

/**
 * 从 URL 查询参数解析物品状态。
 *
 * 非法值回落默认值并忽略（视图会通过 `buildItemsSearchParams` 清理 URL），
 * 避免刷新/深链因参数错误渲染空白页。
 */
export function parseItemsUrlState(
  params: URLSearchParams,
  scope: ItemsScope = "items",
): ItemsUrlState {
  const defaults = defaultItemsState(scope);
  const fixed = ITEMS_SCOPE_CONFIG[scope].fixedFilter;
  const rawFilter = params.get("filter") ?? "";
  const filter = fixed ?? (isItemsFilter(rawFilter) ? rawFilter : defaults.filter);
  const rawSort = params.get("sort") ?? "";
  const rawDensity = params.get("density") ?? "";
  return {
    q: normalizeText(params.get("q"), 200),
    filter,
    sort: isItemsSort(rawSort) ? rawSort : defaults.sort,
    density: isItemsDensity(rawDensity) ? rawDensity : null,
    limit: normalizeLimit(params.get("limit")),
    item: normalizeId(params.get("item")),
    room: normalizeId(params.get("room")),
    category: categoryTextFromParams(params),
    categoryId: normalizeIdOrNull(params.get("categoryId")),
    tag: normalizeText(params.get("tag"), 40) || null,
    tagId: normalizeIdOrNull(params.get("tagId")),
    status: normalizeStatus(params.get("status") ?? null),
    favorite: params.get("favorite") === "1" || params.get("favorite") === "true",
    borrowed: params.get("borrowed") === "1" || params.get("borrowed") === "true",
    trash: params.get("trash") === "1" || params.get("trash") === "true",
    cursor: normalizeCursor(params.get("cursor")),
    prev: parsePrevStack(params.get("prev")),
  };
}

/**
 * 兼容旧深链的 `category` 参数。
 *
 * 旧版把分类名直接塞进 `category`（后端曾按 uuid 解析而报错）；现在后端同时接受 id 与
 * 名称/路径文本。为让同一个 URL 在列表里可回显，uuid 形态归入 `categoryId`，其余保留文本。
 */
function categoryTextFromParams(params: URLSearchParams): string | null {
  const raw = params.get("category");
  if (!raw) return null;
  const value = raw.trim().slice(0, 80);
  return value && !ID_LIKE.test(value) ? value : null;
}

/** id 参数：uuid 或预览短 id；纯中文/路径文本返回 null（不会发错请求）。 */
function normalizeIdOrNull(raw: string | null): string | null {
  const value = raw?.trim();
  if (!value || !isFilterId(value)) return null;
  return value.slice(0, 128);
}

/**
 * 序列化 URL 查询参数：只写非默认值，保持地址栏可读。
 *
 * 低库存作用域的 `filter=low` 也写进 URL，保证深链语义显式可见。
 */
export function buildItemsSearchParams(
  state: ItemsUrlState,
  scope: ItemsScope = "items",
): URLSearchParams {
  const params = new URLSearchParams();
  if (state.q) params.set("q", state.q);
  if (state.filter) params.set("filter", state.filter);
  if (state.sort !== "updatedAt") params.set("sort", state.sort);
  if (state.density) params.set("density", state.density);
  if (state.limit !== ITEMS_DEFAULT_LIMIT) params.set("limit", String(state.limit));
  if (state.item) params.set("item", state.item);
  if (state.room) params.set("room", state.room);
  if (state.categoryId) params.set("categoryId", state.categoryId);
  else if (state.category) params.set("category", state.category);
  if (state.tag) params.set("tag", state.tag);
  if (state.tagId) params.set("tagId", state.tagId);
  if (state.status) params.set("status", state.status);
  if (state.favorite) params.set("favorite", "1");
  if (state.borrowed) params.set("borrowed", "1");
  if (state.trash) params.set("trash", "1");
  if (state.cursor) params.set("cursor", state.cursor);
  if (state.prev.length > 0) params.set("prev", state.prev.join(","));
  // 作用域固定筛选即使来自默认状态也要显式出现在 URL 中（分享后含义不丢失）。
  if (scope === "low-stock" && !params.has("filter")) params.set("filter", "low");
  return params;
}

/** 状态 → 服务端查询参数（不含游标时由查询层补）。 */
export function itemsQueryFromState(state: ItemsUrlState): AdminItemsQuery {
  const query: AdminItemsQuery = {
    limit: state.limit,
    sort: state.sort,
  };
  if (state.q) query.q = state.q;
  if (state.filter) query.filter = state.filter;
  if (state.room) query.roomId = state.room;
  if (state.categoryId) query.categoryId = state.categoryId;
  else if (state.category) query.category = state.category;
  if (state.tagId) query.tagId = state.tagId;
  else if (state.tag) query.tag = state.tag;
  if (state.status) query.status = state.status;
  if (state.favorite) query.favorite = true;
  if (state.borrowed) query.borrowed = true;
  if (state.trash) query.trash = true;
  if (state.cursor) query.cursor = state.cursor;
  return query;
}

/** 是否有任何筛选条件（用于「清除筛选」与空态文案）。 */
export function hasActiveItemsFilters(state: ItemsUrlState, scope: ItemsScope = "items"): boolean {
  const fixed = ITEMS_SCOPE_CONFIG[scope].fixedFilter;
  return (
    Boolean(state.q) ||
    Boolean(state.room) ||
    Boolean(state.category) ||
    Boolean(state.categoryId) ||
    Boolean(state.tag) ||
    Boolean(state.tagId) ||
    Boolean(state.status) ||
    state.favorite ||
    state.borrowed ||
    Boolean(state.filter && !fixed)
  );
}

/** 清除筛选条件：保留排序/密度/每页条数与回收站视图，并清空游标栈。 */
export function clearItemsFilters(state: ItemsUrlState): ItemsUrlState {
  return {
    ...state,
    q: "",
    filter: "",
    room: null,
    category: null,
    categoryId: null,
    tag: null,
    tagId: null,
    status: null,
    favorite: false,
    borrowed: false,
    cursor: null,
    prev: [],
  };
}

/** 通用状态补丁：任何筛选/排序变化都必须重置游标栈，避免游标与筛选组合失配。 */
function withResetScroll(state: ItemsUrlState, patch: Partial<ItemsUrlState>): ItemsUrlState {
  return { ...state, ...patch, cursor: null, prev: [] };
}

/** 设置搜索关键词（提交时才写 URL；调用方负责 trim）。 */
export function setSearch(state: ItemsUrlState, q: string): ItemsUrlState {
  return withResetScroll(state, { q: q.trim().slice(0, 200) });
}

/** 设置快捷筛选。 */
export function setFilter(state: ItemsUrlState, filter: ItemsFilter): ItemsUrlState {
  return withResetScroll(state, { filter });
}

/** 设置排序字段（服务端按字段排序，方向由服务端白名单约定，不做客户端反转）。 */
export function setSort(state: ItemsUrlState, sort: ItemsSort): ItemsUrlState {
  if (state.sort === sort) return state;
  return withResetScroll(state, { sort });
}

/** 设置密度。 */
export function setDensity(state: ItemsUrlState, density: ItemsDensity | null): ItemsUrlState {
  return { ...state, density };
}

/** 设置每页条数（服务端上限 100）。 */
export function setLimit(state: ItemsUrlState, limit: number): ItemsUrlState {
  const next = ITEMS_LIMIT_OPTIONS.includes(limit) ? limit : ITEMS_DEFAULT_LIMIT;
  return withResetScroll(state, { limit: next });
}

/** 设置房间/分类/标签/状态/收藏/借出筛选。 */
export function setItemsFilters(
  state: ItemsUrlState,
  patch: {
    room?: string | null;
    category?: string | null;
    categoryId?: string | null;
    tag?: string | null;
    tagId?: string | null;
    status?: ItemStatus | null;
    favorite?: boolean;
    borrowed?: boolean;
  },
): ItemsUrlState {
  return withResetScroll(state, patch);
}

/** 兼容旧调用名（总览分布点击只设置房间/分类）。 */
export function setLocationFilters(
  state: ItemsUrlState,
  patch: { room?: string | null; category?: string | null },
): ItemsUrlState {
  return setItemsFilters(state, patch);
}

/** 切换回收站视图（清空筛选与游标，避免把在库筛选带进回收站）。 */
export function setTrashView(state: ItemsUrlState, trash: boolean): ItemsUrlState {
  return { ...clearItemsFilters(state), trash, cursor: null, prev: [] };
}

/** 打开/关闭 Inspector 选中项。 */
export function setSelectedItem(state: ItemsUrlState, item: string | null): ItemsUrlState {
  return { ...state, item };
}

/** 下一页：把当前游标压栈；`nextCursor` 为空表示没有下一页。 */
export function nextPage(state: ItemsUrlState, nextCursor: string | null): ItemsUrlState {
  if (!nextCursor) return state;
  return {
    ...state,
    cursor: nextCursor,
    prev: [...state.prev, state.cursor ?? ""].slice(-MAX_CURSOR_STACK),
  };
}

/** 上一页：弹出游标栈；回到第一页时 `cursor` 为 null。 */
export function prevPage(state: ItemsUrlState): ItemsUrlState {
  if (state.prev.length === 0) return state;
  const stack = [...state.prev];
  const previous = stack.pop() ?? "";
  return { ...state, cursor: previous === "" ? null : previous, prev: stack };
}

/** 是否可回上一页。 */
export function canGoPrev(state: ItemsUrlState): boolean {
  return state.prev.length > 0;
}

/**
 * 排序展示方向：仅用于表头 `aria-sort` 与图标。
 *
 * 服务端排序白名单不接收方向参数，因此这里表达的是「服务端默认方向」而不是客户端排序开关：
 * 名称升序，时间字段倒序。
 */
export function sortDirectionOf(sort: ItemsSort): "asc" | "desc" {
  return sort === "name" ? "asc" : "desc";
}

/** 关键词/筛选结果计数文案。 */
export function itemsCountText(total: number, loaded: number): string {
  return `筛选结果 ${total} 件 · 已加载 ${loaded}`;
}

/** 物品列 id（表格列定义与排序白名单共用）。 */
export type ItemsColumnId =
  | "name"
  | "category"
  | "location"
  | "stock"
  | "status"
  | "updatedAt"
  | "actions";

/** 表格列布局元数据：与渲染器分离，便于单测列宽/对齐/排序能力。 */
export interface ItemsColumnMeta {
  id: ItemsColumnId;
  header: string;
  width?: number;
  minWidth?: number;
  align?: "left" | "center" | "right";
  /** 只有服务端排序白名单列可排序。 */
  sortable?: boolean;
  /** 窄档（<1440）隐藏的低优先列。 */
  priority?: "low";
}

/** 物品表格列定义（顺序即渲染顺序；与设计契约 §4.1 对齐）。 */
export const ITEMS_COLUMN_META: readonly ItemsColumnMeta[] = [
  { id: "name", header: "物品", minWidth: 200, sortable: true },
  { id: "category", header: "分类", width: 80, priority: "low" },
  { id: "location", header: "位置", minWidth: 140 },
  { id: "stock", header: "库存 / 数量", width: 104, align: "right" },
  { id: "status", header: "状态", width: 84 },
  { id: "updatedAt", header: "更新时间", width: 88, align: "right", priority: "low", sortable: true },
  // 行内动作列固定在右侧：28px 行内动作（TableRowAction），横向滚动与窄档都始终可达。
  { id: "actions", header: "操作", width: 72, align: "right" },
];

/** 列是否对应服务端可排序字段。 */
export function isSortableItemsColumn(id: string): id is "name" | "updatedAt" {
  return ITEMS_COLUMN_META.some((column) => column.id === id && column.sortable);
}

/** 分类路径叶子节点（表格窄档标签用）。 */
export function categoryLeaf(categoryPath: string | null): string {
  if (!categoryPath) return "未分类";
  const parts = categoryPath.split("/").map((part) => part.trim()).filter(Boolean);
  return parts.length > 0 ? parts[parts.length - 1] ?? categoryPath : categoryPath;
}

/** 状态徽标。 */
export interface StatusBadgeView {
  label: string;
  tone: "ok" | "warn" | "danger" | "muted" | "accent";
}

/** 物品状态徽标：标签文案复用 `features/item/model`，色调只表达语义。 */
export function itemStatusBadge(status: ItemStatus | string): StatusBadgeView {
  const label = ITEM_STATUS_LABELS[status] ?? String(status);
  switch (status) {
    case "stored":
      return { label, tone: "ok" };
    case "lent":
      return { label, tone: "warn" };
    case "lost":
      return { label, tone: "danger" };
    case "wishlist":
      return { label, tone: "accent" };
    default:
      return { label, tone: "muted" };
  }
}

/** 库存展示模型；库存型与按件计数型在表格/Inspector 中共用。 */
export type ItemStockView =
  | {
      kind: "inventory";
      remaining: number;
      total: number;
      unit: string;
      percent: number;
      low: boolean;
      threshold: number;
    }
  | { kind: "quantity"; quantity: number; unit: string };

/** 剩余量百分比（只展示服务端值）。 */
export function stockPercentOf(remaining: number, total: number): number {
  if (!Number.isFinite(remaining) || !Number.isFinite(total) || total <= 0) return 0;
  return Math.max(0, Math.min(100, Math.round((remaining / total) * 100)));
}

/** 物品库存展示。 */
export function itemStockView(item: Pick<ItemSummaryDTO, "inventory" | "quantity" | "unit">): ItemStockView {
  const inventory = item.inventory;
  if (!inventory) return { kind: "quantity", quantity: item.quantity, unit: item.unit };
  return {
    kind: "inventory",
    remaining: inventory.remaining,
    total: inventory.total,
    unit: inventory.unit,
    percent: stockPercentOf(inventory.remaining, inventory.total),
    low: inventory.low,
    threshold: inventory.effectiveThreshold,
  };
}

/** 位置投影：主行「房间 · 柜子」，副行「格位 · 收纳盒」。 */
export interface ItemLocationView {
  primary: string;
  secondary: string;
  /** 位置树里找不到（柜子/格位已删除）。 */
  missing: boolean;
  /** 物品待归位（无格位且无容器）。 */
  inbox: boolean;
  roomName: string | null;
  cabinetName: string | null;
  cellLabel: string | null;
  containerName: string | null;
}

/** 位置树索引：避免每行重复遍历整棵树。 */
export interface LocationIndex {
  cells: ReadonlyMap<
    string,
    { roomName: string; cabinetName: string; cellLabel: string; containers: ReadonlyMap<string, string> }
  >;
}

/** 构建位置索引。 */
export function buildLocationIndex(tree: LocationTreeResponse | undefined): LocationIndex {
  const cells = new Map<string, { roomName: string; cabinetName: string; cellLabel: string; containers: Map<string, string> }>();
  for (const room of tree?.rooms ?? []) {
    for (const cabinet of room.cabinets) {
      for (const cell of cabinet.cells) {
        const containers = new Map<string, string>();
        for (const container of cell.containers) containers.set(container.id, container.name);
        cells.set(cell.key, {
          roomName: room.name,
          cabinetName: cabinet.name,
          cellLabel: cell.label,
          containers,
        });
      }
    }
  }
  return { cells };
}

const PENDING_LOCATION: ItemLocationView = {
  primary: "待归位",
  secondary: "尚未分配柜子与格位",
  missing: false,
  inbox: true,
  roomName: null,
  cabinetName: null,
  cellLabel: null,
  containerName: null,
};

/** 把物品摘要的位置字段投影为可读位置；位置树缺失时显式标注。 */
export function resolveItemLocation(
  item: Pick<ItemSummaryDTO, "cellKey" | "containerId">,
  index: LocationIndex | undefined,
): ItemLocationView {
  if (!item.cellKey && !item.containerId) return PENDING_LOCATION;
  if (!index) {
    return {
      primary: "位置解析中…",
      secondary: "正在读取位置树",
      missing: false,
      inbox: false,
      roomName: null,
      cabinetName: null,
      cellLabel: null,
      containerName: null,
    };
  }
  const cell = item.cellKey ? index.cells.get(item.cellKey) : findCellOfContainer(index, item.containerId);
  if (!cell) {
    return {
      primary: "位置已删除",
      secondary: "柜子或格位已被移除",
      missing: true,
      inbox: false,
      roomName: null,
      cabinetName: null,
      cellLabel: null,
      containerName: null,
    };
  }
  const containerName = item.containerId ? cell.containers.get(item.containerId) ?? null : null;
  const secondaryParts = [cell.cellLabel];
  if (item.containerId) secondaryParts.push(containerName ?? "收纳盒已删除");
  return {
    primary: `${cell.roomName} · ${cell.cabinetName}`,
    secondary: secondaryParts.join(" · "),
    missing: false,
    inbox: false,
    roomName: cell.roomName,
    cabinetName: cell.cabinetName,
    cellLabel: cell.cellLabel,
    containerName,
  };
}

function findCellOfContainer(index: LocationIndex, containerId: string | null) {
  if (!containerId) return undefined;
  for (const cell of index.cells.values()) {
    if (cell.containers.has(containerId)) return cell;
  }
  return undefined;
}

/**
 * 更新时间展示：7 天内相对时间，更早显示家庭时区日期。
 *
 * 设计契约（06 §4.1）：≤7 天用相对时间，完整时间在 Inspector。
 */
export function formatUpdatedAt(iso: string, now: number = Date.now()): string {
  const time = Date.parse(iso);
  if (Number.isNaN(time)) return iso;
  const diff = now - time;
  const minute = 60_000;
  const hour = 60 * minute;
  const day = 24 * hour;
  if (diff < 0) return formatCalendarDate(time);
  if (diff < minute) return "刚刚";
  if (diff < hour) return `${Math.floor(diff / minute)} 分钟前`;
  if (diff < day) return `${Math.floor(diff / hour)} 小时前`;
  if (diff <= 7 * day) return `${Math.floor(diff / day)} 天前`;
  return formatCalendarDate(time);
}

function formatCalendarDate(time: number): string {
  // 记录型时间统一为 YYYY-MM-DD HH:mm（唯一实现在 lib/datetime），不再自拼斜杠日期。
  return formatRecordDateTime(new Date(time));
}

/** 物品缩略图：主图缩略优先，其次模型缩略；都没有时由 UI 用 clay 图标占位。 */
export function itemThumbUrl(item: Pick<ItemSummaryDTO, "photos" | "model">): string | null {
  const primary =
    item.photos.find((photo) => photo.isPrimary) ??
    [...item.photos].sort((a, b) => a.sortOrder - b.sortOrder)[0];
  if (primary) return primary.thumbUrl || primary.url;
  return item.model?.thumbUrl ?? null;
}

/** 表格名称副行：分类路径（摘要 DTO 不含品牌/标签，不虚构）。 */
export function itemNameMeta(item: Pick<ItemSummaryDTO, "categoryPath">): string {
  return item.categoryPath ?? "未分类";
}

/* ----------------------------- 新建物品 ----------------------------- */

/**
 * 管理台新建物品草稿。
 *
 * 与客户端「添加物品」的差异：只覆盖管理台桌面表单的核心字段（名称/分类/标签/数量/单位/品牌/
 * 购买日期/保修/到期/描述），照片、扫码、模型与批次仍在客户端完成；数值字段保留字符串以便校验前
 * 允许清空。分类/标签写实体关联（CategoryDTO/TagDTO），不再写文字属性。
 */
export interface ItemCreateDraft {
  name: string;
  /** 分类 id；null 表示未分类。 */
  categoryId: string | null;
  /** 标签 id 列表（≤20）。 */
  tagIds: string[];
  quantity: string;
  unit: string;
  brand: string;
  purchaseDate: string;
  warrantyUntil: string;
  expiresAt: string;
  description: string;
}

/** 新建物品字段上限（与 `CreateItemRequest` 契约一致）。 */
export const ITEM_CREATE_LIMITS = {
  name: 80,
  unit: 10,
  brand: 80,
  description: 2000,
  quantityMin: 1,
  quantityMax: 9999,
} as const;

/** 空草稿：单位默认「件」、数量默认 1，与客户端添加表单的默认值一致。 */
export const EMPTY_ITEM_CREATE_DRAFT: ItemCreateDraft = {
  name: "",
  categoryId: null,
  tagIds: [],
  quantity: "1",
  unit: "件",
  brand: "",
  purchaseDate: "",
  warrantyUntil: "",
  expiresAt: "",
  description: "",
};

/** 新建物品校验结果。 */
export type ItemCreateValidation =
  | { ok: true; request: CreateItemRequest }
  | { ok: false; errors: string[] };

/**
 * 校验草稿并组装 `POST /items` 请求。
 *
 * 分类/标签写实体关联（`categoryId`/`tagIds`，服务端校验系统或本家庭归属）；
 * 位置固定为待归位（`placement: { inbox: true }`），创建后可在表格里「移动到…」归位。
 */
export function itemCreateRequestFromDraft(draft: ItemCreateDraft): ItemCreateValidation {
  const errors: string[] = [];
  const name = draft.name.trim();
  const brand = draft.brand.trim();
  const description = draft.description.trim();
  const quantity = Number(draft.quantity.trim());
  const unitValue = draft.unit.trim();
  const dates = [draft.purchaseDate, draft.warrantyUntil, draft.expiresAt];
  if (dates.some((date) => date && !/^\d{4}-\d{2}-\d{2}$/u.test(date))) {
    errors.push("日期格式应为 YYYY-MM-DD");
  }
  if (draft.tagIds.length > 20) errors.push("标签最多 20 个");

  if (name.length === 0) errors.push("请填写物品名称");
  if ([...name].length > ITEM_CREATE_LIMITS.name) {
    errors.push(`物品名称最多 ${ITEM_CREATE_LIMITS.name} 个字符`);
  }
  if (!Number.isInteger(quantity) || quantity < ITEM_CREATE_LIMITS.quantityMin || quantity > ITEM_CREATE_LIMITS.quantityMax) {
    errors.push(`数量需为 ${ITEM_CREATE_LIMITS.quantityMin}–${ITEM_CREATE_LIMITS.quantityMax} 的整数`);
  }
  if (unitValue.length === 0) errors.push("请填写单位");
  if ([...unitValue].length > ITEM_CREATE_LIMITS.unit) {
    errors.push(`单位最多 ${ITEM_CREATE_LIMITS.unit} 个字符`);
  }
  if ([...brand].length > ITEM_CREATE_LIMITS.brand) {
    errors.push(`品牌最多 ${ITEM_CREATE_LIMITS.brand} 个字符`);
  }
  if ([...description].length > ITEM_CREATE_LIMITS.description) {
    errors.push(`描述最多 ${ITEM_CREATE_LIMITS.description} 个字符`);
  }
  if (errors.length > 0) return { ok: false, errors };

  return {
    ok: true,
    request: {
      name,
      description: description.length > 0 ? description : null,
      categoryId: draft.categoryId,
      tagIds: [...draft.tagIds],
      quantity,
      unit: unitValue,
      brand: brand.length > 0 ? brand : null,
      specs: [],
      attributes: {},
      purchaseDate: draft.purchaseDate || null,
      warrantyUntil: draft.warrantyUntil || null,
      expiresAt: draft.expiresAt || null,
      placement: { inbox: true },
      photoFileIds: [],
      lots: [],
    },
  };
}

