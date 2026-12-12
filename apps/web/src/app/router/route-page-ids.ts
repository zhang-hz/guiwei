/**
 * 首屏静态页面的 id 清单。
 *
 * 职责：声明设备壳内哪些页面在入口构建中静态打包，作为「全部页面 eager」契约的唯一来源；
 * 路由装配与页面元素表都消费这份清单，避免路由表新增页面时只加路径、漏加页面实现。
 *
 * 边界：只做 id 分类，不导入页面组件、不导入路由装配，也不承载访问约束；
 * 管理台 `admin` 是设备壳之外的工作区，单独归类，不进入设备壳页面元素表。
 *
 * 依赖方向：只依赖 `route-table` 的类型；`route-pages` 与 `routes` 可依赖本模块，
 * 本模块禁止反向依赖它们，保证纯数据模块可被单元测试轻量导入。
 *
 * 关键不变量：`EAGER_PAGE_ROUTE_IDS` 与 `WORKSPACE_PAGE_ROUTE_IDS` 必须无重叠地覆盖
 * `PAGE_ROUTES` 的全部 id；页面元素表用 `Record<EagerPageRouteId, …>` 在编译期强制补齐。
 */
import type { PageRouteId } from "./route-table";

/**
 * 设备壳内静态打包的页面 id。
 *
 * 顺序与路由表一致，便于人工核对；这里的页面全部由入口模块静态 import，
 * 路由切换不产生新的 JS/CSS 请求。
 */
export const EAGER_PAGE_ROUTE_IDS = [
  "onboarding",
  "pair",
  "join",
  "home",
  "spaces",
  "rooms",
  "find",
  "family",
  "family-settings",
  "account",
  "cabinet",
  "items",
  "item",
  "add",
  "scan",
  "scan-code",
  "scan-deeplink",
  "labels",
  "label-editor",
  "label-batch",
  "import",
  "models",
  "new-cabinet",
  "install",
  "inbox",
  "trash",
  "notifications",
] as const;

/** 设备壳内静态打包页面的 id 联合类型。 */
export type EagerPageRouteId = (typeof EAGER_PAGE_ROUTE_IDS)[number];

/** 设备壳之外的独立工作区页面；由 `AppRoutes` 在壳层外渲染，不参与设备壳路由元素表。 */
export const WORKSPACE_PAGE_ROUTE_IDS = ["admin"] as const;

/** 独立工作区页面的 id 联合类型。 */
export type WorkspacePageRouteId = (typeof WORKSPACE_PAGE_ROUTE_IDS)[number];

/**
 * 判断一个路由 id 是否属于设备壳内的静态页面。
 *
 * @param id 路由表中的页面标识。
 * @returns 该 id 是否在 `EAGER_PAGE_ROUTE_IDS` 中；工作区 id 返回 false。
 */
export function isEagerPageRouteId(id: PageRouteId): id is EagerPageRouteId {
  return (EAGER_PAGE_ROUTE_IDS as readonly PageRouteId[]).includes(id);
}
