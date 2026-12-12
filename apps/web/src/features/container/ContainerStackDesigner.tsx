/**
 * 收纳盒叠放视觉编辑器（手机/平板/管理台共用）。
 *
 * 职责：每层一行、层内盒子按占位横向排列；拖动盒子换层/换位，拖右侧手柄改占位宽度，
 * 拖到虚线层新开一层。只写布局数据，叠放坐标由 `@guiwei/shared/pure` 的
 * `resolveStackPlacement` 归一化。
 *
 * 边界：不计算格位/收纳盒容量，不读写路由/页面名；视觉只由本组件的 CSS Module 提供。
 *
 * 依赖方向：features/container → components/layout（Stack）+ 共享纯函数；不反向依赖页面。
 *
 * 间距契约：本组件内部所有纵向/横向节奏由共享 `Stack` 的语义 gap 提供，CSS Module 不写
 * margin/gap。舞台层序用数据顺序表达：先渲染「新层」，再按层号倒序渲染，因此 DOM 正常
 * 自上而下排列即可保持「底层在下、新层在上」的视觉，不再使用 `column-reverse`。
 */
import { useEffect, useMemo, useRef, useState } from "react";
import type { StackContainerInput, StackPlacement } from "@guiwei/shared/pure";
import { resolveStackPlacement } from "@guiwei/shared/pure";
import { Icon } from "../../lib/icons";
import { Stack } from "../../components/layout";
import styles from "../../components/surfaces/cabinet/ContainerStackDesigner.module.css";

type DragState = {
  id: string;
  startX: number;
  startY: number;
  moved: boolean;
};

/**
 * 叠放编辑器的最小容器形状。
 *
 * 共享视觉编辑器只需要「稳定 id + 名称 + 叠放坐标」；本地 `Container` 与服务端
 * `ContainerDTO` 都满足这个形状，避免为复用编辑器而复制一份容器模型。
 */
export interface StackDesignerContainer extends StackContainerInput {
  name: string;
  /** 子容器不参与格位叠放（由编辑器过滤）。 */
  parentContainerId?: string | null;
}

/**
 * 收纳盒叠放的视觉编辑：
 * - 每层是一行，层内盒子按占位横向排列；
 * - 拖动盒子到不同层/位置即可自定义叠放，不再只有固定预设；
 * - 拖动盒子右侧手柄调整占位宽度（1–4 单位）；
 * - 拖到下方虚线层可新开一层，因此支持不对称的 2 托 1、1 托 2 等任意组合。
 */
export function ContainerStackDesigner({
  containers,
  onChange,
}: {
  containers: readonly StackDesignerContainer[];
  onChange: (updates: { id: string; placement: StackPlacement }[]) => void;
}) {
  const [drag, setDrag] = useState<DragState | null>(null);
  const [hoverLayer, setHoverLayer] = useState<number | null>(null);
  const [resize, setResize] = useState<{ id: string; units: number } | null>(null);
  // 缩放起点由独立 ref 持有：拖拽过程中 state 每次变化都会重建 effect，但起点必须稳定。
  const resizeRef = useRef<{ id: string; startX: number; units: number } | null>(null);

  const topLevel = containers.filter((container) => !container.parentContainerId);
  const byLayer = useMemo(() => {
    const map = new Map<number, StackDesignerContainer[]>();
    for (const container of topLevel) {
      const placement = resolveStackPlacement(container);
      const bucket = map.get(placement.layer) ?? [];
      bucket.push(container);
      map.set(placement.layer, bucket);
    }
    for (const bucket of map.values()) {
      bucket.sort((a, b) => {
        const pa = resolveStackPlacement(a);
        const pb = resolveStackPlacement(b);
        return pa.column - pb.column || a.id.localeCompare(b.id);
      });
    }
    return map;
  }, [topLevel]);

  const maxLayer = useMemo(
    () => topLevel.reduce((max, container) => Math.max(max, resolveStackPlacement(container).layer), 0),
    [topLevel],
  );
  const layers = Array.from({ length: maxLayer + 1 }, (_, index) => index);

  useEffect(() => {
    if (!drag) return;
    const move = (event: PointerEvent) => {
      const target = document
        .elementFromPoint(event.clientX, event.clientY)
        ?.closest<HTMLElement>("[data-stack-layer]");
      if (target) setHoverLayer(Number(target.dataset.stackLayer));
    };
    const finish = (event: PointerEvent) => {
      const target = document
        .elementFromPoint(event.clientX, event.clientY)
        ?.closest<HTMLElement>("[data-stack-layer]");
      if (target) {
        const layer = Number(target.dataset.stackLayer);
        const rect = target.getBoundingClientRect();
        const count = (byLayer.get(layer) ?? []).filter((entry) => entry.id !== drag.id).length;
        const column = Math.max(
          0,
          Math.min(count, Math.round(((event.clientX - rect.left) / Math.max(1, rect.width)) * count)),
        );
        const dragged = containers.find((entry) => entry.id === drag.id);
        if (dragged) {
          const placement = resolveStackPlacement(dragged);
          onChange([{ id: drag.id, placement: { ...placement, layer, column } }]);
        }
      }
      setDrag(null);
      setHoverLayer(null);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", finish);
    window.addEventListener("pointercancel", () => setDrag(null));
    return () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", finish);
    };
  }, [byLayer, containers, drag, onChange]);

  useEffect(() => {
    if (!resize) return;
    const move = (event: PointerEvent) => {
      const base = resizeRef.current;
      if (!base) return;
      const units = Math.min(4, Math.max(1, base.units + Math.round((event.clientX - base.startX) / 42)));
      setResize({ id: base.id, units });
    };
    const finish = () => {
      if (resize) {
        const container = containers.find((entry) => entry.id === resize.id);
        if (container) {
          const placement = resolveStackPlacement(container);
          onChange([{ id: resize.id, placement: { ...placement, units: resize.units } }]);
        }
      }
      setResize(null);
      resizeRef.current = null;
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", finish);
    return () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", finish);
    };
  }, [containers, onChange, resize]);

  const unitsOf = (container: StackDesignerContainer) =>
    resize?.id === container.id
      ? resize.units
      : resolveStackPlacement(container).units;

  return (
    <Stack gap="field" className={styles.root}>
      <Stack gap="tight" className={styles.head}>
        <b>叠放视觉编辑</b>
        <span>拖动盒子换层/换位；拖右侧边缘改宽度；拖到虚线层新开一层</span>
      </Stack>
      <Stack gap="tight" className={styles.stage}>
        <Stack
          direction="horizontal"
          gap="field"
          className={`${styles.layer} ${styles.layerNew}`}
          data-hover={hoverLayer === maxLayer + 1 ? "1" : undefined}
          data-stack-layer={maxLayer + 1}
        >
          <span className={styles.layerLabel}>新层</span>
          <Stack direction="horizontal" gap="tight" className={styles.boxes}>
            <Stack
              as="span"
              direction="horizontal"
              gap="tight"
              align="center"
              justify="center"
              className={styles.empty}
            >
              <Icon name="plus" size={12} strokeWidth={2} />
              拖到这里新开一层
            </Stack>
          </Stack>
        </Stack>
        {[...layers].reverse().map((layer) => {
          const layerContainers = byLayer.get(layer) ?? [];
          return (
            <Stack
              key={layer}
              direction="horizontal"
              gap="field"
              className={styles.layer}
              data-hover={hoverLayer === layer ? "1" : undefined}
              data-stack-layer={layer}
            >
              <span className={styles.layerLabel}>
                {layer === 0 ? "底层" : `第 ${layer + 1} 层`}
              </span>
              <Stack direction="horizontal" gap="tight" className={styles.boxes}>
                {layerContainers.map((container) => {
                  const units = unitsOf(container);
                  return (
                    <Stack
                      key={container.id}
                      gap="tight"
                      justify="center"
                      className={styles.box}
                      data-dragging={drag?.id === container.id ? "1" : undefined}
                      style={{ flexGrow: units }}
                      onPointerDown={(event) => {
                        if ((event.target as HTMLElement).closest("[data-stack-resize]")) return;
                        event.preventDefault();
                        setDrag({
                          id: container.id,
                          startX: event.clientX,
                          startY: event.clientY,
                          moved: false,
                        });
                      }}
                    >
                      <span className={styles.boxName}>{container.name}</span>
                      <span className={styles.boxMeta}>
                        {units} 单位 · 第 {resolveStackPlacement(container).layer + 1} 层
                      </span>
                      <span
                        className={styles.resize}
                        data-stack-resize="1"
                        role="separator"
                        aria-orientation="vertical"
                        aria-label={`调整 ${container.name} 占位`}
                        onPointerDown={(event) => {
                          event.preventDefault();
                          event.stopPropagation();
                          const units = resolveStackPlacement(container).units;
                          resizeRef.current = { id: container.id, startX: event.clientX, units };
                          setResize({ id: container.id, units });
                        }}
                      />
                    </Stack>
                  );
                })}
                {layerContainers.length === 0 && (
                  <Stack
                    as="span"
                    direction="horizontal"
                    gap="tight"
                    align="center"
                    justify="center"
                    className={styles.empty}
                  >
                    把盒子拖到这里
                  </Stack>
                )}
              </Stack>
            </Stack>
          );
        })}
      </Stack>
      <p className={styles.hint}>
        每层的占位宽度由盒子右侧手柄决定；层数和层内组合完全自定义，容量仍按格位与收纳盒容量计算。
      </p>
    </Stack>
  );
}
