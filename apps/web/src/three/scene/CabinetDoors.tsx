/**
 * 柜门动画：平开门、移门与抽屉面板。
 *
 * 自 `three/Scene.tsx` 拆分；场景组合、状态与回调仍由 Scene 根组件编排，
 * 外部依赖统一经 `./shared` 门面引用。
 */
import * as Lib from "./shared";
import type { CabinetLayout } from "./layout";
import type { LayoutCell } from "./layout";
import { drawerOpenOffsetZ } from "./layout";

export function Doors({ open, layout, palette }: { open: boolean; layout: CabinetLayout; palette: Lib.ScenePalette }) {
  const left = Lib.useRef<Lib.THREE.Group>(null);
  const right = Lib.useRef<Lib.THREE.Group>(null);
  const invalidate = Lib.useThree((state) => state.invalidate);
  const { innerW, innerH, baseY, D } = layout;
  const doorW = innerW / 2 - 0.1;
  const doorH = innerH - 0.1;
  const doorT = 1;
  const angle = Lib.THREE.MathUtils.degToRad(98);

  Lib.useEffect(() => {
    invalidate();
  }, [open, invalidate]);

  Lib.useFrame((state, delta) => {
    const target = open ? angle : 0;
    if (left.current) {
      left.current.rotation.y = Lib.THREE.MathUtils.damp(left.current.rotation.y, -target, 4, delta);
      if (Math.abs(left.current.rotation.y + target) > 0.01) state.invalidate();
    }
    if (right.current) {
      right.current.rotation.y = Lib.THREE.MathUtils.damp(right.current.rotation.y, target, 4, delta);
      if (Math.abs(right.current.rotation.y - target) > 0.01) state.invalidate();
    }
    /*
     * 开门只做旋转：门板始终保持不透明。旧实现同时把 opacity 压到 0.14，
     * 门板仍 castShadow，在静态阴影下看起来像半透明「鬼影」。
     */
  });

  return (
    <group>
      <group position={[-innerW / 2 + 0.1, baseY + doorH / 2, D / 2 - 0.4]} ref={left}>
        <Lib.RoundedBox
          args={[doorW, doorH, doorT]}
          radius={0.5}
          smoothness={2}
          position={[doorW / 2, 0, 0]}
          castShadow
          raycast={() => null}
        >
          <meshStandardMaterial color={palette.cabinetFront} roughness={0.12} metalness={0} />
        </Lib.RoundedBox>
        <mesh position={[doorW - 3.2, 0, doorT / 2 + 0.45]} castShadow raycast={() => null}>
          <cylinderGeometry args={[0.4, 0.4, 8, 10]} />
          <meshStandardMaterial color={palette.woodDark} roughness={0.45} metalness={0.15} />
        </mesh>
      </group>
      <group position={[innerW / 2 - 0.1, baseY + doorH / 2, D / 2 - 0.4]} ref={right}>
        <Lib.RoundedBox
          args={[doorW, doorH, doorT]}
          radius={0.5}
          smoothness={2}
          position={[-doorW / 2, 0, 0]}
          castShadow
          raycast={() => null}
        >
          <meshStandardMaterial color={palette.cabinetFront} roughness={0.12} metalness={0} />
        </Lib.RoundedBox>
        <mesh position={[-doorW + 3.2, 0, doorT / 2 + 0.45]} castShadow raycast={() => null}>
          <cylinderGeometry args={[0.4, 0.4, 8, 10]} />
          <meshStandardMaterial color={palette.woodDark} roughness={0.45} metalness={0.15} />
        </mesh>
      </group>
    </group>
  );
}

/* ---------------- 移门 ---------------- */

export function SlidingDoors({
  open,
  layout,
  palette,
}: {
  open: boolean;
  layout: CabinetLayout;
  palette: Lib.ScenePalette;
}) {
  const rightPanel = Lib.useRef<Lib.THREE.Group>(null);
  const invalidate = Lib.useThree((state) => state.invalidate);
  const { innerW, innerH, baseY, D } = layout;
  const panelW = innerW * 0.56;
  const doorH = innerH - 0.1;
  const closedX = innerW * 0.24;
  const openX = -innerW * 0.24;

  Lib.useEffect(() => {
    invalidate();
  }, [open, invalidate]);

  Lib.useFrame((state, delta) => {
    if (!rightPanel.current) return;
    const target = open ? openX : closedX;
    rightPanel.current.position.x = Lib.THREE.MathUtils.damp(
      rightPanel.current.position.x,
      target,
      4,
      delta,
    );
    if (Math.abs(rightPanel.current.position.x - target) > 0.01) state.invalidate();
  });

  return (
    <group>
      <group position={[0, baseY + doorH / 2, D / 2 - 0.4]}>
        <Lib.RoundedBox
          args={[panelW, doorH, 0.8]}
          radius={0.4}
          smoothness={2}
          position={[-innerW * 0.24, 0, 0.2]}
          raycast={() => null}
        >
          <meshStandardMaterial
            color={palette.cabinetFront}
            roughness={0.4}
            metalness={0}
            transparent
            opacity={0.92}
          />
        </Lib.RoundedBox>
      </group>
      <group position={[0, baseY + doorH / 2, D / 2 + 0.2]} ref={rightPanel}>
        <Lib.RoundedBox
          args={[panelW, doorH, 0.8]}
          radius={0.4}
          smoothness={2}
          position={[innerW * 0.24, 0, 0]}
          raycast={() => null}
        >
          <meshStandardMaterial
            color={palette.cabinet}
            roughness={0.5}
            metalness={0}
            transparent
            opacity={0.92}
          />
        </Lib.RoundedBox>
        <mesh position={[innerW * 0.24 + panelW * 0.34, 0, 0.55]} raycast={() => null}>
          <boxGeometry args={[0.5, doorH * 0.3, 0.4]} />
          <meshStandardMaterial color={palette.woodDark} roughness={0.4} />
        </mesh>
      </group>
    </group>
  );
}

/* ---------------- 抽屉 ---------------- */

export function DrawerFront({
  cell,
  open,
  layout,
  palette,
}: {
  cell: LayoutCell;
  open: boolean;
  layout: CabinetLayout;
  palette: Lib.ScenePalette;
}) {
  const group = Lib.useRef<Lib.THREE.Group>(null);
  const invalidate = Lib.useThree((state) => state.invalidate);
  Lib.useEffect(() => {
    invalidate();
  }, [open, invalidate]);
  Lib.useFrame((state, delta) => {
    if (!group.current) return;
    const target = open ? drawerOpenOffsetZ(layout) : 0;
    group.current.position.z = Lib.THREE.MathUtils.damp(group.current.position.z, target, 4, delta);
    if (Math.abs(group.current.position.z - target) > 0.01) state.invalidate();
  });
  return (
    <group position={[cell.cx, cell.cy, layout.D / 2 - 1]} ref={group}>
      <Lib.RoundedBox
        args={[cell.cw - 0.8, cell.ch * 0.9, 1.2]}
        radius={0.4}
        smoothness={2}
        position={[0, 0, 0]}
        castShadow
        receiveShadow
        raycast={() => null}
      >
        <meshStandardMaterial color={palette.cabinetFront} roughness={0.78} metalness={0} />
      </Lib.RoundedBox>
      <mesh position={[0, 0, 0.9]} rotation={[0, 0, Math.PI / 2]} castShadow raycast={() => null}>
        <cylinderGeometry args={[0.35, 0.35, cell.cw * 0.52, 12]} />
        <meshStandardMaterial color={palette.woodDark} roughness={0.4} metalness={0.25} />
      </mesh>
      {/* 抽屉内盘 */}
      <Lib.RoundedBox
        args={[cell.cw - 1.6, 0.8, layout.innerD * 0.62]}
        radius={0.03}
        smoothness={2}
        position={[0, -cell.ch * 0.44, layout.innerD * 0.1]}
        receiveShadow
        raycast={() => null}
      >
        <meshStandardMaterial color={palette.wood} roughness={0.85} metalness={0} />
      </Lib.RoundedBox>
    </group>
  );
}

/* ---------------- 物品 / 收纳盒层次 ---------------- */
