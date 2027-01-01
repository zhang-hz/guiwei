/**
 * 收纳盒视图的 URL 状态、筛选与展示文案（纯函数）。
 *
 * 边界：
 * - 容量只展示：`capacity` 是服务端派生的展示值（`displayOnly`），这里只拼文案，不参与裁决；
 * - 叠放坐标编辑只做输入归一（层/列 ≥ 0，占位 1–4），真正的冲突校验由服务端返回；
 * - 位置文案复用 `features/admin/adapters`，不在视图里重复拼柜体/格位格式。
 */
import type { ContainerDTO, PlacementRequest } from "@guiwei/shared";

import type { StackDesignerContainer } from "../../../features/container/ContainerStackDesigner";
import {
  CONTAINER_KIND_LABELS,
  containerLocationLabel,
  containerPlacementLabel,
} from "../../../features/admin/adapters";

/** 收纳盒视图状态（同时是 URL 参数模型）。 */
export interface ContainerViewState {
  /** 关键词（名称/柜体名/格位标签）。 */
  q: string;
  /** 按柜体筛选；空串表示全部。 */
  cabinetId: string;
  /** Inspector 选中的收纳盒 id（`?detail=`）。 */
  detailId: string | null;
  /** 打开布局对话框的收纳盒 id（`?layout=`；动作结果，不是行选中）。 */
  layoutId: string | null;
}

/** 默认视图状态。 */
export const DEFAULT_CONTAINER_VIEW_STATE: ContainerViewState = {
  q: "",
  cabinetId: "",
  detailId: null,
  layoutId: null,
};

/** 从 URL 查询参数还原视图状态。 */
export function parseContainerViewState(params: URLSearchParams): ContainerViewState {
  return {
    q: params.get("q")?.trim() ?? "",
    cabinetId: params.get("cabinet")?.trim() ?? "",
    detailId: params.get("detail")?.trim() || null,
    layoutId: params.get("layout")?.trim() || null,
  };
}

/** 把视图状态写回查询参数（只写非默认值）。 */
export function writeContainerViewState(
  current: URLSearchParams,
  state: ContainerViewState,
): URLSearchParams {
  const next = new URLSearchParams(current);
  const setOrDelete = (key: string, value: string) => {
    if (value) next.set(key, value);
    else next.delete(key);
  };
  setOrDelete("q", state.q);
  setOrDelete("cabinet", state.cabinetId);
  setOrDelete("detail", state.detailId ?? "");
  setOrDelete("layout", state.layoutId ?? "");
  return next;
}

/** 收纳盒类型中文名（共享适配器）。 */
export function containerKindLabel(kind: ContainerDTO["kind"]): string {
  return CONTAINER_KIND_LABELS[kind];
}

/** 位置路径文案（柜体名 · 格位标签；待归位显式标注）。 */
export function containerLocationText(container: ContainerDTO): string {
  return containerLocationLabel(container);
}

/** 叠放坐标文案。 */
export function containerPlacementText(container: ContainerDTO): string {
  return container.parentContainerId ? "子盒（不参与格位叠放）" : containerPlacementLabel(container);
}

/**
 * 容量展示文案。
 *
 * 容量只展示：未配置显示「未配置」，超出件位只追加提示，不阻止任何写入。
 */
export function containerCapacityText(container: ContainerDTO): string {
  const capacity = container.capacity;
  if (!capacity) return "未配置";
  const base = `${capacity.usedPoints}/${capacity.capacityPoints} 件位`;
  return capacity.over > 0 ? `${base} · 超出 ${capacity.over}` : base;
}

/** 内容物文案（直接物品 + 直接子盒）。 */
export function containerContentText(container: ContainerDTO): string {
  return `${container.itemCount} 件 · ${container.childCount} 子盒`;
}

/** 是否可编辑叠放坐标：只有顶层容器参与格位叠放。 */
export function canEditPlacement(container: ContainerDTO): boolean {
  return container.parentContainerId === null && container.cellKey !== null;
}

/** 从柜体名称表补全位置文案需要的聚合字段（列表接口可能不带 cabinetName）。 */
export function withCabinetName(
  container: ContainerDTO,
  cabinetNames: ReadonlyMap<string, string>,
): ContainerDTO {
  if (container.cabinetName) return container;
  return {
    ...container,
    cabinetName: cabinetNames.get(container.cabinetId) ?? container.cabinetId,
  };
}

/** 搜索/柜体筛选（渲染层整理，不改变服务端数据）。 */
export function filterContainers(
  containers: readonly ContainerDTO[],
  cabinetNames: ReadonlyMap<string, string>,
  state: Pick<ContainerViewState, "q" | "cabinetId">,
): ContainerDTO[] {
  const keyword = state.q.trim().toLocaleLowerCase("zh-CN");
  return containers.filter((container) => {
    if (state.cabinetId && container.cabinetId !== state.cabinetId) return false;
    if (!keyword) return true;
    const enriched = withCabinetName(container, cabinetNames);
    const haystack = [
      container.name,
      CONTAINER_KIND_LABELS[container.kind],
      enriched.cabinetName ?? "",
      container.cellLabel ?? container.cellKey ?? "",
    ]
      .join(" ")
      .toLocaleLowerCase("zh-CN");
    return haystack.includes(keyword);
  });
}

/** 计数文案。 */
export function containerCountLabel(visible: number, total: number): string {
  return visible === total ? `共 ${total} 个收纳盒` : `筛选出 ${visible} / ${total} 个收纳盒`;
}

/** 输入归一：非负整数（非法输入回落 0）。 */
export function normalizeNonNegativeInt(value: number): number {
  return Number.isFinite(value) ? Math.max(0, Math.floor(value)) : 0;
}

/** 输入归一：占位单位收敛到 1–4（与服务端 schema 一致）。 */
export function normalizeUnits(value: number): number {
  return Number.isFinite(value) ? Math.min(4, Math.max(1, Math.floor(value))) : 1;
}

/** 归一化一份叠放坐标输入。 */
export function normalizePlacement(placement: PlacementRequest): PlacementRequest {
  return {
    layer: normalizeNonNegativeInt(placement.layer),
    column: normalizeNonNegativeInt(placement.column),
    units: normalizeUnits(placement.units),
  };
}

/** 叠放坐标是否改动（保存前判断，避免空提交）。 */
export function isPlacementDirty(container: ContainerDTO, next: PlacementRequest): boolean {
  return (
    container.placement.layer !== next.layer ||
    container.placement.column !== next.column ||
    container.placement.units !== next.units
  );
}

/**
 * 同一格位的顶层容器 → 共享叠放编辑器的输入。
 *
 * 只映射展示与坐标字段；编辑结果仍通过 `PATCH /containers/:id/placement` 逐条提交，
 * 不在这里推进任何叠放业务规则。
 */
export function stackDesignerContainers(
  containers: readonly ContainerDTO[],
): StackDesignerContainer[] {
  return containers
    .filter(
      (container) =>
        container.parentContainerId === null &&
        container.placement !== undefined &&
        container.deletedAt === null,
    )
    .map((container) => ({
      id: container.id,
      name: container.name,
      placement: container.placement,
    }));
}

/**
 * 收纳盒基本信息与内部隔板编辑的阻塞原因（可用时返回 null）。
 *
 * 子盒与待归位容器都可以编辑名称/类型/颜色/容量/内部隔板；格位叠放限制只作用于
 * `containerStackEditBlockedReason`，不在这里整体阻断编辑。
 */
export function containerEditBlockedReason(container: ContainerDTO | null): string | null {
  if (!container) return "还没有选中收纳盒";
  if (container.deletedAt !== null) return "收纳盒已在回收站，先恢复后再编辑";
  return null;
}

/** 叠放坐标编辑的阻塞原因：子盒不参与格位叠放，待归位容器先落位（可用时返回 null）。 */
export function containerStackEditBlockedReason(container: ContainerDTO | null): string | null {
  if (!container) return "还没有选中收纳盒";
  if (container.deletedAt !== null) return "收纳盒已在回收站，先恢复后再编辑";
  if (container.parentContainerId !== null) return "子盒不参与格位叠放，不能调整叠放坐标";
  if (container.cellKey === null) return "收纳盒在待归位，先落位后再调整叠放坐标";
  return null;
}
