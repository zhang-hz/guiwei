/**
 * 物品网格与交互命中（柜体场景内）。
 *
 * 模型渲染：`<ClayObject ir>`（Clay IR → three 对象，不建 Canvas），相机/灯光/环境由
 * CabinetScene 提供；未绑定/加载中的物品用内置库 IR，绑定失败时以库形状兜底避免物品在
 * 3D 场景中消失（详情页仍显示显式错误态；见 features/clay/clay-model-source.ts）。
 * 绑定身份是精确 revision manifest，内容缺失时由详情页显式说明，不在场景内伪造内容。
 *
 * 合批：输出标准 mesh + MeshStandardMaterial（非透明），由 SceneContent 的
 * `useMergedGroup` 统一合批；注意 IR 异步就绪后合批需重跑（I3 在 SceneContent 汇总 IR 后优化）。
 */

import { useMemo } from "react";
import { normalizeItemColor } from "@guiwei/shared";

import * as Lib from "./shared";
import type { ScenePlacement } from "./buildScene";
import { ClayObject } from "../../features/clay/ClayObject";
import { builtinIrForShape, useClayModelSource } from "../../features/clay/clay-model-source";

export function ItemMesh({
  placement,
  palette,
  focused,
  onSelect,
  drawerOffsetZ,
  copyIndex = 0,
}: {
  placement: ScenePlacement;
  palette: Lib.ScenePalette;
  focused: boolean;
  onSelect: () => void;
  drawerOffsetZ: number;
  copyIndex?: number;
}) {
  const group = Lib.useRef<Lib.THREE.Group>(null);
  const { item, position, scale } = placement;
  const offset: [number, number, number] =
    copyIndex === 0
      ? [0, 0, 0]
      : [copyIndex * 2.4, copyIndex * 0.4, copyIndex * 1];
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

  return (
    <group
      ref={group}
      position={[position[0] + offset[0], position[1] + offset[1], position[2] + drawerOffsetZ + offset[2]]}
      rotation={[0, item.rotationY + copyIndex * 0.14, 0]}
      // 几何缩放已在 buildScene 决定（绑定模型=绝对展示尺寸+物品级展示缩放）；此处不再二次乘。
      scale={scale}
      data-clay-source={source.source}
      onClick={(event) => {
        event.stopPropagation();
        if (event.delta > 8) return;
        onSelect();
      }}
    >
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
      {focused && copyIndex === 0 && (
        <mesh position={[0, 0.01, 0]} rotation={[-Math.PI / 2, 0, 0]}>
          <ringGeometry args={[Math.max(...visualDims) * 0.55, Math.max(...visualDims) * 0.66, 40]} />
          <meshBasicMaterial color={palette.glow} transparent opacity={0.85} side={Lib.THREE.DoubleSide} />
        </mesh>
      )}
    </group>
  );
}
