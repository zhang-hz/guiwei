/**
 * 位置文案与待归位派生。
 *
 * 职责：生成全端一致的中文位置路径（房间 → 柜子 → 格位 → 收纳盒链），
 * 并由物品位置三元组与容器链派生「已归位 / 待归位」状态。
 *
 * 权威文档：`docs/architecture/implementation/data-and-api.md` §7.6（`location.pathText`）、
 * §7.9（搜索结果位置路径）；`docs/architecture/backend/domain-model.md` §5.3（唯一位置与待归位）；
 * 需求：FR-205（位置树与完整路径一致）、FR-203（待归位派生）。
 *
 * 约束：
 * - 待归位是派生结果，不是可写状态字段：无有效放置祖先（无格位且容器链根也无格位）即为待归位；
 * - 路径文案只由服务端共享函数生成，客户端直接展示，不自行拼接；
 * - 纯函数：不读时钟、不随机；路径分隔符固定为 ` · `。
 */
import type { CellKind } from '../enums.js';

/** 格位标签的输入；用于 2D 立面、位置树与路径文案。 */
export interface CellLabelInput {
  /** 格位类型：层板 / 抽屉 / 挂衣区。 */
  readonly kind: CellKind;
  /** 分区序号（从 0 开始）。 */
  readonly sectionIndex: number;
  /** 柜体分区总数；大于 1 时标签带「左区/中区/右区」前缀。 */
  readonly sectionCount: number;
  /** 分区内行序号（从 0 开始）。 */
  readonly rowIndex: number;
  /** 行内格位序号（从 0 开始）。 */
  readonly slotIndex: number;
  /** 该行格位数；大于 1 时层板标签带「左/中/右」后缀。 */
  readonly slotCount: number;
}

/** 位置路径的输入；房间/柜子/格位/容器链由调用方按位置三元组解析后传入。 */
export interface LocationPathInput {
  /** 房间名；未知时为 `null`。 */
  readonly roomName?: string | null;
  /** 柜体名；未知时为 `null`。 */
  readonly cabinetName?: string | null;
  /** 格位标签；位于容器内时由容器链推导的格位标签。 */
  readonly cellLabel?: string | null;
  /** 容器链名称（由外到内，最多两层：顶层容器 + 子容器）。 */
  readonly containerNames?: readonly (string | null)[] | null;
  /** 是否待归位；为 `true` 时路径固定为「待归位」（其余上下文字段不参与展示）。 */
  readonly inbox?: boolean;
}

/** 容器链节点；用于由物品的 `container_id` 推导有效放置祖先。 */
export interface PlacementContainerNode {
  /** 容器 id。 */
  readonly id: string;
  /** 容器所在格位 key；容器本身待归位时为 `null`。 */
  readonly cellKey: string | null;
  /** 父容器 id；顶层容器为 `null`（容器嵌套深度 ≤1）。 */
  readonly parentContainerId: string | null;
}

/** 物品位置派生输入：位置三元组中与派生相关的字段 + 容器链。 */
export interface ItemPlacementInput {
  /** 物品直接所在格位 key；位于容器内时为 `null`。 */
  readonly cellKey: string | null;
  /** 物品所在容器 id；不属于任何容器时为 `null`。 */
  readonly containerId: string | null;
  /** 从直接容器到根的容器链（最多两层）；缺失节点表示无法证明有效祖先。 */
  readonly containerChain: readonly PlacementContainerNode[];
}

/** 待归位派生的放置状态。 */
export type PlacementState = 'placed' | 'inbox';

/** 物品放置派生结果；只读投影，不写回 `items`。 */
export interface ItemPlacement {
  /** `placed` = 存在有效放置祖先；`inbox` = 待归位。 */
  readonly state: PlacementState;
  /** 有效祖先类型：格位、容器链根（落在格位上的容器）或 `null`（待归位）。 */
  readonly anchor: 'cell' | 'root_container' | null;
  /** 推导出的格位 key；直接位于格位时等于输入 `cellKey`，容器内时由容器链根给出。 */
  readonly resolvedCellKey: string | null;
  /** 物品所在容器的嵌套深度：0 = 顶层容器，1 = 子容器，`null` = 不在容器内。 */
  readonly containerDepth: 0 | 1 | null;
}

/** 分区前缀：2/3 个分区用方位词，其余用序号。 */
function sectionPrefix(sectionIndex: number, sectionCount: number): string {
  if (sectionCount <= 1) {
    return '';
  }
  if (sectionCount === 2) {
    return `${sectionIndex === 0 ? '左区' : '右区'} · `;
  }
  if (sectionCount === 3) {
    return `${['左区', '中区', '右区'][sectionIndex] ?? `第 ${sectionIndex + 1} 区`} · `;
  }
  return `第 ${sectionIndex + 1} 区 · `;
}

/** 格位后缀：多格行用左/中/右，超过 3 格用序号。 */
function slotSuffix(slotIndex: number, slotCount: number): string {
  if (slotCount <= 1) {
    return '';
  }
  if (slotCount === 2) {
    return slotIndex === 0 ? ' · 左' : ' · 右';
  }
  if (slotCount === 3) {
    return ` · ${['左', '中', '右'][slotIndex] ?? `第 ${slotIndex + 1} 格`}`;
  }
  return ` · 第 ${slotIndex + 1} 格`;
}

/**
 * 生成格位中文标签。
 *
 * @param input 格位类型、分区/行/格序号与规模。
 * @returns 例如 `第 2 层 · 左`、`抽屉 3`、`挂衣区`；多分区时带「左区 / 中区 / 右区」前缀。
 */
export function formatCellLabel(input: CellLabelInput): string {
  const prefix = sectionPrefix(input.sectionIndex, input.sectionCount);
  if (input.kind === 'drawer') {
    return `${prefix}抽屉 ${input.rowIndex + 1}`;
  }
  if (input.kind === 'hanging') {
    return `${prefix}挂衣区`;
  }
  return `${prefix}第 ${input.rowIndex + 1} 层${slotSuffix(input.slotIndex, input.slotCount)}`;
}

/**
 * 拼接完整位置路径。
 *
 * @param input 房间名、柜体名、格位标签、容器链与待归位标记。
 * @returns 以 ` · ` 连接的非空片段；待归位时固定返回「待归位」。
 * @example `书房 · 抽屉柜 2 · 第 2 层 · 左 · 文件盒`
 */
export function formatLocationPath(input: LocationPathInput): string {
  if (input.inbox === true) {
    return '待归位';
  }
  const parts: string[] = [];
  for (const part of [input.roomName, input.cabinetName, input.cellLabel]) {
    if (part !== null && part !== undefined && part !== '') {
      parts.push(part);
    }
  }
  for (const name of input.containerNames ?? []) {
    if (name !== null && name !== '' && name !== undefined) {
      parts.push(name);
    }
  }
  return parts.join(' · ');
}

/**
 * 由物品位置三元组与容器链派生放置状态。
 *
 * @param input 物品的 `cellKey`、`containerId` 与容器链。
 * @returns `placed`（有效祖先为格位或落在格位上的容器根）或 `inbox`（待归位）；
 * 同时返回推导出的格位 key 与容器深度。
 * @remarks 物品直接位于格位时 `anchor='cell'`；位于容器内时要求容器链根 `cellKey` 非空，
 * 容器链缺失或祖先无格位一律按待归位处理（安全兜底，不臆造位置）。
 */
export function deriveItemPlacement(input: ItemPlacementInput): ItemPlacement {
  if (input.cellKey !== null) {
    return {
      state: 'placed',
      anchor: 'cell',
      resolvedCellKey: input.cellKey,
      containerDepth: null,
    };
  }
  if (input.containerId === null) {
    return { state: 'inbox', anchor: null, resolvedCellKey: null, containerDepth: null };
  }

  const direct = input.containerChain.find((node) => node.id === input.containerId);
  if (!direct) {
    return { state: 'inbox', anchor: null, resolvedCellKey: null, containerDepth: null };
  }

  if (direct.parentContainerId === null) {
    return direct.cellKey === null
      ? { state: 'inbox', anchor: null, resolvedCellKey: null, containerDepth: 0 }
      : {
          state: 'placed',
          anchor: 'root_container',
          resolvedCellKey: direct.cellKey,
          containerDepth: 0,
        };
  }

  const parent = input.containerChain.find((node) => node.id === direct.parentContainerId);
  if (!parent || parent.cellKey === null) {
    return { state: 'inbox', anchor: null, resolvedCellKey: null, containerDepth: 1 };
  }
  return {
    state: 'placed',
    anchor: 'root_container',
    resolvedCellKey: parent.cellKey,
    containerDepth: 1,
  };
}
