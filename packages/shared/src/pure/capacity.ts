/**
 * 容量估算（件位，仅展示）。
 *
 * 职责：为格位与容器计算「已用 / 配置容量 / 超出」展示值，供场景 DTO、格位与容器详情、
 * 位置树与管理台统计共用；服务端与客户端消费同一实现，禁止任何端私算容量。
 *
 * 权威文档：`docs/architecture/backend/placement-and-capacity.md` §6（容量模型与展示）、
 * `docs/architecture/implementation/data-and-api.md` §6.5（Capacity schema）；
 * 决策：ADR-131「容量可配置、只展示不限制」。
 *
 * 约束：
 * - 容量只展示、不裁决：不存在容量错误码，任何写入都不因容量被拒绝；
 * - 物品占用 `min(4, max(1, ceil(quantity / 3)))`；顶层容器占位按类型固定（divider 1 / basket 1.5 / box 2 / stack 2）；
 * - 物品在容器内只计入容器占用，不重复计入格位；顶层容器本身计入格位占用；
 * - 库存数量不影响容量：一条库存记录就是一条记录；
 * - 数值最多 1 位小数（件位）。
 */
import type { CellKind, ContainerKind } from '../enums.js';
import type { Capacity } from '../schemas/common.js';
import { DEFAULT_CELL_CAPACITY_POINTS } from './cell.js';

/** 容器默认件位容量（展示值）；`capacity_points` 列可覆盖。 */
export const CONTAINER_CAPACITY_DEFAULTS: Readonly<Record<ContainerKind, number>> = {
  /** 分隔盒内部容量。 */
  divider: 4,
  /** 收纳篮内部容量。 */
  basket: 6,
  /** 收纳盒内部容量。 */
  box: 8,
  /** 堆叠箱内部容量。 */
  stack: 10,
};

/** 顶层容器在格位中的占位件位；用于父级占用估算，与容器自身容量无关。 */
export const CONTAINER_OCCUPANCY_UNITS: Readonly<Record<ContainerKind, number>> = {
  /** 分隔盒占 1 件位。 */
  divider: 1,
  /** 收纳篮占 1.5 件位。 */
  basket: 1.5,
  /** 收纳盒占 2 件位。 */
  box: 2,
  /** 堆叠箱占 2 件位。 */
  stack: 2,
};

/** 单条物品记录的占用件位上限（展示估算封顶）。 */
export const ITEM_UNIT_CAP = 4;

/** 每 N 件集合折算 1 件位（展示估算；向上取整）。 */
export const ITEM_QUANTITY_PER_UNIT = 3;

/** 计算占用所需的最小物品形状：只要有数量。 */
export interface CapacityItemLike {
  /** 集合件数（正整数）；库存型物品同样以一条记录计。 */
  readonly quantity: number;
}

/** 计算占用所需的最小容器形状：类型决定占位件位。 */
export interface CapacityContainerLike {
  /** 容器类型。 */
  readonly kind: ContainerKind;
}

/** 容量计算目标；格位按 `CellKind`，容器按 `ContainerKind`，容量覆盖值优先。 */
export type CapacityTarget =
  | {
      /** 目标为格位。 */
      readonly kind: 'cell';
      /** 格位类型。 */
      readonly cellKind: CellKind;
      /** 行级 `capacity` 覆盖值（件位）；缺省按类型默认值。 */
      readonly capacityOverride?: number | null;
    }
  | {
      /** 目标为容器（顶层或子容器）。 */
      readonly kind: 'container';
      /** 容器类型。 */
      readonly containerKind: ContainerKind;
      /** `containers.capacity_points` 覆盖值（件位）；缺省按类型默认值。 */
      readonly capacityOverride?: number | null;
    };

/** 容量计算的输入：目标、目标内直接物品与直接子容器。 */
export interface CapacityInput {
  /** 计算目标（格位或容器）。 */
  readonly target: CapacityTarget;
  /** 直接放置在该目标内的物品（不含容器内物品）。 */
  readonly directItems: readonly CapacityItemLike[];
  /** 直接位于该目标内的容器（格位的顶层容器 / 容器的直接子容器）。 */
  readonly childContainers: readonly CapacityContainerLike[];
}

/** 件位保留 1 位小数，避免浮点累计误差进入 DTO。 */
function roundPoints(value: number): number {
  return Math.round(value * 10) / 10;
}

/**
 * 计算一条物品记录占用的件位（展示估算）。
 *
 * @param item 物品的最小形状（集合件数）。
 * @returns `min(4, max(1, ceil(quantity / 3)))`。
 */
export function itemUnits(item: CapacityItemLike): number {
  return Math.min(
    ITEM_UNIT_CAP,
    Math.max(1, Math.ceil(item.quantity / ITEM_QUANTITY_PER_UNIT)),
  );
}

/**
 * 计算一个顶层容器在父级中的占位件位。
 *
 * @param container 容器的最小形状（类型）。
 * @returns divider 1、basket 1.5、box 2、stack 2。
 */
export function containerUnits(container: CapacityContainerLike): number {
  return CONTAINER_OCCUPANCY_UNITS[container.kind];
}

/**
 * 格位展示容量（件位）。
 *
 * @param kind 格位类型。
 * @param capacityOverride 行级覆盖值；合法正数时优先。
 * @returns 展示容量：`capacityOverride ?? 类型默认值`。
 */
export function cellCapacity(kind: CellKind, capacityOverride?: number | null): number {
  return capacityOverride && capacityOverride > 0
    ? capacityOverride
    : DEFAULT_CELL_CAPACITY_POINTS[kind];
}

/**
 * 容器展示容量（件位）。
 *
 * @param kind 容器类型。
 * @param capacityOverride `capacity_points` 覆盖值；合法正数时优先。
 * @returns 展示容量：`capacityOverride ?? 类型默认值`。
 */
export function containerCapacity(
  kind: ContainerKind,
  capacityOverride?: number | null,
): number {
  return capacityOverride && capacityOverride > 0
    ? capacityOverride
    : CONTAINER_CAPACITY_DEFAULTS[kind];
}

/**
 * 计算目标已用件位。
 *
 * @param input 目标、目标内直接物品与直接子容器。
 * @returns 已用件位（可能为小数，最多 1 位；与容量无关，不做截断）。
 * @remarks 格位：Σ 直接物品占用 + Σ 顶层容器占位；容器：Σ 直接物品占用 + Σ 子容器占位。
 */
export function usedUnitsOf(input: CapacityInput): number {
  const itemUnitsSum = input.directItems.reduce((sum, item) => sum + itemUnits(item), 0);
  const containerUnitsSum = input.childContainers.reduce(
    (sum, container) => sum + containerUnits(container),
    0,
  );
  return roundPoints(itemUnitsSum + containerUnitsSum);
}

/**
 * 生成容量展示对象。
 *
 * @param input 目标、直接物品与直接子容器。
 * @returns `Capacity`：`usedPoints`（已用件位）、`capacityPoints`（配置容量）、
 * `over`（`max(0, usedPoints - capacityPoints)`，仅展示）与 `displayOnly: true`。
 * @remarks `over > 0` 只表示展示占用超出配置容量，不构成写入限制（ADR-131）。
 */
export function capacityOf(input: CapacityInput): Capacity {
  const capacityPoints =
    input.target.kind === 'cell'
      ? cellCapacity(input.target.cellKind, input.target.capacityOverride)
      : containerCapacity(input.target.containerKind, input.target.capacityOverride);
  const usedPoints = usedUnitsOf(input);
  return {
    usedPoints,
    capacityPoints,
    over: roundPoints(Math.max(0, usedPoints - capacityPoints)),
    displayOnly: true,
  };
}
