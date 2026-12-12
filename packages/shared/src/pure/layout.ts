/**
 * 叠放布局归一化与预设生成。
 *
 * 职责：把同一格位的顶层容器集合归一化为确定性布局（层号连续、层内列序连续、宽度比例归一），
 * 并提供「并排/1 托 2/2 托 1/1 托 4/2 × 2」预设生成器；3D 渲染、2D 预览、列表排序与容量展示共用本输出。
 *
 * 权威文档：`docs/architecture/backend/placement-and-capacity.md` §5（叠放布局：数据形状、归一化算法、
 * 预设与合法性约束），`docs/architecture/implementation/data-and-api.md` §7.5（容器 placement 契约）。
 *
 * 约束：
 * - 纯函数：不读时钟、不随机、不访问 IO；相同输入顺序产生相同输出；
 * - 只有顶层容器参与格位叠放，子容器跟随父容器；
 * - 归一化会重写 `column` 为连续值；硬约束（层连续、层内数量 ≤8、units 1–4、column 唯一）
 *   由 {@link validateStackPlacement} 判定，非法数据由服务端返回 422 `PLACEMENT_INVALID`；
 * - 布局结果只表达相对占位，不产生像素坐标，也不改变容器内的物品。
 */
import type { StackPreset } from '../enums.js';

/** 叠放布局硬约束与层高常量。 */
export const STACK_LAYOUT_LIMITS = {
  /** 每层容器数上限；超过只影响可读性，由软约束警告提示。 */
  maxContainersPerLayer: 8,
  /** 单个容器横向占位单位下限。 */
  minUnits: 1,
  /** 单个容器横向占位单位上限。 */
  maxUnits: 4,
  /** 层高占格位可用高度的比例上限；`layerHeightRatio = 0.86 / layerCount`。 */
  usableHeightRatio: 0.86,
} as const;

/** 顶层容器的叠放坐标：层号、同层列序与横向占位单位。 */
export interface StackPlacement {
  /** 层号：0 表示直接落在格位底面，向上递增且必须连续。 */
  layer: number;
  /** 同层列序：0..n-1，只决定先后，不决定像素。 */
  column: number;
  /** 同层横向占位单位（1–4 的整数）；宽度比例由同层 units 之和归一化。 */
  units: number;
  /** 预设来源标记；用户手动调整后清除。 */
  preset?: StackPreset;
}

/** 布局计算的输入容器：只依赖标识、placement（或旧 stackIndex）与创建时间排序键。 */
export interface StackContainerInput {
  /** 容器 id。 */
  readonly id: string;
  /** 叠放坐标；迁移数据可能缺失。 */
  readonly placement?: StackPlacement | null;
  /** 旧数据单列叠放序号；仅读取兼容，等价于 `{layer: stackIndex, column: 0, units: 1}`。 */
  readonly stackIndex?: number | null;
  /** 创建时间（ISO-8601）；同层 column 相同时的稳定排序键。 */
  readonly createdAt?: string | null;
}

/** 叠放坐标违规项；`path` 指向输入下标路径，服务端映射 422 `PLACEMENT_INVALID`。 */
export interface PlacementViolation {
  /** 稳定错误码；叠放坐标问题固定为 `PLACEMENT_INVALID`。 */
  readonly code: 'PLACEMENT_INVALID';
  /** 字段路径，例如 `containers[2].units`。 */
  readonly path: string;
  /** 中文说明。 */
  readonly message: string;
}

/** 叠放坐标校验结果；`ok=false` 时不得写入或以该布局渲染。 */
export interface StackValidation {
  /** 是否满足全部硬约束。 */
  readonly ok: boolean;
  /** 违规项；合法时为空数组。 */
  readonly errors: readonly PlacementViolation[];
}

/** 归一化后的容器布局槽位；3D 世界坐标与 2D 预览由渲染层按本结构换算。 */
export interface ContainerSlot {
  /** 容器 id。 */
  readonly containerId: string;
  /** 归一化层号（0..layerCount-1，连续）。 */
  readonly layer: number;
  /** 归一化列序（0..同层数量-1，连续）。 */
  readonly column: number;
  /** 横向占位单位（1–4）。 */
  readonly units: number;
  /** 容器中心点横向比例（0–1）；`(层内前缀 units + units/2) / 层内 units 总和`。 */
  readonly xRatio: number;
  /** 容器宽度比例（0–1）；`units / 层内 units 总和`。 */
  readonly widthRatio: number;
  /** 层高比例（0–1）；等层层高 `0.86 / 层数`。 */
  readonly layerHeightRatio: number;
}

/** 叠放布局结果；`slots` 按 `(layer, column)` 升序，`layerCount` 为归一化后的层数。 */
export interface StackLayout {
  /** 布局槽位（升序）。 */
  readonly slots: readonly ContainerSlot[];
  /** 层数（无容器时为 0）。 */
  readonly layerCount: number;
}

/** 预设生成结果；`placements` 与输入容器顺序一一对应，`warnings` 为软提示。 */
export interface StackPresetResult {
  /** 每个容器的新 placement。 */
  readonly placements: readonly { readonly containerId: string; readonly placement: StackPlacement }[];
  /** 软提示（不阻止保存）；数量与预设不匹配时给出。 */
  readonly warnings: readonly { readonly code: 'STACK_STABILITY'; readonly message: string }[];
}

/** 把数值限制在闭区间内。 */
function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/** 安全截断为整数：非有限数按 0 处理。 */
function toInteger(value: number): number {
  return Number.isFinite(value) ? Math.trunc(value) : 0;
}

/**
 * 解析容器的叠放坐标，兼容旧 `stackIndex` 数据。
 *
 * @param container 顶层容器（或仅携带 placement 的迁移数据）。
 * @returns 归一化后的 `{layer, column, units}`；缺失 placement 时按旧 `stackIndex` 映射为单列叠加，
 * 二者都缺失时按 `{layer: 0, column: 0, units: 1}` 处理。
 * @remarks 只做数值清洗，不做“层连续/units 越界”合法性判定；合法性用 {@link validateStackPlacement}。
 */
export function resolveStackPlacement(container: StackContainerInput): StackPlacement {
  if (container.placement) {
    const placement: StackPlacement = {
      layer: Math.max(0, toInteger(container.placement.layer)),
      column: Math.max(0, toInteger(container.placement.column)),
      units: clamp(toInteger(container.placement.units), 1, STACK_LAYOUT_LIMITS.maxUnits),
    };
    if (container.placement.preset) {
      placement.preset = container.placement.preset;
    }
    return placement;
  }
  return {
    layer: Math.max(0, toInteger(container.stackIndex ?? 0)),
    column: 0,
    units: 1,
  };
}

/**
 * 校验同格位顶层容器集合的叠放合法性（硬约束）。
 *
 * @param containers 同格位的全部顶层容器。
 * @returns `ok` 与逐项违规；规则来自 placement-and-capacity §5.4：
 * 层号连续无空洞、每层 ≤8 个、units 为 1–4 的整数、column 为同层唯一非负整数。
 */
export function validateStackPlacement(
  containers: readonly StackContainerInput[],
): StackValidation {
  const errors: PlacementViolation[] = [];
  const layers = new Map<number, { index: number; column: number }[]>();

  containers.forEach((container, index) => {
    const raw = container.placement;
    const placement = resolveStackPlacement(container);

    if (raw && !Number.isInteger(raw.layer)) {
      errors.push({
        code: 'PLACEMENT_INVALID',
        path: `containers[${index}].placement.layer`,
        message: '层号必须是非负整数',
      });
    }
    if (raw && (!Number.isInteger(raw.units) || raw.units < 1 || raw.units > 4)) {
      errors.push({
        code: 'PLACEMENT_INVALID',
        path: `containers[${index}].placement.units`,
        message: '占位单位必须是 1–4 的整数',
      });
    }
    if (raw && (!Number.isInteger(raw.column) || raw.column < 0)) {
      errors.push({
        code: 'PLACEMENT_INVALID',
        path: `containers[${index}].placement.column`,
        message: '列序必须是非负整数',
      });
    }

    const group = layers.get(placement.layer) ?? [];
    group.push({ index, column: placement.column });
    layers.set(placement.layer, group);
  });

  const sortedLayers = [...layers.keys()].sort((left, right) => left - right);
  sortedLayers.forEach((layer, rank) => {
    if (layer !== rank) {
      errors.push({
        code: 'PLACEMENT_INVALID',
        path: 'containers',
        message: `层号必须从 0 开始连续，缺少第 ${rank} 层`,
      });
    }
    const group = layers.get(layer) ?? [];
    if (group.length > STACK_LAYOUT_LIMITS.maxContainersPerLayer) {
      errors.push({
        code: 'PLACEMENT_INVALID',
        path: `containers.layer[${layer}]`,
        message: `第 ${layer} 层容器数量超过上限 ${STACK_LAYOUT_LIMITS.maxContainersPerLayer}`,
      });
    }
    const columns = new Set<number>();
    for (const item of group) {
      if (columns.has(item.column)) {
        errors.push({
          code: 'PLACEMENT_INVALID',
          path: `containers[${item.index}].placement.column`,
          message: `第 ${layer} 层列序 ${item.column} 重复`,
        });
        break;
      }
      columns.add(item.column);
    }
  });

  return { ok: errors.length === 0, errors };
}

/**
 * 归一化同一格位的顶层容器叠放布局。
 *
 * @param containers 同格位的全部顶层容器（顺序不敏感；结果按稳定键排序）。
 * @returns 槽位列表与层数；无容器时返回空布局。
 * @remarks 算法：按层分组并按层号升序压缩为连续层 → 同层按 `(column, createdAt, id)` 排序并重写列序 →
 * 同层按 units 归一化宽度比例与中心点 → 层高 `0.86 / 层数`。
 * 该函数是确定性的且幂等：对已归一化的 placement 再次调用不改变输出。
 */
export function layoutContainerStack(
  containers: readonly StackContainerInput[],
): StackLayout {
  if (containers.length === 0) {
    return { slots: [], layerCount: 0 };
  }

  const grouped = new Map<number, StackContainerInput[]>();
  for (const container of containers) {
    const layer = resolveStackPlacement(container).layer;
    const group = grouped.get(layer) ?? [];
    group.push(container);
    grouped.set(layer, group);
  }

  const layerNumbers = [...grouped.keys()].sort((left, right) => left - right);
  const layerCount = layerNumbers.length;
  const layerHeightRatio = STACK_LAYOUT_LIMITS.usableHeightRatio / layerCount;
  const slots: ContainerSlot[] = [];

  layerNumbers.forEach((layerNumber, layerIndex) => {
    const group = [...(grouped.get(layerNumber) ?? [])].sort((left, right) => {
      const leftPlacement = resolveStackPlacement(left);
      const rightPlacement = resolveStackPlacement(right);
      if (leftPlacement.column !== rightPlacement.column) {
        return leftPlacement.column - rightPlacement.column;
      }
      const leftCreatedAt = left.createdAt ?? '';
      const rightCreatedAt = right.createdAt ?? '';
      if (leftCreatedAt !== rightCreatedAt) {
        return leftCreatedAt < rightCreatedAt ? -1 : 1;
      }
      return left.id < right.id ? -1 : left.id > right.id ? 1 : 0;
    });

    const totalUnits = group.reduce(
      (sum, container) => sum + resolveStackPlacement(container).units,
      0,
    );
    let prefixUnits = 0;

    group.forEach((container, column) => {
      const placement = resolveStackPlacement(container);
      slots.push({
        containerId: container.id,
        layer: layerIndex,
        column,
        units: placement.units,
        xRatio: (prefixUnits + placement.units / 2) / totalUnits,
        widthRatio: placement.units / totalUnits,
        layerHeightRatio,
      });
      prefixUnits += placement.units;
    });
  });

  return { slots, layerCount };
}

/** 固定数量预设的层内排布：每个元素表示「第 layer 层放一个 units 占位」。 */
const FIXED_PRESET_PATTERNS: Readonly<
  Record<Exclude<StackPreset, 'side_by_side'>, readonly { layer: number; units: number }[]>
> = {
  one_over_two: [
    { layer: 0, units: 1 },
    { layer: 1, units: 1 },
    { layer: 1, units: 1 },
  ],
  two_over_one: [
    { layer: 0, units: 1 },
    { layer: 0, units: 1 },
    { layer: 1, units: 2 },
  ],
  one_over_four: [
    { layer: 0, units: 1 },
    { layer: 1, units: 1 },
    { layer: 1, units: 1 },
    { layer: 1, units: 1 },
    { layer: 1, units: 1 },
  ],
  two_by_two: [
    { layer: 0, units: 1 },
    { layer: 0, units: 1 },
    { layer: 1, units: 1 },
    { layer: 1, units: 1 },
  ],
};

/**
 * 按预设生成容器叠放坐标。
 *
 * @param containers 参与重排的顶层容器（顺序决定同层列序）。
 * @param preset 预设：并排、1 托 2、2 托 1、1 托 4、2 × 2。
 * @returns 每个容器的新 placement 与软提示；不改变容器数量、内部物品与容量。
 * @remarks 数量不足时按现有容器尽量生成；数量超出时把多余容器按单层并排放置；
 * 两种情况都返回 `STACK_STABILITY` 警告而不是静默丢弃。
 */
export function buildStackPreset(
  containers: readonly StackContainerInput[],
  preset: StackPreset,
): StackPresetResult {
  if (containers.length === 0) {
    return { placements: [], warnings: [] };
  }

  const placements: { containerId: string; placement: StackPlacement }[] = [];
  const warnings: { code: 'STACK_STABILITY'; message: string }[] = [];
  const columnsByLayer = new Map<number, number>();

  const pushPlacement = (index: number, layer: number, units: number): void => {
    const column = columnsByLayer.get(layer) ?? 0;
    columnsByLayer.set(layer, column + 1);
    placements.push({
      containerId: containers[index]!.id,
      placement: { layer, column, units, preset },
    });
  };

  if (preset === 'side_by_side') {
    containers.forEach((_container, index) => {
      pushPlacement(index, 0, 1);
    });
    return { placements, warnings };
  }

  const pattern = FIXED_PRESET_PATTERNS[preset];
  const filled = Math.min(containers.length, pattern.length);
  for (let index = 0; index < filled; index += 1) {
    const slot = pattern[index]!;
    pushPlacement(index, slot.layer, slot.units);
  }

  if (containers.length < pattern.length) {
    warnings.push({
      code: 'STACK_STABILITY',
      message: `收纳盒数量不足以完成预设排布（需要 ${pattern.length} 个，实际 ${containers.length} 个），已按现有数量生成`,
    });
  }
  if (containers.length > pattern.length) {
    for (let index = pattern.length; index < containers.length; index += 1) {
      pushPlacement(index, 0, 1);
    }
    warnings.push({
      code: 'STACK_STABILITY',
      message: `超出预设所需数量（需要 ${pattern.length} 个，实际 ${containers.length} 个），多余收纳盒按并排单层放置`,
    });
  }

  return { placements, warnings };
}
