/**
 * 物品网格（柜体场景内）。
 *
 * 模型渲染：`<ClayObject ir>`（Clay IR → three 对象，不建 Canvas），相机/灯光/环境由
 * CabinetScene 提供；未绑定/加载中的物品用内置库 IR，绑定失败时以库形状兜底避免物品在
 * 3D 场景中消失（详情页仍显示显式错误态；见 features/clay/clay-model-source.ts）。
 * 绑定身份是精确 revision manifest，内容缺失时由详情页显式说明，不在场景内伪造内容。
 *
 * 合批：输出标准 mesh + MeshStandardMaterial（非透明），由 SceneContent 的
 * `useMergedGroup` 统一合批；注意 IR 异步就绪后合批需重跑（I3 在 SceneContent 汇总 IR 后优化）。
 * 指针命中由 ScenePickLayer 按包围体统一解析，物品网格不挂点击事件，避免合批后的
 * 副本网格与统一拾取层重复派发。
 */

import { useMemo } from "react";
import { normalizeItemColor } from "@guiwei/shared";

import * as Lib from "./shared";
import type { ScenePlacement } from "./buildScene";
import { itemCopyOffset, itemCopyRotationY } from "./buildScene";
import { measureItemRenderBounds } from "./itemRenderBounds";
import type { ItemRenderBounds } from "./pick";
import { ClayObject } from "../../features/clay/ClayObject";
import { builtinIrForShape, useClayModelSource } from "../../features/clay/clay-model-source";

/** 浏览器内用 layout effect 在首帧前量出渲染包围盒；SSR（ItemMesh 快照测试）退化为 effect。 */
const useItemBoundsEffect = typeof window === "undefined" ? Lib.useEffect : Lib.useLayoutEffect;

export function ItemMesh({
  placement,
  palette,
  focused,
  drawerOffsetZ,
  copyIndex = 0,
  onRenderBounds,
}: {
  placement: ScenePlacement;
  palette: Lib.ScenePalette;
  focused: boolean;
  drawerOffsetZ: number;
  copyIndex?: number;
  /** 渲染几何包围盒变化时上报（未乘 placement.scale）；用于让拾取体跟随实际渲染几何。 */
  onRenderBounds?: (itemId: string, bounds: ItemRenderBounds | null) => void;
}) {
  const group = Lib.useRef<Lib.THREE.Group>(null);
  const modelRef = Lib.useRef<Lib.THREE.Group>(null);
  const onRenderBoundsRef = Lib.useRef(onRenderBounds);
  onRenderBoundsRef.current = onRenderBounds;
  const { item, position, scale } = placement;
  const offset = itemCopyOffset(copyIndex);
  const visualDims = placement.item.size;

  const binding = useMemo(
    () =>
      item.model === undefined || item.model === null
        ? null
        : {
            modelId: item.model.modelId,
            revisionDigest: item.model.revisionDigest ?? null,
            manifestUrl: item.model.manifestUrl ?? null,
            color: item.color,
          },
    [item.model, item.color],
  );
  const source = useClayModelSource(binding);
  // 未绑定/加载失败时按库形状 key 回退渲染（无 key 用默认盒子），物品数据不再携带形状字段。
  const libraryIr = useMemo(() => builtinIrForShape(null), []);
  // 绑定加载中或失败 → 库形状兜底（场景内不出现空洞）；就绪后切到真实模型 IR。
  const renderIr = source.status === "ready" && source.ir !== null ? source.ir : libraryIr;

  Lib.useEffect(() => {
    group.current?.traverse((object) => {
      const mesh = object as Lib.THREE.Mesh;
      if (mesh.isMesh) {
        mesh.castShadow = false;
        mesh.receiveShadow = false;
      }
    });
  }, []);

  // 读取当前真实渲染几何（含兜底占位 IR 与异步模型 IR）的包围盒并上报。
  // 用 layout effect 保证在首帧绘制前完成，用户能点击时命中体已与几何一致。
  useItemBoundsEffect(() => {
    if (copyIndex !== 0) return;
    const model = modelRef.current;
    const bounds = model ? measureItemRenderBounds(model) : null;
    onRenderBoundsRef.current?.(item.id, bounds);
  }, [renderIr, item.id, copyIndex]);

  return (
    <group
      ref={group}
      position={[position[0] + offset[0], position[1] + offset[1], position[2] + drawerOffsetZ + offset[2]]}
      rotation={[0, itemCopyRotationY(item.rotationY, copyIndex), 0]}
      // 几何缩放已在 buildScene 决定（绑定模型=绝对展示尺寸+物品级展示缩放）；此处不再二次乘。
      scale={scale}
      data-clay-source={source.source}
    >
      <group ref={modelRef}>
        <ClayObject
          ir={renderIr}
          paletteRemap={source.paletteRemap}
          overrides={{
            // 颜色名在应用层归一；未知颜色不传覆盖，避免渲染层收到非法 hex。
            primaryColor: normalizeItemColor(item.color) ?? undefined,
            scale: 1,
            rotationY: 0,
          }}
        />
      </group>
      {focused && copyIndex === 0 && (
        <mesh position={[0, 0.01, 0]} rotation={[-Math.PI / 2, 0, 0]}>
          <ringGeometry args={[Math.max(...visualDims) * 0.55, Math.max(...visualDims) * 0.66, 40]} />
          <meshBasicMaterial color={palette.glow} transparent opacity={0.85} side={Lib.THREE.DoubleSide} />
        </mesh>
      )}
    </group>
  );
}
