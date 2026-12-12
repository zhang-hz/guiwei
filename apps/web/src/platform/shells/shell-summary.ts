/**
 * 壳层汇总数据的视图类型。
 *
 * 定位：侧边栏只消费「已聚合好的展示数字与成员摘要」，不直接读 store、不触网。
 * 数据来源在目标架构中是会话 + 首页聚合查询（`GET /home/summary` 与成员列表），
 * 由页面/数据层注入；壳层不自行推导计数，避免三端各算一套口径。
 *
 * 字段语义与共享契约的 `Member` DTO 对齐（displayName/initial/color），
 * 但这里只声明壳层渲染所需的最小集合，不复制完整 DTO。
 */
export interface ShellMemberSummary {
  id: string;
  displayName: string;
  /** 头像首字符，由服务端由展示名派生。 */
  initial: string;
  /** 稳定派生色（与成员 DTO 的 color 同源）。 */
  color: string;
}

/** 壳层可选的汇总信息；缺省表示汇总数据尚未就绪，壳层隐藏对应展示区而不是显示假计数。 */
export interface ShellSidebarSummary {
  familyName: string;
  memberCount: number;
  itemCount: number;
  cabinetCount: number;
  inboxCount: number;
  members: readonly ShellMemberSummary[];
}
