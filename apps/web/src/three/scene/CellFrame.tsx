/**
 * 格位框与选中高亮。
 *
 * 自 `three/Scene.tsx` 拆分；场景组合、状态与回调仍由 Scene 根组件编排，
 * 外部依赖统一经 `./shared` 门面引用。
 */
import * as Lib from "./shared";
import type { LayoutCell } from "./layout";

export function CellFrame({
  cell,
  z,
  color,
  active,
  pulse = false,
  still,
  instant = false,
}: {
  cell: LayoutCell;
  z: number;
  color: string;
  active: boolean;
  pulse?: boolean;
  still: boolean;
  /** 减少动态：保留静态高亮，不做透明度脉冲。 */
  instant?: boolean;
}) {
  const mat = Lib.useRef<Lib.THREE.MeshBasicMaterial>(null);
  Lib.useFrame((state) => {
    if (!mat.current) return;
    const base = active
      ? pulse && !still && !instant
        ? 0.45 + Math.sin(state.clock.elapsedTime * 3) * 0.18
        : 0.42
      : 0.12;
    mat.current.opacity = base;
  });
  if (!active) return null;
  const t = 0.35;
  return (
    <group position={[cell.cx, cell.cy, z]}>
      <mesh position={[0, cell.ch / 2, 0]}>
        <boxGeometry args={[cell.cw - 0.4, t, 0.2]} />
        <meshBasicMaterial ref={mat} color={color} transparent opacity={0.4} />
      </mesh>
      <mesh position={[0, -cell.ch / 2, 0]}>
        <boxGeometry args={[cell.cw - 0.4, t, 0.2]} />
        <meshBasicMaterial color={color} transparent opacity={0.4} />
      </mesh>
      <mesh position={[-cell.cw / 2, 0, 0]}>
        <boxGeometry args={[t, cell.ch - 0.4, 0.2]} />
        <meshBasicMaterial color={color} transparent opacity={0.4} />
      </mesh>
      <mesh position={[cell.cw / 2, 0, 0]}>
        <boxGeometry args={[t, cell.ch - 0.4, 0.2]} />
        <meshBasicMaterial color={color} transparent opacity={0.4} />
      </mesh>
      <mesh position={[0, 0, 0]}>
        <planeGeometry args={[cell.cw, cell.ch]} />
        <meshBasicMaterial color={color} transparent opacity={0.06} side={Lib.THREE.DoubleSide} />
      </mesh>
    </group>
  );
}

/* ---------------- 相机 ---------------- */

