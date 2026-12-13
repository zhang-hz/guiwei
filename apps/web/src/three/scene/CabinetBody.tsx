/**
 * 柜体主体几何：侧板/背板/层板/抽屉与角标。
 *
 * 自 `three/Scene.tsx` 拆分；场景组合、状态与回调仍由 Scene 根组件编排，
 * 外部依赖统一经 `./shared` 门面引用。
 */
import * as Lib from "./shared";
import type { CabinetLayout } from "./layout";
import { PAD } from "./constants";
import { Panel } from "./primitives";
import { Rod } from "./primitives";
import { cabinetPalette } from "./primitives";

export function CabinetBody({
  cabinet,
  layout,
  palette: basePalette,
}: {
  cabinet: Lib.Cabinet;
  layout: CabinetLayout;
  palette: Lib.ScenePalette;
}) {
  const palette = cabinetPalette(basePalette, cabinet.structure.material);
  const bodyRef = Lib.useRef<Lib.THREE.Group>(null);
  Lib.useMergedGroup(bodyRef, [cabinet.id, cabinet.structure, cabinet.dimsCm, palette], {
    label: "cabinet",
    castShadow: true,
    receiveShadow: true,
  });
  const { W, H, D, innerW, innerH, innerD, baseY } = layout;
  const structure = cabinet.structure;

  const sectionBounds = Lib.useMemo(() => {
    const bounds: number[] = [];
    let cursor = 0;
    structure.sections.forEach((section, index) => {
      if (index > 0) bounds.push(-innerW / 2 + cursor * innerW);
      cursor += section.widthRatio;
    });
    return bounds;
  }, [structure.sections, innerW]);

  const shelves = Lib.useMemo(() => {
    const items: { x: number; y: number; w: number }[] = [];
    let xCursor = 0;
    structure.sections.forEach((section) => {
      let yCursor = 0;
      section.rows.forEach((row, rowIndex) => {
        yCursor += row.heightRatio;
        const isLast = rowIndex === section.rows.length - 1;
        if (!isLast) {
          items.push({
            x: -innerW / 2 + (xCursor + section.widthRatio / 2) * innerW,
            y: baseY + (1 - yCursor) * innerH,
            w: section.widthRatio * innerW,
          });
        }
      });
      xCursor += section.widthRatio;
    });
    return items;
  }, [structure.sections, innerW, innerH, baseY]);

  const rods = Lib.useMemo(() => {
    const list: { x: number; y: number; length: number }[] = [];
    let xCursor = 0;
    structure.sections.forEach((section) => {
      let yCursor = 0;
      section.rows.forEach((row) => {
        if (row.kind === "hanging") {
          list.push({
            x: -innerW / 2 + (xCursor + section.widthRatio / 2) * innerW,
            y: baseY + (1 - yCursor) * innerH - 5.5,
            length: section.widthRatio * innerW - 2.5,
          });
        }
        yCursor += row.heightRatio;
      });
      xCursor += section.widthRatio;
    });
    return list;
  }, [structure.sections, innerW, innerH, baseY]);

  return (
    <group ref={bodyRef}>
      {/* 背板 */}
      <Panel
        size={[innerW + 1, innerH + 2, 1.2]}
        position={[0, baseY + innerH / 2, -D / 2 + 0.8]}
        color={palette.cabinetInner}
        radius={0.2}
      />
      {/* 侧板 / 顶板 / 底板 / 踢脚 */}
      <Panel size={[PAD, H, D]} position={[-W / 2 + PAD / 2, H / 2, 0]} color={palette.cabinet} />
      <Panel size={[PAD, H, D]} position={[W / 2 - PAD / 2, H / 2, 0]} color={palette.cabinet} />
      <Panel size={[W, PAD, D]} position={[0, H - PAD / 2, 0]} color={palette.cabinet} />
      <Panel size={[W, PAD, D]} position={[0, PAD / 2, 0]} color={palette.cabinet} />
      <Panel
        size={[W - 3, 3, D - 4]}
        position={[0, -2, 0]}
        color={palette.platformEdge}
        radius={3}
      />
      {/* 分区隔板 */}
      {sectionBounds.map((x) => (
        <Panel
          key={`divider-${x}`}
          size={[PAD * 0.8, innerH, innerD]}
          position={[x, baseY + innerH / 2, 0]}
          color={palette.cabinet}
        />
      ))}
      {/* 层板 */}
      {shelves.map((shelf, index) => (
        <Panel
          key={`shelf-${index}`}
          size={[shelf.w - 0.4, 0.9, innerD + 0.4]}
          position={[shelf.x, shelf.y + 0.45, 0]}
          color={palette.wood}
          radius={0.02}
        />
      ))}
      {/* 挂衣杆 */}
      {rods.map((rod, index) => (
        <Rod key={`rod-${index}`} position={[rod.x, rod.y, 0]} length={rod.length} color={palette.metal} />
      ))}
      {/* 内部氛围底光 */}
      <pointLight
        position={[0, baseY + innerH * 0.2, innerD * 0.2]}
        intensity={2.4}
        distance={80}
        color={palette.glow}
      />
    </group>
  );
}

/* ---------------- 门 ---------------- */

