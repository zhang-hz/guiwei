/**
 * 管理台视图与导航的唯一来源。
 *
 * 侧栏、命令面板、快捷键（G 序列）、面包屑与文档标题都从这里派生；
 * 新增视图只改本文件 + `routes.tsx` 的元素映射，不在壳层散落判断。
 *
 * 路由路径相对管理台入口前缀 `/admin`；空字符串表示总览（index）。
 * 管理台是同一 SPA 内的独立入口路由表面（`/admin`），侧栏/命令面板使用
 * `adminViewPath()` 生成绝对路径，不进入设备壳。
 * 列表视图的既有 URL 状态（搜索/筛选/排序/密度/选中项）由视图自身读写，
 * 元信息只声明是否需要 Inspector 与所属分组。
 */
import type { IconName } from "../../lib/icons";

/** 管理台导航分组（顺序即侧栏顺序）。 */
export type AdminNavGroup = "workspace" | "inventory" | "data" | "ops";

/** 管理台视图标识；用于路由、测试锚点与命令面板。 */
export type AdminViewId =
  | "overview"
  | "items"
  | "low-stock"
  | "cabinets"
  | "containers"
  | "taxonomy"
  | "borrows"
  | "catalog"
  | "models"
  | "exchange"
  | "members"
  | "ops-center"
  | "jobs"
  | "audit"
  | "storage"
  | "settings";

/** 视图元信息。 */
export interface AdminViewMeta {
  id: AdminViewId;
  /** 相对 basename 的路径；`""` 为 index。 */
  path: string;
  /** 侧栏短标签。 */
  label: string;
  /** 标题行主标题。 */
  title: string;
  /** 标题行说明。 */
  caption: string;
  /** 侧栏分组。 */
  group: AdminNavGroup;
  /** 侧栏与命令面板图标。 */
  icon: IconName;
  /** `G` 序列第二键（单字符）；空字符串表示不参与序列。 */
  sequence: string;
  /** 是否提供右侧 Inspector（影响内容区宽度契约）。 */
  inspector?: boolean;
  /** 是否支持壳层「导出 CSV」全局动作；缺省 true，运维视图为 false（没有可导出内容）。 */
  exportable?: boolean;
}

/** 分组定义。 */
export const ADMIN_NAV_GROUPS: readonly { id: AdminNavGroup; label: string }[] = [
  { id: "workspace", label: "工作台" },
  { id: "inventory", label: "库存" },
  { id: "data", label: "数据与团队" },
  { id: "ops", label: "运维" },
];

/** 全部视图（顺序即侧栏顺序）。 */
export const ADMIN_VIEWS: readonly AdminViewMeta[] = [
  {
    id: "overview",
    path: "",
    label: "总览",
    title: "总览",
    caption: "家庭 KPI、分布、低库存与最近入库",
    group: "workspace",
    icon: "grid",
    sequence: "o",
  },
  {
    id: "items",
    path: "items",
    label: "物品",
    title: "物品",
    caption: "服务端筛选、排序与分页；表格 + Inspector 编辑",
    group: "inventory",
    icon: "list",
    sequence: "i",
    inspector: true,
  },
  {
    id: "low-stock",
    path: "low-stock",
    label: "低库存",
    title: "低库存",
    caption: "与首页提醒、提醒中心同口径；支持补货与导出",
    group: "inventory",
    icon: "bell",
    sequence: "l",
    inspector: true,
  },
  {
    id: "cabinets",
    path: "cabinets",
    label: "柜子",
    title: "柜子",
    caption: "柜体定义、柜内 3D 检视与安全删除",
    group: "inventory",
    icon: "door",
    sequence: "c",
    inspector: true,
  },
  {
    id: "containers",
    path: "containers",
    label: "收纳盒",
    title: "收纳盒",
    caption: "内部隔板、叠放坐标与整体移动",
    group: "inventory",
    icon: "layers",
    sequence: "b",
  },
  {
    id: "taxonomy",
    path: "taxonomy",
    label: "分类与标签",
    title: "分类与标签",
    caption: "分类层级与标签治理；系统分类只读",
    group: "inventory",
    icon: "tag",
    sequence: "n",
  },
  {
    id: "borrows",
    path: "borrows",
    label: "借还",
    title: "借还",
    caption: "借出中、逾期与归还记录（交接管理）",
    group: "inventory",
    icon: "arrowRight",
    sequence: "r",
  },
  {
    id: "catalog",
    path: "catalog",
    label: "商品目录",
    title: "商品目录",
    caption: "系统目录只读；家庭商品可编辑建议信息",
    group: "data",
    icon: "tag",
    sequence: "p",
  },
  {
    id: "models",
    path: "models",
    label: "模型工作室",
    title: "模型工作室",
    caption: "系统与本家庭模型：目录、工作台、审核/发布、预览确认、提升与删除",
    group: "data",
    icon: "cube",
    sequence: "s",
  },
  {
    id: "exchange",
    path: "exchange",
    label: "导入导出",
    title: "导入导出",
    caption: "物品/家庭数据导入导出、系统集发行物导出与整包导入",
    group: "data",
    icon: "download",
    sequence: "d",
  },
  {
    id: "members",
    path: "members",
    label: "成员",
    title: "成员",
    caption: "账号与成员治理（显示名/停用恢复/会话安全）、角色与邀请",
    group: "data",
    icon: "users",
    sequence: "m",
  },
  {
    id: "ops-center",
    path: "ops/center",
    label: "运维中心",
    title: "运维中心",
    caption: "恢复就绪、发布历史、服务/维护、操作队列与命令交接；变更只走主机 CLI",
    group: "ops",
    icon: "shield",
    sequence: "y",
    inspector: true,
    exportable: false,
  },
  {
    id: "jobs",
    path: "ops/jobs",
    label: "任务",
    title: "任务",
    caption: "任务进度、取消与死信重试（仅 dead）",
    group: "ops",
    icon: "clock",
    sequence: "j",
  },
  {
    id: "audit",
    path: "ops/audit",
    label: "审计",
    title: "审计",
    caption: "只追加：按动作/实体/结果/时间筛选的审计查询",
    group: "ops",
    icon: "history",
    sequence: "a",
  },
  {
    id: "storage",
    path: "ops/storage",
    label: "存储",
    title: "存储",
    caption: "媒体配额、主机磁盘水位与清理/诊断命令交接（只读）",
    group: "ops",
    icon: "folder",
    sequence: "t",
  },
  {
    id: "settings",
    path: "settings",
    label: "设置",
    title: "家庭空间设置",
    caption: "密度、外观与账号信息",
    group: "ops",
    icon: "sliders",
    sequence: ",",
  },
];

/** id → 视图元信息。 */
export const ADMIN_VIEWS_BY_ID: Readonly<Record<AdminViewId, AdminViewMeta>> = Object.fromEntries(
  ADMIN_VIEWS.map((view) => [view.id, view]),
) as Readonly<Record<AdminViewId, AdminViewMeta>>;

/** `G` 序列键 → 视图 id。 */
export const ADMIN_SEQUENCE: Readonly<Record<string, AdminViewId>> = Object.fromEntries(
  ADMIN_VIEWS.filter((view) => view.sequence !== "").map((view) => [view.sequence, view.id]),
) as Readonly<Record<string, AdminViewId>>;

/** 按 G 序列键解析视图；未知键返回 null。 */
export function resolveAdminSequence(key: string): AdminViewId | null {
  return ADMIN_SEQUENCE[key.toLowerCase()] ?? null;
}

/** 按路径匹配视图（文档标题与面包屑用）；未匹配返回 null。 */
export function matchAdminView(pathname: string): AdminViewMeta | null {
  const normalized = pathname.replace(/\/+$/u, "") || "/";
  return (
    ADMIN_VIEWS.find((view) => {
      const full = view.path === "" ? "/" : `/${view.path}`;
      return full === normalized;
    }) ?? null
  );
}

/**
 * 视图在同一 SPA 内的完整路径（含 `/admin` 前缀）。
 *
 * 管理台已并入根 SPA：侧栏、命令面板与面包屑必须用绝对路径，
 * 否则会落回设备壳路由或丢掉入口前缀。
 */
export function adminViewPath(view: AdminViewMeta): string {
  return view.path === "" ? "/admin" : `/admin/${view.path}`;
}

/** 分隔浏览器完整路径（`/admin`、`/admin/items`…）与管理台内部相对路径。 */
const ADMIN_PATH_PREFIX = /^\/admin(?=\/|$)/u;

/** 按浏览器完整路径匹配视图；非管理台路径或未知路径返回 null。 */
export function matchAdminViewPath(pathname: string): AdminViewMeta | null {
  if (pathname !== "/admin" && !pathname.startsWith("/admin/")) return null;
  const relative = pathname.replace(ADMIN_PATH_PREFIX, "") || "/";
  return matchAdminView(relative);
}

/** 分组下的视图（侧栏用）。 */
export function viewsInGroup(group: AdminNavGroup): readonly AdminViewMeta[] {
  return ADMIN_VIEWS.filter((view) => view.group === group);
}
