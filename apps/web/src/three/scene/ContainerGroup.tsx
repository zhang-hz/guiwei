/**
 * 收纳盒组：盒体、盒盖与盒内物品显隐。
 *
 * 自 `three/Scene.tsx` 拆分；场景组合、状态与回调仍由 Scene 根组件编排，
 * 外部依赖统一经 `./shared` 门面引用。
 */
import * as Lib from "./shared";
import { Badge3D } from "./badges";
import type { ContainerNode } from "./buildScene";
import { isContainerVisible } from "./buildScene";

export function ContainerGroup({
  node,
  openIds,
  nodeById,
  palette,
  mergeInternals = true,
  drawerOffsetZ = 0,
}: {
  node: ContainerNode;
  openIds: string[];
  nodeById: Map<string, ContainerNode>;
  palette: Lib.ScenePalette;
  mergeInternals?: boolean;
  /** 所在抽屉抽开时的 Z 前移（cm）；与抽屉内物品共用，保证盒体与物品不分离。 */
  drawerOffsetZ?: number;
}) {
  const lid = Lib.useRef<Lib.THREE.Group>(null);
  const open = openIds.includes(node.container.id);
  const visible = isContainerVisible(node, openIds, nodeById);
  const invalidate = Lib.useThree((state) => state.invalidate);
  const [w, h, d] = node.dims;
  const wall = 0.7;
  const bodyColor = node.container.color;
  const lidColor = new Lib.THREE.Color(bodyColor).offsetHSL(0, 0, 0.07).getStyle();

  const bodyRef = Lib.useRef<Lib.THREE.Group>(null);
  const lidContentRef = Lib.useRef<Lib.THREE.Group>(null);
  Lib.useMergedGroup(
    bodyRef,
    [visible, node.container.id, bodyColor, w, h, d, palette.cabinetInner],
    {
      label: "container-body",
      castShadow: true,
      receiveShadow: true,
      enabled: mergeInternals,
    },
  );
  Lib.useMergedGroup(lidContentRef, [visible, node.container.id, lidColor, palette.woodDark, w, h, d], {
    label: "container-lid",
    enabled: mergeInternals,
  });

  Lib.useEffect(() => {
    invalidate();
  }, [open, invalidate]);

  Lib.useFrame((state, delta) => {
    if (!lid.current) return;
    const target = open ? -1.95 : 0;
    lid.current.rotation.x = Lib.THREE.MathUtils.damp(lid.current.rotation.x, target, 3.4, delta);
    if (Math.abs(lid.current.rotation.x - target) > 0.01) state.invalidate();
  });

  if (!visible) return null;

  return (
    <group position={[node.base[0], node.base[1], node.base[2] + drawerOffsetZ]}>
      <group ref={bodyRef}>
        {/* 托盘：底 + 四壁（打开后能看到内部） */}
        <Lib.RoundedBox
          args={[w, wall, d]}
          radius={0.2}
          smoothness={1}
          position={[0, wall / 2, 0]}
          castShadow
          receiveShadow
          raycast={() => null}
        >
          <meshStandardMaterial color={bodyColor} roughness={0.92} metalness={0} />
        </Lib.RoundedBox>
        {[-1, 1].map((side) => (
          <mesh
            key={`sx-${side}`}
            position={[side * (w / 2 - wall / 2), h / 2, 0]}
            castShadow
            raycast={() => null}
          >
            <boxGeometry args={[wall, h, d]} />
            <meshStandardMaterial color={bodyColor} roughness={0.92} />
          </mesh>
        ))}
        {[-1, 1].map((side) => (
          <mesh
            key={`sz-${side}`}
            position={[0, h / 2, side * (d / 2 - wall / 2)]}
            castShadow
            raycast={() => null}
          >
            <boxGeometry args={[w, h, wall]} />
            <meshStandardMaterial color={bodyColor} roughness={0.92} />
          </mesh>
        ))}
        {/* 标签条 */}
        <mesh position={[0, h * 0.42, d / 2 + 0.05]} raycast={() => null}>
          <planeGeometry args={[w * 0.42, h * 0.2]} />
          <meshStandardMaterial color={palette.cabinetInner} roughness={1} />
        </mesh>
      </group>

      {/* 盖子：后沿铰链，保持独立旋转组 */}
      <group position={[0, h, -d / 2]} ref={lid}>
        <group ref={lidContentRef}>
          <Lib.RoundedBox
            args={[w + 0.5, 0.9, d + 0.5]}
            radius={0.3}
            smoothness={2}
            position={[0, 0.45, d / 2]}
            raycast={() => null}
          >
            <meshStandardMaterial color={lidColor} roughness={0.9} metalness={0} />
          </Lib.RoundedBox>
          <mesh position={[0, 1, d / 2 + d * 0.18]} raycast={() => null}>
            <boxGeometry args={[w * 0.22, 0.3, 0.5]} />
            <meshStandardMaterial color={palette.woodDark} roughness={0.5} />
          </mesh>
        </group>
      </group>

      {node.itemCount > 0 && (
        <Badge3D
          text={`${node.itemCount} 件`}
          variant="dark"
          position={[0, h + 3.4, 0]}
          scale={8.2}
          opacity={open ? 0 : 1}
        />
      )}
    </group>
  );
}


/* ---------------- 格位框 / 高亮 ---------------- */
