/**
 * 场景基础件：层板、挂衣杆、配色换算与柜体调色板。
 *
 * 自 `three/Scene.tsx` 拆分；场景组合、状态与回调仍由 Scene 根组件编排，
 * 外部依赖统一经 `./shared` 门面引用。
 */
import * as Lib from "./shared";

export function Panel({
  size,
  position,
  color,
  radius = 0.5,
  rotation,
}: {
  size: [number, number, number];
  position: [number, number, number];
  color: string;
  radius?: number;
  rotation?: [number, number, number];
}) {
  return (
    <Lib.RoundedBox
      args={size}
      radius={Math.min(radius, Math.min(...size) / 2.4)}
      smoothness={2}
      position={position}
      rotation={rotation}
      castShadow
      receiveShadow
      raycast={() => null}
    >
      <meshStandardMaterial color={color} roughness={0.82} metalness={0} />
    </Lib.RoundedBox>
  );
}

export function Rod({
  position,
  length,
  color,
}: {
  position: [number, number, number];
  length: number;
  color: string;
}) {
  return (
    <mesh position={position} rotation={[0, 0, Math.PI / 2]} castShadow raycast={() => null}>
      <cylinderGeometry args={[0.45, 0.45, length, 12]} />
      <meshStandardMaterial color={color} roughness={0.35} metalness={0.35} />
    </mesh>
  );
}

/* ---------------- 柜体材质映射 ---------------- */

function mixColor(a: string, b: string, t: number): string {
  return new Lib.THREE.Color(a).lerp(new Lib.THREE.Color(b), t).getStyle();
}

export function cabinetPalette(palette: Lib.ScenePalette, material: Lib.Cabinet["structure"]["material"]): Lib.ScenePalette {
  const body =
    material === "oak"
      ? mixColor(palette.cabinet, palette.wood, 0.34)
      : material === "walnut"
        ? mixColor(palette.cabinet, palette.woodDark, 0.62)
        : material === "ash"
          ? mixColor(palette.cabinet, palette.platform, 0.36)
          : palette.cabinet;
  return {
    ...palette,
    cabinet: body,
    cabinetFront: mixColor(body, palette.cabinetFront, 0.5),
    cabinetInner: mixColor(palette.cabinetInner, body, 0.2),
    wood: material === "walnut" ? palette.woodDark : palette.wood,
  };
}

/* ---------------- 柜体 ---------------- */

