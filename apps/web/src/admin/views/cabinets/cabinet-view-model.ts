/**
 * 柜子视图的 URL 状态、筛选排序与展示文案（纯函数）。
 *
 * 边界：
 * - 柜子全量列表来自 `GET /cabinets`（无管理台分页端点），搜索/房间筛选/排序在已加载的
 *   全量数据上做，属于渲染层的整理，不改变服务端数据；
 * - 格位数量只调用共享 `cabinetCellCount`（与服务端同一确定性算法），不重算结构；
 * - URL 只保存可分享的视图状态（q/room/sort/dir/cabinet），非法值回落到默认。
 */
import type { CabinetDTO, CabinetTemplate, Room } from "@guiwei/shared";

import { cabinetCellCount, cabinetVisual } from "../../../features/cabinets/model";
import {
  CABINET_TEMPLATE_PRESETS,
  cabinetTemplatePreset,
} from "../../../features/cabinet/definition";

/** 柜子列表排序字段。 */
export type CabinetSort = "updated" | "name" | "room" | "cells";

/** 排序方向。 */
export type CabinetSortDir = "asc" | "desc";

/** 柜子视图状态（同时是 URL 参数模型）。 */
export interface CabinetViewState {
  /** 关键词（名称/房间名/模板名）。 */
  q: string;
  /** 房间筛选；空串表示全部。 */
  roomId: string;
  sort: CabinetSort;
  dir: CabinetSortDir;
  /** Inspector 选中的柜子 id。 */
  selectedId: string | null;
}

/** 默认视图状态。 */
export const DEFAULT_CABINET_VIEW_STATE: CabinetViewState = {
  q: "",
  roomId: "",
  sort: "updated",
  dir: "desc",
  selectedId: null,
};

/** 排序选项（下拉文案）。 */
export const CABINET_SORT_OPTIONS: readonly { value: CabinetSort; label: string }[] = [
  { value: "updated", label: "最近更新" },
  { value: "name", label: "名称" },
  { value: "room", label: "房间" },
  { value: "cells", label: "格位数量" },
];

const SORT_VALUES = new Set<string>(CABINET_SORT_OPTIONS.map((option) => option.value));

/** 解析排序字段；未知值回落默认。 */
export function parseCabinetSort(raw: string | null): CabinetSort {
  return raw && SORT_VALUES.has(raw) ? (raw as CabinetSort) : DEFAULT_CABINET_VIEW_STATE.sort;
}

/** 解析排序方向；未知值回落默认。 */
export function parseCabinetSortDir(raw: string | null): CabinetSortDir {
  return raw === "asc" || raw === "desc" ? raw : DEFAULT_CABINET_VIEW_STATE.dir;
}

/** 从 URL 查询参数还原视图状态。 */
export function parseCabinetViewState(params: URLSearchParams): CabinetViewState {
  const sort = parseCabinetSort(params.get("sort"));
  return {
    q: params.get("q")?.trim() ?? "",
    roomId: params.get("room")?.trim() ?? "",
    sort,
    dir: parseCabinetSortDir(params.get("dir")),
    selectedId: params.get("cabinet")?.trim() || null,
  };
}

/**
 * 把视图状态写回查询参数（保留其它视图参数）。
 *
 * 只写非默认值，URL 更短、分享时不带噪音。
 */
export function writeCabinetViewState(
  current: URLSearchParams,
  state: CabinetViewState,
): URLSearchParams {
  const next = new URLSearchParams(current);
  const setOrDelete = (key: string, value: string) => {
    if (value) next.set(key, value);
    else next.delete(key);
  };
  setOrDelete("q", state.q);
  setOrDelete("room", state.roomId);
  setOrDelete("sort", state.sort === DEFAULT_CABINET_VIEW_STATE.sort ? "" : state.sort);
  setOrDelete("dir", state.dir === DEFAULT_CABINET_VIEW_STATE.dir ? "" : state.dir);
  setOrDelete("cabinet", state.selectedId ?? "");
  return next;
}

/** 房间 id → 名称。 */
export function roomNameById(rooms: readonly Room[], roomId: string): string {
  return rooms.find((room) => room.id === roomId)?.name ?? "未知房间";
}

/** 柜体模板中文名（与柜子定义模板选择卡同源）。 */
export function cabinetTemplateLabel(template: CabinetTemplate): string {
  return cabinetTemplatePreset(template).name;
}

/** 柜体尺寸文案（cm）。 */
export function cabinetDimLabel(cabinet: CabinetDTO): string {
  const { w, h, d } = cabinet.structure.dimsCm;
  return `${w} × ${h} × ${d} cm`;
}

/** 柜体格位数（共享结构生成器）。 */
export function cabinetCells(cabinet: CabinetDTO): number {
  return cabinetCellCount(cabinet);
}

/** 柜体层数（各分区层数之和）。 */
export function cabinetRowCount(cabinet: CabinetDTO): number {
  return cabinet.structure.sections.reduce((sum, section) => sum + section.rows.length, 0);
}

/** 柜体视觉变体（列表缩略插画用，不参与数据）。 */
export function cabinetIllustration(cabinet: CabinetDTO): ReturnType<typeof cabinetVisual> {
  return cabinetVisual(cabinet.template);
}

/** 新建柜台默认房间：房间列表第一项。 */
export function defaultRoomId(rooms: readonly Room[]): string {
  return rooms[0]?.id ?? "";
}

/** 柜子搜索/筛选/排序（渲染层整理，不改变服务端数据）。 */
export function filterCabinets(
  cabinets: readonly CabinetDTO[],
  rooms: readonly Room[],
  state: Pick<CabinetViewState, "q" | "roomId" | "sort" | "dir">,
): CabinetDTO[] {
  const roomNames = new Map(rooms.map((room) => [room.id, room.name]));
  const keyword = state.q.trim().toLocaleLowerCase("zh-CN");
  const filtered = cabinets.filter((cabinet) => {
    if (state.roomId && cabinet.roomId !== state.roomId) return false;
    if (!keyword) return true;
    const haystack = [
      cabinet.name,
      roomNames.get(cabinet.roomId) ?? "",
      cabinetTemplateLabel(cabinet.template),
      cabinet.note ?? "",
    ]
      .join(" ")
      .toLocaleLowerCase("zh-CN");
    return haystack.includes(keyword);
  });

  const direction = state.dir === "asc" ? 1 : -1;
  return [...filtered].sort((left, right) => {
    switch (state.sort) {
      case "name":
        return direction * left.name.localeCompare(right.name, "zh-CN");
      case "room": {
        const leftRoom = roomNames.get(left.roomId) ?? "";
        const rightRoom = roomNames.get(right.roomId) ?? "";
        return direction * leftRoom.localeCompare(rightRoom, "zh-CN");
      }
      case "cells":
        return direction * (cabinetCells(left) - cabinetCells(right));
      default:
        return direction * left.updatedAt.localeCompare(right.updatedAt);
    }
  });
}

/** 下一档排序：点击同列切换方向，点击新列使用该列默认方向。 */
export function nextCabinetSort(
  state: Pick<CabinetViewState, "sort" | "dir">,
  column: CabinetSort,
): Pick<CabinetViewState, "sort" | "dir"> {
  if (state.sort === column) {
    return { sort: column, dir: state.dir === "asc" ? "desc" : "asc" };
  }
  return { sort: column, dir: column === "name" || column === "room" ? "asc" : "desc" };
}

/** 视图计数文案（状态栏/筛选栏共用）。 */
export function cabinetCountLabel(visible: number, total: number): string {
  return visible === total ? `共 ${total} 个柜子` : `筛选出 ${visible} / ${total} 个柜子`;
}

/** 模板选择卡数据（新建/编辑对话框复用共享预设）。 */
export const CABINET_TEMPLATE_CARDS = CABINET_TEMPLATE_PRESETS;

/** 结构编辑是否改动（比较共享结构 JSON，与柜子定义页同口径）。 */
export function isStructureDirty(cabinet: CabinetDTO, structureJson: string): boolean {
  return JSON.stringify(cabinet.structure) !== structureJson;
}

/** 柜子迁移摘要文案（结构 apply 前提示会进入待归位的物品/容器）。 */
export function structureImpactLabel(input: {
  itemsMovedToInbox: number;
  containersMovedToInbox: number;
  added: number;
  removed: number;
}): string {
  const parts = [`新增 ${input.added} 个格位`, `移除 ${input.removed} 个格位`];
  if (input.itemsMovedToInbox > 0) parts.push(`${input.itemsMovedToInbox} 件物品进入待归位`);
  if (input.containersMovedToInbox > 0) {
    parts.push(`${input.containersMovedToInbox} 个收纳盒进入待归位`);
  }
  return parts.join("；");
}
