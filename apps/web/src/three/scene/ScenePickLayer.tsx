/**
 * 柜体 3D 指针拾取层：把 DOM 指针事件转换为场景命中、动作回调与目标高亮。
 *
 * 职责：在 Canvas 的 DOM 元素上监听 pointer 事件，按相机射线调用纯几何 `pickScene`；
 * 鼠标悬停与主键 / 触屏按下时高亮将命中的物品、收纳盒或格位（物品 / 收纳盒用细轮廓，
 * 格位沿用 `CellFrame` 样式）。物品命中与轮廓共用 `ItemMesh` 量出的 `ItemRenderBounds`；
 * 不持有点击代理网格，也不做逐帧 raycast。
 *
 * 边界：不参与渲染组合与合批（高亮轮廓为透明线框，不进入合并组）；不处理 Sheet 内的
 * 交互，也不读取业务状态——所有选择动作都通过回调交给页面层。
 * 依赖方向：只看场景纯数据（buildScene / layout / pick）与 R3F 共享门面；不得反向依赖
 * 页面状态或写操作模块。
 *
 * 关键不变量：按下与抬起的命中目标必须一致且位移不超过 8px 才触发动作；遮挡 / 空白目标
 * 不显示高亮，空白点击仍以 `onSelectCell(null)` 表达清空选中，遮挡点击不改变选中。
 */
import * as Lib from "./shared";
import type { BuiltScene, ContainerNode, ScenePlacement } from "./buildScene";
import { drawerOffsetZForCell, itemCopyOffset, itemCopyRotationY, visualSizeCmOf } from "./buildScene";
import type { CabinetLayout, LayoutCell } from "./layout";
import {
  isActionablePickTarget,
  pickScene,
  pickTargetKey,
  type ActionablePickTarget,
  type ItemRenderBounds,
  type ScenePickInput,
  type ScenePickTarget,
} from "./pick";
import { CellFrame } from "./CellFrame";

/** 按下与抬起之间允许的最大位移（CSS px）；超过即按拖拽（旋转柜体）处理。 */
const CLICK_TOLERANCE_PX = 8;
/** 触屏抬起后保留按下高亮的时长（ms），保证快速点按也有可见反馈。 */
const TOUCH_FEEDBACK_MS = 160;
/** 物品 / 收纳盒细轮廓相对包围盒的扩张量（cm），避免与表面重合产生闪烁。 */
const OUTLINE_PADDING = 0.3;

/** 指针拾取层属性。 */
export interface ScenePickLayerProps {
  /** 当前柜体布局。 */
  readonly layout: CabinetLayout;
  /** 当前场景构建结果。 */
  readonly built: BuiltScene;
  /** 柜门类型。 */
  readonly doors: Lib.Cabinet["structure"]["doors"];
  /** 柜门是否打开。 */
  readonly doorsOpen: boolean;
  /** 手动抽开的抽屉格 key。 */
  readonly openDrawerKey: string | null;
  /** 找物焦点所在格。 */
  readonly focusCell: LayoutCell | null;
  /** 打开的收纳盒 id。 */
  readonly openContainerIds: string[];
  /** 物品实际渲染包围盒（由 ItemMesh 量出），用于命中与高亮轮廓。 */
  readonly itemRenderBounds: ReadonlyMap<string, ItemRenderBounds>;
  /** 当前配色（轮廓颜色取 glow）。 */
  readonly palette: Lib.ScenePalette;
  /** 当前选中的格位 key（用于避免重复高亮）。 */
  readonly selectedCellKey: string | null;
  /** 截图 / 静帧模式。 */
  readonly still: boolean;
  /** 减少动态。 */
  readonly instant: boolean;
  /** 点击格位（null 表示点击空白清空）。 */
  readonly onSelectCell: (key: string | null) => void;
  /** 点击物品。 */
  readonly onSelectItem: (id: string) => void;
  /** 点击收纳盒。 */
  readonly onToggleContainer: (id: string) => void;
}

/** 细线包围盒轮廓（透明线框，不参与合批）。 */
function BoxOutline({
  center,
  size,
  rotationY,
  color,
  opacity,
}: {
  center: readonly [number, number, number];
  size: readonly [number, number, number];
  rotationY: number;
  color: string;
  opacity: number;
}) {
  const edges = Lib.useMemo(() => {
    const box = new Lib.THREE.BoxGeometry(size[0], size[1], size[2]);
    const outline = new Lib.THREE.EdgesGeometry(box);
    box.dispose();
    return outline;
  }, [size[0], size[1], size[2]]);
  Lib.useEffect(() => () => edges.dispose(), [edges]);
  return (
    <lineSegments position={[center[0], center[1], center[2]]} rotation={[0, rotationY, 0]} geometry={edges}>
      <lineBasicMaterial color={color} transparent opacity={opacity} depthWrite={false} toneMapped={false} />
    </lineSegments>
  );
}

/** 物品命中高亮：按与 ItemMesh 相同的副本偏移、朝向与抽屉前移画出细轮廓。 */
function ItemHighlight({
  placement,
  copyIndex,
  drawerOffsetZ,
  bounds,
  color,
  opacity,
}: {
  placement: ScenePlacement;
  copyIndex: number;
  drawerOffsetZ: number;
  bounds?: ItemRenderBounds;
  color: string;
  opacity: number;
}) {
  const offset = itemCopyOffset(copyIndex);
  const rotationY = itemCopyRotationY(placement.item.rotationY, copyIndex);
  if (bounds) {
    const scale = placement.scale;
    const cos = Math.cos(rotationY);
    const sin = Math.sin(rotationY);
    const localX = bounds.center[0] * scale;
    const localY = bounds.center[1] * scale;
    const localZ = bounds.center[2] * scale;
    return (
      <BoxOutline
        center={[
          placement.position[0] + offset[0] + cos * localX + sin * localZ,
          placement.position[1] + offset[1] + localY,
          placement.position[2] + drawerOffsetZ + offset[2] - sin * localX + cos * localZ,
        ]}
        size={[
          bounds.size[0] * scale + OUTLINE_PADDING,
          bounds.size[1] * scale + OUTLINE_PADDING,
          bounds.size[2] * scale + OUTLINE_PADDING,
        ]}
        rotationY={rotationY}
        color={color}
        opacity={opacity}
      />
    );
  }
  const visual = visualSizeCmOf(placement.item);
  const width = visual[0] * placement.scale + OUTLINE_PADDING;
  const height = visual[1] * placement.scale + OUTLINE_PADDING;
  const depth = visual[2] * placement.scale + OUTLINE_PADDING;
  return (
    <BoxOutline
      center={[
        placement.position[0] + offset[0],
        placement.position[1] + offset[1] + height / 2,
        placement.position[2] + drawerOffsetZ + offset[2],
      ]}
      size={[width, height, depth]}
      rotationY={rotationY}
      color={color}
      opacity={opacity}
    />
  );
}

/** 收纳盒命中高亮：按 `node.base` / `node.dims` 的盒体画细轮廓。 */
function ContainerHighlight({
  node,
  drawerOffsetZ,
  color,
  opacity,
}: {
  node: ContainerNode;
  drawerOffsetZ: number;
  color: string;
  opacity: number;
}) {
  const [w, h, d] = node.dims;
  return (
    <BoxOutline
      center={[node.base[0], node.base[1] + h / 2, node.base[2] + drawerOffsetZ]}
      size={[w + OUTLINE_PADDING, h + OUTLINE_PADDING, d + OUTLINE_PADDING]}
      rotationY={0}
      color={color}
      opacity={opacity}
    />
  );
}

/** 判断两个目标是否表示同一个可交互对象（不比较距离与对象引用）。 */
function sameTarget(a: ActionablePickTarget | null, b: ActionablePickTarget | null): boolean {
  if (a === b) return true;
  if (a === null || b === null) return false;
  return pickTargetKey(a) === pickTargetKey(b);
}

/**
 * 柜体 3D 指针拾取与目标高亮。
 *
 * @param props 场景数据、开合状态、配色与选择回调
 * @returns 当前悬停 / 按下目标的高亮元素；无目标时为 null
 */
export function ScenePickLayer({
  layout,
  built,
  doors,
  doorsOpen,
  openDrawerKey,
  focusCell,
  openContainerIds,
  itemRenderBounds,
  palette,
  selectedCellKey,
  still,
  instant,
  onSelectCell,
  onSelectItem,
  onToggleContainer,
}: ScenePickLayerProps) {
  const camera = Lib.useThree((state) => state.camera);
  const gl = Lib.useThree((state) => state.gl);
  const invalidate = Lib.useThree((state) => state.invalidate);
  const sceneRef = Lib.useRef<Omit<ScenePickInput, "ray"> | null>(null);
  sceneRef.current = {
    layout,
    built,
    doors,
    doorsOpen,
    openDrawerKey,
    focusCell,
    openContainerIds,
    itemRenderBounds,
  };
  const callbacksRef = Lib.useRef({ onSelectCell, onSelectItem, onToggleContainer });
  callbacksRef.current = { onSelectCell, onSelectItem, onToggleContainer };

  const [hover, setHover] = Lib.useState<ActionablePickTarget | null>(null);
  const [pressed, setPressed] = Lib.useState<ActionablePickTarget | null>(null);
  const hoverRef = Lib.useRef<ActionablePickTarget | null>(null);
  const pressedRef = Lib.useRef<ActionablePickTarget | null>(null);
  const touchTimer = Lib.useRef<number | null>(null);

  const applyHover = (next: ActionablePickTarget | null) => {
    if (sameTarget(hoverRef.current, next)) return;
    hoverRef.current = next;
    setHover(next);
    invalidate();
  };
  const applyPressed = (next: ActionablePickTarget | null) => {
    if (sameTarget(pressedRef.current, next)) return;
    pressedRef.current = next;
    setPressed(next);
    invalidate();
  };

  // 场景数据、开合状态变化后，旧目标可能已经不存在；清空高亮避免指向过期几何。
  Lib.useEffect(() => {
    hoverRef.current = null;
    pressedRef.current = null;
    setHover(null);
    setPressed(null);
    invalidate();
  }, [built, layout, doors, doorsOpen, openDrawerKey, openContainerIds, focusCell, invalidate]);

  Lib.useEffect(() => {
    const dom = gl.domElement;
    const raycaster = new Lib.THREE.Raycaster();
    const pointer = new Lib.THREE.Vector2();
    let press: {
      pointerId: number;
      x: number;
      y: number;
      targetKey: string;
      target: ActionablePickTarget | null;
      moved: boolean;
    } | null = null;

    const clearTouchTimer = () => {
      if (touchTimer.current !== null) {
        window.clearTimeout(touchTimer.current);
        touchTimer.current = null;
      }
    };

    const pickAt = (event: PointerEvent): ScenePickTarget => {
      const state = sceneRef.current;
      if (!state) return { kind: "empty" };
      const rect = dom.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return { kind: "empty" };
      pointer.set(
        ((event.clientX - rect.left) / rect.width) * 2 - 1,
        -((event.clientY - rect.top) / rect.height) * 2 + 1,
      );
      camera.updateMatrixWorld();
      raycaster.setFromCamera(pointer, camera);
      const ray = raycaster.ray;
      return pickScene({
        ...state,
        ray: {
          origin: [ray.origin.x, ray.origin.y, ray.origin.z],
          direction: [ray.direction.x, ray.direction.y, ray.direction.z],
        },
      });
    };

    const actionable = (target: ScenePickTarget): ActionablePickTarget | null =>
      isActionablePickTarget(target) ? target : null;

    const onPointerDown = (event: PointerEvent) => {
      if (!event.isPrimary) {
        // 第二根手指进入（双指缩放）时取消主指针的待点击状态，避免松手后误触发。
        press = null;
        applyPressed(null);
        return;
      }
      if (event.button !== 0) return;
      if (press) return;
      clearTouchTimer();
      const target = pickAt(event);
      press = {
        pointerId: event.pointerId,
        x: event.clientX,
        y: event.clientY,
        targetKey: pickTargetKey(target),
        target: actionable(target),
        moved: false,
      };
      // 悬停与按下是两种高亮来源；按下时以按下的目标为准。
      applyHover(null);
      applyPressed(press.target);
    };

    const onPointerMove = (event: PointerEvent) => {
      if (press && event.pointerId === press.pointerId) {
        if (
          !press.moved &&
          Math.hypot(event.clientX - press.x, event.clientY - press.y) > CLICK_TOLERANCE_PX
        ) {
          press.moved = true;
          applyPressed(null);
        }
        return;
      }
      if (event.pointerType === "touch") return;
      if (event.buttons !== 0) {
        applyHover(null);
        return;
      }
      applyHover(actionable(pickAt(event)));
    };

    const onPointerUp = (event: PointerEvent) => {
      if (!press || event.pointerId !== press.pointerId) return;
      const current = press;
      press = null;
      const moved =
        current.moved ||
        Math.hypot(event.clientX - current.x, event.clientY - current.y) > CLICK_TOLERANCE_PX;
      if (moved) {
        applyPressed(null);
        return;
      }
      const target = pickAt(event);
      if (pickTargetKey(target) !== current.targetKey) {
        applyPressed(null);
        return;
      }
      const callbacks = callbacksRef.current;
      const hit = actionable(target);
      if (hit?.kind === "item") {
        callbacks.onSelectItem(hit.itemId);
      } else if (hit?.kind === "container") {
        callbacks.onToggleContainer(hit.containerId);
      } else if (hit?.kind === "cell") {
        callbacks.onSelectCell(hit.cellKey);
      } else if (target.kind === "empty") {
        callbacks.onSelectCell(null);
      }
      // 遮挡（门 / 侧板 / 抽屉面板之外的不可交互表面）吞掉点击，不改变选中。
      if (event.pointerType === "touch") {
        clearTouchTimer();
        touchTimer.current = window.setTimeout(() => {
          touchTimer.current = null;
          applyPressed(null);
        }, TOUCH_FEEDBACK_MS);
      } else {
        applyPressed(null);
      }
    };

    const onPointerCancel = () => {
      press = null;
      clearTouchTimer();
      applyPressed(null);
      applyHover(null);
    };

    const onPointerLeave = () => {
      if (!press) applyHover(null);
    };

    const onWindowBlur = () => {
      press = null;
      clearTouchTimer();
      applyPressed(null);
      applyHover(null);
    };

    dom.addEventListener("pointerdown", onPointerDown);
    dom.addEventListener("pointermove", onPointerMove);
    dom.addEventListener("pointerleave", onPointerLeave);
    window.addEventListener("pointerup", onPointerUp);
    window.addEventListener("pointercancel", onPointerCancel);
    window.addEventListener("blur", onWindowBlur);
    return () => {
      dom.removeEventListener("pointerdown", onPointerDown);
      dom.removeEventListener("pointermove", onPointerMove);
      dom.removeEventListener("pointerleave", onPointerLeave);
      window.removeEventListener("pointerup", onPointerUp);
      window.removeEventListener("pointercancel", onPointerCancel);
      window.removeEventListener("blur", onWindowBlur);
      clearTouchTimer();
      press = null;
    };
  }, [camera, gl, invalidate]);

  const current = pressed ?? hover;
  if (!current) return null;
  const opacity = pressed ? 1 : 0.55;
  const focusCellKey = focusCell?.key ?? null;

  if (current.kind === "item") {
    return (
      <ItemHighlight
        placement={current.placement}
        copyIndex={current.copyIndex}
        drawerOffsetZ={drawerOffsetZForCell(
          current.placement.cell,
          layout,
          openDrawerKey,
          focusCellKey,
        )}
        bounds={itemRenderBounds.get(current.placement.item.id)}
        color={palette.glow}
        opacity={opacity}
      />
    );
  }
  if (current.kind === "container") {
    return (
      <ContainerHighlight
        node={current.node}
        drawerOffsetZ={drawerOffsetZForCell(
          current.node.cell,
          layout,
          openDrawerKey,
          focusCellKey,
        )}
        color={palette.glow}
        opacity={opacity}
      />
    );
  }
  if (
    current.cellKey === selectedCellKey ||
    current.cellKey === focusCell?.key
  ) {
    return null;
  }
  return (
    <CellFrame
      cell={current.cell}
      z={layout.D / 2 + 0.7}
      color={palette.glow}
      active
      pulse={pressed?.kind === "cell"}
      still={still}
      instant={instant}
    />
  );
}
