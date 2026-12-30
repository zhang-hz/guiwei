/**
 * 柜体 3D 指针命中（纯几何）。
 *
 * 职责：把一条相机射线解析为「物品 / 收纳盒 / 格位 / 遮挡 / 空白」目标。物品按实际渲染位置
 * 与渲染侧量出的包围盒（副本错位与角度、抽屉抽开前移、`ItemRenderBounds * scale`）构造 OBB，
 * 缺省才回退 `visualSizeCmOf(item) * scale`；收纳盒按 `node.base`（X/Z 中心、Y 底面）与
 * `node.dims` 构造盒体，并随所在抽屉按同一偏移前移；格位按射线与柜体前表面
 * `z = layout.D / 2` 的交点判断。
 *
 * 边界：只做指针事件时的一次性求交，不做逐帧 raycast，也不读取 React / three 运行时状态；
 * 遮挡只近似柜门、柜体顶/底/侧/背板与抽屉面板，层板、隔板与容器盒壁不参与遮挡。
 * 关闭的收纳盒与关闭的抽屉内物品按可见性规则过滤；关闭的抽屉内收纳盒由抽屉面板遮挡。
 */
import type { Cabinet } from "../../data/model";
import type { BuiltScene, ContainerNode, ScenePlacement } from "./buildScene";
import {
  drawerOffsetZForCell,
  isContainerVisible,
  isDrawerOpen,
  isItemVisible,
  itemCopyOffset,
  itemCopyRotationY,
  visualSizeCmOf,
} from "./buildScene";
import type { CabinetLayout, LayoutCell } from "./layout";

/** 三维点 / 向量（cm，柜体坐标系：Y 向上，+Z 朝向用户）。 */
export type SceneVec3 = readonly [number, number, number];

/**
 * 归一化前的世界空间射线。
 *
 * `direction` 会由 `pickScene` 内部归一化，调用方无需保证单位长度；`origin` 为相机位置。
 */
export interface ScenePickRay {
  /** 射线起点（世界坐标，cm）。 */
  readonly origin: SceneVec3;
  /** 射线方向（世界坐标）。 */
  readonly direction: SceneVec3;
}

/**
 * 物品实际渲染包围盒（物品局部坐标，cm，未乘 `placement.scale`）。
 *
 * 由 `ItemMesh` 从已渲染的 Clay 几何量出：兜底占位 IR、绑定模型加载中/失败回退、
 * 绑定模型就绪三种状态都反映「此刻真正画出来的几何」，避免命中体与可见轮廓分离。
 */
export interface ItemRenderBounds {
  /** 物品局部轴上的包围盒尺寸（cm）。 */
  readonly size: SceneVec3;
  /** 物品局部坐标系中的包围盒中心（cm，相对物品组原点）。 */
  readonly center: SceneVec3;
}

/** 拾取输入：与场景渲染使用同一份布局、构建结果与开合状态。 */
export interface ScenePickInput {
  /** 当前柜体布局（格位矩形与柜体尺寸）。 */
  readonly layout: CabinetLayout;
  /** `buildScene` 的输出（直接物品、容器内物品、容器节点）。 */
  readonly built: Pick<BuiltScene, "direct" | "contained" | "containers" | "nodeById">;
  /** 柜门类型。 */
  readonly doors: Cabinet["structure"]["doors"];
  /** 柜门是否打开（与渲染使用同一个开关）。 */
  readonly doorsOpen: boolean;
  /** 手动抽开的抽屉格 key。 */
  readonly openDrawerKey: string | null;
  /** 找物焦点所在格；焦点为抽屉时与 `openDrawerKey` 等效。 */
  readonly focusCell: LayoutCell | null;
  /** 盖子打开的收纳盒 id（含祖先链）。 */
  readonly openContainerIds: readonly string[];
  /** 物品实际渲染包围盒（按物品 id）；缺省时回退 `visualSizeCmOf(item)`。 */
  readonly itemRenderBounds?: ReadonlyMap<string, ItemRenderBounds>;
  /** 指针射线。 */
  readonly ray: ScenePickRay;
}

/** 物品命中结果。 */
export interface ItemPickTarget {
  /** 目标类别。 */
  readonly kind: "item";
  /** 物品 id。 */
  readonly itemId: string;
  /** 命中的副本序号（与 ItemMesh 的 `copyIndex` 一致）。 */
  readonly copyIndex: number;
  /** 命中的场景放置记录。 */
  readonly placement: ScenePlacement;
  /** 所在格 key。 */
  readonly cellKey: string;
  /** 所在收纳盒 id；直接放在格位时为 null。 */
  readonly containerId: string | null;
  /** 交点沿射线的距离（cm）。 */
  readonly distance: number;
}

/** 收纳盒命中结果。 */
export interface ContainerPickTarget {
  /** 目标类别。 */
  readonly kind: "container";
  /** 收纳盒 id。 */
  readonly containerId: string;
  /** 命中的容器节点。 */
  readonly node: ContainerNode;
  /** 所在格 key。 */
  readonly cellKey: string;
  /** 交点沿射线的距离（cm）。 */
  readonly distance: number;
}

/** 格位命中结果。 */
export interface CellPickTarget {
  /** 目标类别。 */
  readonly kind: "cell";
  /** 格位 key。 */
  readonly cellKey: string;
  /** 命中的格位布局。 */
  readonly cell: LayoutCell;
  /** 交点沿射线的距离（cm）。 */
  readonly distance: number;
}

/** 射线被柜体结构挡住的原因。 */
export type PickBlockReason = "door" | "shell";

/**
 * 命中到不可交互柜体表面（门、侧板、顶底板、抽屉所在位置之外的柜体面）。
 * 调用方应吞掉事件，保持当前选中状态，不得把它当作「点击空白」清空。
 */
export interface BlockedPickTarget {
  /** 目标类别。 */
  readonly kind: "blocked";
  /** 遮挡来源。 */
  readonly reason: PickBlockReason;
  /** 遮挡面沿射线的距离（cm）；无法确定时为 null。 */
  readonly distance: number | null;
}

/** 没有命中任何可交互或遮挡对象（点击空白）。 */
export interface EmptyPickTarget {
  /** 目标类别。 */
  readonly kind: "empty";
}

/** 一次命中的解析结果。 */
export type ScenePickTarget =
  | ItemPickTarget
  | ContainerPickTarget
  | CellPickTarget
  | BlockedPickTarget
  | EmptyPickTarget;

/** 可响应点击 / 悬停高亮的目标。 */
export type ActionablePickTarget = ItemPickTarget | ContainerPickTarget | CellPickTarget;

/** 轴对齐盒体（由中心与半尺寸描述）。 */
interface Box3 {
  readonly center: SceneVec3;
  readonly half: SceneVec3;
  /** 绕 Y 轴的旋转角度（弧度）；格位盒与容器盒为 0。 */
  readonly rotationY: number;
}

/** 参与遮挡判断的表面命中。 */
interface OccluderHit {
  readonly t: number;
  readonly kind: "door" | "shell" | "drawer";
  readonly cellKey?: string;
}

const EPSILON = 1e-6;

/** 归一化射线方向；零向量返回 null。 */
function normalize(direction: SceneVec3): SceneVec3 | null {
  const length = Math.hypot(direction[0], direction[1], direction[2]);
  if (length < EPSILON) return null;
  return [direction[0] / length, direction[1] / length, direction[2] / length];
}

/** 绕 Y 轴逆变换向量：世界坐标 → 盒体局部坐标。 */
function inverseRotateY(vector: SceneVec3, rotationY: number): [number, number, number] {
  const cos = Math.cos(rotationY);
  const sin = Math.sin(rotationY);
  const [x, y, z] = vector;
  return [cos * x - sin * z, y, sin * x + cos * z];
}

/** 绕 Y 轴正变换向量：局部坐标 → 世界坐标。 */
function rotateY(vector: SceneVec3, rotationY: number): [number, number, number] {
  const cos = Math.cos(rotationY);
  const sin = Math.sin(rotationY);
  const [x, y, z] = vector;
  return [cos * x + sin * z, y, -sin * x + cos * z];
}

/**
 * 射线与轴对齐盒求交（slab 法）。
 *
 * @returns 最近的非负交点距离；无交点或只在射线反方向相交时返回 null。
 */
function rayAxisAlignedBox(
  origin: SceneVec3,
  direction: SceneVec3,
  min: SceneVec3,
  max: SceneVec3,
): number | null {
  let tMin = -Infinity;
  let tMax = Infinity;
  for (let axis = 0; axis < 3; axis += 1) {
    const o = origin[axis];
    const d = direction[axis];
    if (d === undefined || o === undefined) continue;
    const low = min[axis] ?? 0;
    const high = max[axis] ?? 0;
    if (Math.abs(d) < EPSILON) {
      if (o < low || o > high) return null;
      continue;
    }
    let t1 = (low - o) / d;
    let t2 = (high - o) / d;
    if (t1 > t2) [t1, t2] = [t2, t1];
    if (t1 > tMin) tMin = t1;
    if (t2 < tMax) tMax = t2;
    if (tMin > tMax) return null;
  }
  if (tMax < 0) return null;
  return tMin > 0 ? tMin : 0;
}

/**
 * 射线与绕 Y 轴旋转的盒体求交。
 *
 * @returns 最近交点距离；无交点返回 null。
 */
function rayBox(origin: SceneVec3, direction: SceneVec3, box: Box3): number | null {
  const localOrigin = inverseRotateY(
    [origin[0] - box.center[0], origin[1] - box.center[1], origin[2] - box.center[2]],
    box.rotationY,
  );
  const localDirection = inverseRotateY(direction, box.rotationY);
  return rayAxisAlignedBox(
    localOrigin,
    localDirection,
    [-box.half[0], -box.half[1], -box.half[2]],
    [box.half[0], box.half[1], box.half[2]],
  );
}

/** 射线与平面 z = zPlane 求交，只接受相机前方的交点。 */
function intersectFrontPlane(
  origin: SceneVec3,
  direction: SceneVec3,
  zPlane: number,
): number | null {
  if (Math.abs(direction[2]) < EPSILON) return null;
  const t = (zPlane - origin[2]) / direction[2];
  return t > 0 ? t : null;
}

/** 射线与构造出的盒体列表求最近命中（用于遮挡面）。 */
function nearestBoxHit(
  origin: SceneVec3,
  direction: SceneVec3,
  boxes: readonly Box3[],
): number | null {
  let nearest: number | null = null;
  for (const box of boxes) {
    const t = rayBox(origin, direction, box);
    if (t === null) continue;
    if (nearest === null || t < nearest) nearest = t;
  }
  return nearest;
}

/** 柜体结构板（侧板、顶板、底板、背板）。 */
function shellBoxes(layout: CabinetLayout): Box3[] {
  const { W, H, D, innerW, innerH, baseY } = layout;
  const pad = (W - innerW) / 2;
  const base = (H - innerH) / 2;
  return [
    { center: [-W / 2 + pad / 2, H / 2, 0], half: [pad / 2, H / 2, D / 2], rotationY: 0 },
    { center: [W / 2 - pad / 2, H / 2, 0], half: [pad / 2, H / 2, D / 2], rotationY: 0 },
    { center: [0, H - base / 2, 0], half: [W / 2, base / 2, D / 2], rotationY: 0 },
    { center: [0, base / 2, 0], half: [W / 2, base / 2, D / 2], rotationY: 0 },
    {
      center: [0, baseY + innerH / 2, -D / 2 + 0.8],
      half: [(innerW + 1) / 2, (innerH + 2) / 2, 0.6],
      rotationY: 0,
    },
  ];
}

/** 柜门盒体（按当前开合状态的目标角度近似，不跟随阻尼动画中的临时角度）。 */
function doorBoxes(
  layout: CabinetLayout,
  doors: Cabinet["structure"]["doors"],
  doorsOpen: boolean,
): Box3[] {
  if (doors === "none") return [];
  const { innerW, innerH, baseY, D } = layout;
  const doorH = innerH - 0.1;
  if (doors === "hinged") {
    const doorW = innerW / 2 - 0.1;
    const angle = doorsOpen ? (98 * Math.PI) / 180 : 0;
    const pivotZ = D / 2 - 0.4;
    const leftPivot: SceneVec3 = [-innerW / 2 + 0.1, baseY + doorH / 2, pivotZ];
    const rightPivot: SceneVec3 = [innerW / 2 - 0.1, baseY + doorH / 2, pivotZ];
    const leftShift = rotateY([doorW / 2, 0, 0], -angle);
    const rightShift = rotateY([-doorW / 2, 0, 0], angle);
    return [
      {
        center: [
          leftPivot[0] + leftShift[0],
          leftPivot[1] + leftShift[1],
          leftPivot[2] + leftShift[2],
        ],
        half: [doorW / 2, doorH / 2, 0.5],
        rotationY: -angle,
      },
      {
        center: [
          rightPivot[0] + rightShift[0],
          rightPivot[1] + rightShift[1],
          rightPivot[2] + rightShift[2],
        ],
        half: [doorW / 2, doorH / 2, 0.5],
        rotationY: angle,
      },
    ];
  }
  const panelW = innerW * 0.56;
  const fixedCenter: SceneVec3 = [-innerW * 0.24, baseY + doorH / 2, D / 2 - 0.2];
  const movingCenterX =
    (doorsOpen ? -innerW * 0.24 : innerW * 0.24) + innerW * 0.24;
  return [
    { center: fixedCenter, half: [panelW / 2, doorH / 2, 0.4], rotationY: 0 },
    {
      center: [movingCenterX, baseY + doorH / 2, D / 2 + 0.2],
      half: [panelW / 2, doorH / 2, 0.4],
      rotationY: 0,
    },
  ];
}

/** 抽屉面板盒体与所属格。 */
function drawerFrontBoxes(
  layout: CabinetLayout,
  openDrawerKey: string | null,
  focusCellKey: string | null,
): { cell: LayoutCell; box: Box3 }[] {
  return layout.cells
    .filter((cell) => cell.kind === "drawer")
    .map((cell) => {
      const offsetZ = drawerOffsetZForCell(cell, layout, openDrawerKey, focusCellKey);
      return {
        cell,
        box: {
          center: [cell.cx, cell.cy, layout.D / 2 - 1 + offsetZ],
          half: [Math.max(0.1, (cell.cw - 0.8) / 2), (cell.ch * 0.9) / 2, 0.65],
          rotationY: 0,
        },
      };
    });
}

/** 收集本次射线命中的遮挡面（门、结构板、抽屉面板）。 */
function occluderHits(
  origin: SceneVec3,
  direction: SceneVec3,
  layout: CabinetLayout,
  doors: Cabinet["structure"]["doors"],
  doorsOpen: boolean,
  openDrawerKey: string | null,
  focusCellKey: string | null,
): OccluderHit[] {
  const hits: OccluderHit[] = [];
  const shellT = nearestBoxHit(origin, direction, shellBoxes(layout));
  if (shellT !== null) hits.push({ t: shellT, kind: "shell" });
  const doorT = nearestBoxHit(origin, direction, doorBoxes(layout, doors, doorsOpen));
  if (doorT !== null) hits.push({ t: doorT, kind: "door" });
  for (const { cell, box } of drawerFrontBoxes(layout, openDrawerKey, focusCellKey)) {
    const t = rayBox(origin, direction, box);
    if (t !== null) hits.push({ t, kind: "drawer", cellKey: cell.key });
  }
  hits.sort((a, b) => a.t - b.t);
  return hits;
}

/**
 * 某个物品 / 收纳盒候选点是否被更近的遮挡面挡住。
 *
 * @param hits 本次射线的遮挡命中（已按距离排序）
 * @param distance 候选点沿射线的距离
 * @param ignoreDrawerCellKey 该候选所属抽屉处于抽开状态时，忽略其自身面板（物品随抽屉前移）
 */
function isOccluded(
  hits: readonly OccluderHit[],
  distance: number,
  ignoreDrawerCellKey: string | null,
): boolean {
  for (const hit of hits) {
    if (hit.t >= distance - 1e-4) continue;
    if (hit.kind === "drawer") {
      if (ignoreDrawerCellKey !== null && hit.cellKey === ignoreDrawerCellKey) continue;
    }
    return true;
  }
  return false;
}

/** 物品当前是否可见可点（关闭的容器 / 关闭的抽屉内物品不可命中）。 */
function isPlacementPickable(
  placement: ScenePlacement,
  input: ScenePickInput,
): boolean {
  if (placement.containerId && !isItemVisible(placement, [...input.openContainerIds], input.built.nodeById)) {
    return false;
  }
  const focusCellKey = input.focusCell?.key ?? null;
  if (placement.cell.kind === "drawer" && !isDrawerOpen(placement.cell, input.openDrawerKey, focusCellKey)) {
    return false;
  }
  return true;
}

/**
 * 物品副本的命中盒（实际渲染位置 + 渲染几何包围盒 × 缩放）。
 *
 * `bounds` 来自渲染侧量出的包围盒；缺省（尚未测量到渲染几何）时回退 `visualSizeCmOf`
 * 并按底面落地的旧约定构造，避免首帧前出现无法命中的空窗。
 */
function itemBox(
  placement: ScenePlacement,
  copyIndex: number,
  drawerOffsetZ: number,
  bounds: ItemRenderBounds | undefined,
): Box3 {
  const offset = itemCopyOffset(copyIndex);
  const rotationY = itemCopyRotationY(placement.item.rotationY, copyIndex);
  const scale = placement.scale;
  if (bounds) {
    const localCenter: SceneVec3 = [
      bounds.center[0] * scale,
      bounds.center[1] * scale,
      bounds.center[2] * scale,
    ];
    const rotatedCenter = rotateY(localCenter, rotationY);
    return {
      center: [
        placement.position[0] + offset[0] + rotatedCenter[0],
        placement.position[1] + offset[1] + rotatedCenter[1],
        placement.position[2] + drawerOffsetZ + offset[2] + rotatedCenter[2],
      ],
      half: [
        (bounds.size[0] * scale) / 2,
        (bounds.size[1] * scale) / 2,
        (bounds.size[2] * scale) / 2,
      ],
      rotationY,
    };
  }
  const visual = visualSizeCmOf(placement.item);
  const height = visual[1] * scale;
  return {
    center: [
      placement.position[0] + offset[0],
      placement.position[1] + offset[1] + height / 2,
      placement.position[2] + drawerOffsetZ + offset[2],
    ],
    half: [
      (visual[0] * scale) / 2,
      height / 2,
      (visual[2] * scale) / 2,
    ],
    rotationY,
  };
}

/** 在可见物品中找最近命中。 */
function pickItem(
  input: ScenePickInput,
  origin: SceneVec3,
  direction: SceneVec3,
  hits: readonly OccluderHit[],
): ItemPickTarget | null {
  const focusCellKey = input.focusCell?.key ?? null;
  let best: { target: ItemPickTarget; t: number } | null = null;
  const placements = [...input.built.direct, ...input.built.contained];
  const renderBounds = input.itemRenderBounds;
  for (const placement of placements) {
    if (!isPlacementPickable(placement, input)) continue;
    const drawerOpen = isDrawerOpen(placement.cell, input.openDrawerKey, focusCellKey);
    const drawerOffsetZ = drawerOffsetZForCell(
      placement.cell,
      input.layout,
      input.openDrawerKey,
      focusCellKey,
    );
    const bounds = renderBounds?.get(placement.item.id);
    for (let copyIndex = 0; copyIndex < placement.copies; copyIndex += 1) {
      const box = itemBox(placement, copyIndex, drawerOffsetZ, bounds);
      const t = rayBox(origin, direction, box);
      if (t === null) continue;
      if (isOccluded(hits, t, drawerOpen ? placement.cell.key : null)) continue;
      if (best !== null && t >= best.t) continue;
      best = {
        t,
        target: {
          kind: "item",
          itemId: placement.item.id,
          copyIndex,
          placement,
          cellKey: placement.cell.key,
          containerId: placement.containerId ?? null,
          distance: t,
        },
      };
    }
  }
  return best?.target ?? null;
}

/** 在可见收纳盒中找最近命中。 */
function pickContainer(
  input: ScenePickInput,
  origin: SceneVec3,
  direction: SceneVec3,
  hits: readonly OccluderHit[],
): ContainerPickTarget | null {
  const focusCellKey = input.focusCell?.key ?? null;
  let best: { target: ContainerPickTarget; t: number } | null = null;
  for (const node of input.built.containers) {
    if (!isContainerVisible(node, [...input.openContainerIds], input.built.nodeById)) continue;
    const [w, h, d] = node.dims;
    // 抽屉抽开时，抽屉内收纳盒与物品一起前移；顶层盒与嵌套盒都以 node.cell 决定偏移。
    const drawerOffsetZ = drawerOffsetZForCell(
      node.cell,
      input.layout,
      input.openDrawerKey,
      focusCellKey,
    );
    const box: Box3 = {
      // `node.base` 是容器在 X/Z 上的中心、Y 上的底面：盒子在 X/Z 居中、自底面向上生长。
      center: [node.base[0], node.base[1] + h / 2, node.base[2] + drawerOffsetZ],
      half: [w / 2, h / 2, d / 2],
      rotationY: 0,
    };
    const t = rayBox(origin, direction, box);
    if (t === null) continue;
    const ownDrawerOpen =
      node.cell.kind === "drawer" &&
      isDrawerOpen(node.cell, input.openDrawerKey, focusCellKey);
    if (isOccluded(hits, t, ownDrawerOpen ? node.cell.key : null)) continue;
    if (best !== null && t >= best.t) continue;
    best = {
      t,
      target: {
        kind: "container",
        containerId: node.container.id,
        node,
        cellKey: node.cell.key,
        distance: t,
      },
    };
  }
  return best?.target ?? null;
}

/** 依次取「门 / 结构板 / 抽屉面板 / 前表面格位」中最近的表面。 */
function pickCellSurface(
  input: ScenePickInput,
  origin: SceneVec3,
  direction: SceneVec3,
  hits: readonly OccluderHit[],
  frontT: number | null,
): ScenePickTarget {
  const frontPoint =
    frontT === null
      ? null
      : ([
          origin[0] + direction[0] * frontT,
          origin[1] + direction[1] * frontT,
          origin[2] + direction[2] * frontT,
        ] as const);

  // 抽屉面板：点击面板本身仍选中该抽屉格；抽出的面板挡住其后方的格位，避免视差错选。
  let drawerCandidate: { cell: LayoutCell; t: number } | null = null;
  for (const hit of hits) {
    if (hit.kind !== "drawer" || hit.cellKey === undefined) continue;
    const cell = input.layout.cellByKey.get(hit.cellKey);
    if (!cell) continue;
    if (drawerCandidate === null || hit.t < drawerCandidate.t) {
      drawerCandidate = { cell, t: hit.t };
    }
  }

  const surfaceCandidates: {
    kind: "door" | "shell" | "drawer" | "plane";
    t: number;
  }[] = [];
  for (const hit of hits) {
    if (hit.kind === "door" || hit.kind === "shell") {
      surfaceCandidates.push({ kind: hit.kind, t: hit.t });
    }
  }
  if (drawerCandidate) surfaceCandidates.push({ kind: "drawer", t: drawerCandidate.t });
  if (frontT !== null) surfaceCandidates.push({ kind: "plane", t: frontT });
  surfaceCandidates.sort((a, b) => a.t - b.t);

  for (const candidate of surfaceCandidates) {
    if (candidate.kind === "door" || candidate.kind === "shell") {
      return { kind: "blocked", reason: candidate.kind, distance: candidate.t };
    }
    if (candidate.kind === "drawer" && drawerCandidate) {
      return {
        kind: "cell",
        cellKey: drawerCandidate.cell.key,
        cell: drawerCandidate.cell,
        distance: drawerCandidate.t,
      };
    }
    if (candidate.kind === "plane" && frontPoint) {
      const cell = input.layout.cells.find(
        (entry) =>
          Math.abs(frontPoint[0] - entry.cx) <= entry.cw / 2 &&
          Math.abs(frontPoint[1] - entry.cy) <= entry.ch / 2,
      );
      if (cell) {
        return { kind: "cell", cellKey: cell.key, cell, distance: candidate.t };
      }
      const insideCabinet =
        Math.abs(frontPoint[0]) <= input.layout.W / 2 &&
        frontPoint[1] >= 0 &&
        frontPoint[1] <= input.layout.H;
      if (insideCabinet) {
        return { kind: "blocked", reason: "shell", distance: candidate.t };
      }
      return { kind: "empty" };
    }
  }
  return { kind: "empty" };
}

/**
 * 解析一条相机射线命中的目标。
 *
 * 优先级：可见物品（直接物品、打开容器内物品、打开 / 焦点抽屉内物品）→ 收纳盒 → 格位 → 空白。
 * 关闭的收纳盒与抽屉内物品先按可见性过滤，再参与命中；柜门、结构板与抽屉面板按距离遮挡
 * 物品 / 收纳盒，遮挡时不会穿透选中背后的目标。
 *
 * @param input 场景数据、开合状态与射线
 * @returns 目标；没有任何命中时返回 `{ kind: "empty" }`（调用方据此清空选中）
 */
export function pickScene(input: ScenePickInput): ScenePickTarget {
  const direction = normalize(input.ray.direction);
  if (direction === null) return { kind: "empty" };
  const origin = input.ray.origin;
  const focusCellKey = input.focusCell?.key ?? null;
  const hits = occluderHits(
    origin,
    direction,
    input.layout,
    input.doors,
    input.doorsOpen,
    input.openDrawerKey,
    focusCellKey,
  );

  const item = pickItem(input, origin, direction, hits);
  if (item) return item;
  const container = pickContainer(input, origin, direction, hits);
  if (container) return container;

  const frontT = intersectFrontPlane(origin, direction, input.layout.D / 2);
  return pickCellSurface(input, origin, direction, hits, frontT);
}

/**
 * 目标是否可交互（可高亮 / 可触发选择）。
 *
 * @param target 命中结果
 * @returns 物品、收纳盒或格位时为 true；遮挡与空白为 false
 */
export function isActionablePickTarget(target: ScenePickTarget): target is ActionablePickTarget {
  return target.kind === "item" || target.kind === "container" || target.kind === "cell";
}

/**
 * 目标的稳定比较键（用于判断指针移动前后是否仍是同一目标，避免每帧重设高亮状态）。
 *
 * @param target 命中结果
 * @returns 唯一标识该目标的字符串
 */
export function pickTargetKey(target: ScenePickTarget): string {
  switch (target.kind) {
    case "item":
      return `item:${target.itemId}:${target.copyIndex}:${target.cellKey}:${target.containerId ?? ""}`;
    case "container":
      return `container:${target.containerId}`;
    case "cell":
      return `cell:${target.cellKey}`;
    case "blocked":
      return `blocked:${target.reason}`;
    default:
      return "empty";
  }
}
