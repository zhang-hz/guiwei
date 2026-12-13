/**
 * 柜体视图模型：按房间分组、格位计数与视觉变体映射。
 *
 * 约束：
 * - 格位数量只来自共享纯函数 `generateCells`（与服务端同一确定性算法，ADR-131）；
 * - 物品数等统计数据不由客户端重算，首页/空间页统一用 `GET /home/summary` 的计数；
 * - 视觉变体只做展示映射，不参与业务判断。
 */
import type { CabinetDTO, CabinetTemplate, Room } from "@guiwei/shared";
import { generateCells } from "@guiwei/shared/pure";

/** 空间页一个房间分组。 */
export interface RoomCabinetGroup {
  room: Room;
  cabinets: CabinetDTO[];
}

/** 按房间顺序分组柜子（柜子列表已按 roomId + sortOrder 排序）。 */
export function groupCabinetsByRoom(
  rooms: readonly Room[],
  cabinets: readonly CabinetDTO[],
): RoomCabinetGroup[] {
  return rooms.map((room) => ({
    room,
    cabinets: cabinets.filter((cabinet) => cabinet.roomId === room.id),
  }));
}

/** 柜体格位数量：共享纯函数生成结果的长度（与场景/服务端同一算法）。 */
export function cabinetCellCount(cabinet: CabinetDTO): number {
  return generateCells(cabinet.id, cabinet.structure, cabinet.structureRevision).length;
}

/** 柜体模板 → 微缩立方体视觉变体（只影响插画，不影响数据）。 */
export function cabinetVisual(template: CabinetTemplate): "wardrobe" | "drawer" | "kitchen" | "bookshelf" | "shoe" {
  switch (template) {
    case "drawer_unit":
      return "drawer";
    case "wall_cabinet":
      return "kitchen";
    case "bookshelf":
      return "bookshelf";
    case "shoe_rack":
      return "shoe";
    default:
      return "wardrobe";
  }
}

/** 房间未设置图标颜色时的兜底色（与设计 token 一致）。 */
export const DEFAULT_ROOM_COLOR = "#c9805c";

/** 房间卡片色调：Room.color 可为空。 */
export function roomTint(room: Room): string {
  return room.color && room.color.trim().length > 0 ? room.color : DEFAULT_ROOM_COLOR;
}

/** 房间卡片柔和底色（与主色同源的 12% 透明度）。 */
export function roomTintSoft(room: Room): string {
  const tint = roomTint(room);
  return `color-mix(in oklab, ${tint} 14%, transparent)`;
}

/** 空间页依赖的一组查询状态（只用页面态需要的字段，便于单测）。 */
export interface SpacesQueryStatus {
  isPending: boolean;
  isError: boolean;
  hasData: boolean;
}

export type SpacesPageState = "loading" | "ready" | "error";

/**
 * 空间页页面态裁决。
 *
 * 与找物页一致：有旧内容时后台重取失败不整页报错，保留内容并交给顶部
 * 「同步失败 · 重试」细条；只有没有任何可用数据时才进入 loading / error。
 */
export function spacesPageState(queries: readonly SpacesQueryStatus[]): SpacesPageState {
  if (queries.some((query) => query.isError && !query.hasData)) return "error";
  if (queries.some((query) => query.isPending && !query.hasData)) return "loading";
  return "ready";
}
