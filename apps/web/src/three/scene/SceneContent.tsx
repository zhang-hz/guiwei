/**
 * 场景内容：柜体、物品、容器、光照与状态联动。
 *
 * 自 `three/Scene.tsx` 拆分；场景组合、状态与回调仍由 Scene 根组件编排，
 * 外部依赖统一经 `./shared` 门面引用。
 */
import * as Lib from "./shared";
import { ClayObject } from "../../features/clay/ClayObject";
import { builtinIrForShape } from "../../features/clay/clay-model-source";
import { Badge3D } from "./badges";
import { CabinetBody } from "./CabinetBody";
import { CameraController } from "./CameraController";
import { CellFrame } from "./CellFrame";
import { ContainerGroup } from "./ContainerGroup";
import { Doors } from "./CabinetDoors";
import { DrawerFront } from "./CabinetDoors";
import { ItemMesh } from "./ItemMesh";
import { SlidingDoors } from "./CabinetDoors";
import { ThreeRenderProbe } from "./ThreeRenderProbe";
import { buildLayout } from "./layout";
import { buildScene, drawerOffsetZForCell, isDrawerOpen } from "./buildScene";
import { cabinetPalette } from "./primitives";
import { isContainerVisible } from "./buildScene";
import { isItemVisible } from "./buildScene";
import { ScenePickLayer } from "./ScenePickLayer";
import type { ItemRenderBounds } from "./pick";

export function SceneContent({
  cabinet,
  cells,
  items,
  containers,
  palette,
  doorsOpen,
  selectedCellKey,
  focusItemId,
  openDrawerKey,
  openContainerIds,
  still,
  instant = false,
  onSelectCell,
  onSelectItem,
  onToggleContainer,
  onFirstFrame,
  sceneKey,
  paused,
}: {
  cabinet: Lib.Cabinet;
  cells?: Lib.Cell[];
  items: Lib.Item[];
  containers: Lib.Container[];
  palette: Lib.ScenePalette;
  doorsOpen: boolean;
  selectedCellKey: string | null;
  focusItemId: string | null;
  openDrawerKey: string | null;
  openContainerIds: string[];
  still: boolean;
  /** 减少动态：相机直接定位、格位不脉冲。 */
  instant?: boolean;
  onSelectCell: (key: string | null) => void;
  onSelectItem: (id: string) => void;
  onToggleContainer: (id: string) => void;
  onFirstFrame?: () => void;
  sceneKey?: string;
  paused?: boolean;
}) {
  const layout = Lib.useMemo(() => buildLayout(cabinet, cells), [cabinet, cells]);
  const controlsRef = Lib.useRef<Lib.OrbitControlsImpl>(null);
  const itemsGroupRef = Lib.useRef<Lib.THREE.Group>(null);
  const closedContainersRef = Lib.useRef<Lib.THREE.Group>(null);
  const itemRenderBoundsRef = Lib.useRef<Map<string, ItemRenderBounds>>(new Map());
  const invalidate = Lib.useThree((state) => state.invalidate);
  Lib.useEffect(() => {
    if (!paused) invalidate();
  }, [paused, invalidate]);
  const focusItem = focusItemId ? items.find((item) => item.id === focusItemId) : undefined;
  const focusCell = focusItem ? layout.cellByKey.get(focusItem.cellKey) ?? null : null;
  const selectedCell = selectedCellKey ? layout.cellByKey.get(selectedCellKey) ?? null : null;
  const focusCellKey = focusCell?.key ?? null;

  // Clay 子树量出的局部包围盒随模型加载 / 回退切换更新；只写 ref，不触发场景重渲染。
  const handleItemRenderBounds = (itemId: string, bounds: ItemRenderBounds | null) => {
    const map = itemRenderBoundsRef.current;
    if (!bounds) {
      map.delete(itemId);
      return;
    }
    const previous = map.get(itemId);
    if (
      previous &&
      previous.size[0] === bounds.size[0] &&
      previous.size[1] === bounds.size[1] &&
      previous.size[2] === bounds.size[2] &&
      previous.center[0] === bounds.center[0] &&
      previous.center[1] === bounds.center[1] &&
      previous.center[2] === bounds.center[2]
    ) {
      return;
    }
    map.set(itemId, bounds);
  };

  Lib.useEffect(() => {
    invalidate();
  }, [
    invalidate,
    doorsOpen,
    selectedCellKey,
    focusItemId,
    openDrawerKey,
    openContainerIds,
    palette,
    cabinet,
    items,
    containers,
  ]);

  const built = Lib.useMemo(
    () => buildScene(layout, items, containers),
    [layout, items, containers],
  );
  const visibleContained = Lib.useMemo(
    () => built.contained.filter((p) => isItemVisible(p, openContainerIds, built.nodeById)),
    [built, openContainerIds],
  );

  const visibleContainerNodes = Lib.useMemo(
    () => built.containers.filter((node) => isContainerVisible(node, openContainerIds, built.nodeById)),
    [built, openContainerIds],
  );
  const openContainerNodes = Lib.useMemo(
    () => visibleContainerNodes.filter((node) => openContainerIds.includes(node.container.id)),
    [visibleContainerNodes, openContainerIds],
  );
  const closedContainerNodes = Lib.useMemo(
    () => visibleContainerNodes.filter((node) => !openContainerIds.includes(node.container.id)),
    [visibleContainerNodes, openContainerIds],
  );
  Lib.useMergedGroup(
    closedContainersRef,
    [closedContainerNodes, openDrawerKey, focusItemId, layout.D],
    { label: "containers-closed" },
  );

  const drawerCells = layout.cells.filter((cell) => cell.kind === "drawer");
  const isTall = cabinet.dimsCm[1] >= 160;
  const moodBoost = palette.shadow === "#000000" ? 1.4 : 1;
  const cabinetColors = cabinetPalette(palette, cabinet.structure.material);
  /*
   * 阴影/地台几何从柜体尺寸推导，不写死世界坐标。
   * 平行光阴影相机必须覆盖整个柜体投影（旧值 ±26×30/−12 只覆盖 52×42cm，
   * 柜宽 200cm 时其余区域没有阴影 → 硬切边）。
   */
  const maxSpan = Math.max(layout.W, layout.D);
  const shadowHalfSpan = maxSpan / 2 + 12;
  const platformRadius = maxSpan / 2 + 8;

  // 所有物品共用合并组，渲染层可以跨物品合批；命中由 ScenePickLayer 统一解析，不挂网格事件。
  Lib.useMergedGroup(
    itemsGroupRef,
    [built.direct, visibleContained, openDrawerKey, focusItemId, layout.D],
    { label: "items-global" },
  );

  return (
    <>
      <ThreeRenderProbe onFirstFrame={onFirstFrame} sceneKey={sceneKey} />
      <ambientLight intensity={0.72 * moodBoost} color={palette.ambient} />
      <hemisphereLight args={[palette.sky, palette.ground, 0.82 * moodBoost]} />
      <directionalLight
        position={[140, 260, 180]}
        intensity={2.05 * moodBoost}
        color={palette.key}
        castShadow
        shadow-mapSize-width={1024}
        shadow-mapSize-height={1024}
        shadow-camera-left={-shadowHalfSpan}
        shadow-camera-right={shadowHalfSpan}
        shadow-camera-top={layout.H + 16}
        shadow-camera-bottom={-8}
        shadow-bias={-0.0006}
      />
      <directionalLight position={[-180, 100, -80]} intensity={0.62 * moodBoost} color={palette.fill} />

      <Lib.Environment resolution={64} frames={1}>
        <Lib.Lightformer
          form="rect"
          intensity={1.6}
          color={palette.key}
          position={[0, 180, -140]}
          scale={[240, 160, 1]}
        />
        <Lib.Lightformer
          form="rect"
          intensity={0.9}
          color={palette.fill}
          position={[-160, 80, 120]}
          scale={[120, 120, 1]}
          rotation-y={Math.PI / 2}
        />
        <Lib.Lightformer
          form="rect"
          intensity={0.6}
          color={palette.glow}
          position={[160, 60, 140]}
          scale={[100, 80, 1]}
          rotation-y={-Math.PI / 2}
        />
      </Lib.Environment>

      {/* 沙盘地台：半径只比柜体略大，且不再叠亮暗环（否则读成第二层椭圆阴影）。 */}
      <group position={[0, -3, 0]}>
        <mesh receiveShadow raycast={() => null}>
          <cylinderGeometry args={[platformRadius, platformRadius + 2, 5.6, 72]} />
          <meshStandardMaterial color={palette.platform} roughness={0.95} metalness={0} />
        </mesh>
      </group>

      {/* 唯一一层柔和接触阴影：范围随柜体尺寸，透明度受限，不与地台形成双层轮廓。 */}
      <Lib.ContactShadows
        position={[0, 0.15, 0]}
        opacity={0.22}
        scale={maxSpan * 1.25}
        blur={2.5}
        far={maxSpan * 0.8}
        resolution={256}
        frames={1}
        color={palette.shadow}
      />

      <group position={[0, 0, 0]}>
        <CabinetBody cabinet={cabinet} layout={layout} palette={palette} />

        {cabinet.structure.doors === "hinged" && (
          <Doors open={doorsOpen} layout={layout} palette={cabinetColors} />
        )}
        {cabinet.structure.doors === "sliding" && (
          <SlidingDoors open={doorsOpen} layout={layout} palette={cabinetColors} />
        )}

        {drawerCells.map((cell) => (
          <DrawerFront
            key={cell.key}
            cell={cell}
            open={isDrawerOpen(cell, openDrawerKey, focusCellKey)}
            layout={layout}
            palette={cabinetColors}
          />
        ))}

        <group ref={closedContainersRef}>
          {closedContainerNodes.map((node) => (
            <ContainerGroup
              key={node.container.id}
              node={node}
              openIds={openContainerIds}
              nodeById={built.nodeById}
              palette={cabinetColors}
              mergeInternals={false}
              drawerOffsetZ={drawerOffsetZForCell(
                node.cell,
                layout,
                openDrawerKey,
                focusCellKey,
              )}
            />
          ))}
        </group>
        {openContainerNodes.map((node) => (
          <ContainerGroup
            key={node.container.id}
            node={node}
            openIds={openContainerIds}
            nodeById={built.nodeById}
            palette={cabinetColors}
            drawerOffsetZ={drawerOffsetZForCell(
              node.cell,
              layout,
              openDrawerKey,
              focusCellKey,
            )}
          />
        ))}

        <group ref={itemsGroupRef}>
          {[...built.direct, ...visibleContained].map((placement) => {
            return Array.from({ length: placement.copies }).map((_, copyIndex) => (
              <ItemMesh
                key={`${placement.item.id}-${copyIndex}`}
                placement={placement}
                palette={palette}
                focused={placement.item.id === focusItemId && copyIndex === 0}
                copyIndex={copyIndex}
                drawerOffsetZ={drawerOffsetZForCell(
                  placement.cell,
                  layout,
                  openDrawerKey,
                  focusCellKey,
                )}
                onRenderBounds={handleItemRenderBounds}
              />
            ));
          })}
        </group>

        {/* 满格 / 未完全展示的提示 */}
        {built.overflow.map(({ cell, count }) => (
          <Badge3D
            key={`overflow-${cell.key}`}
            text={`+${count}`}
            position={[
              cell.cx + cell.cw / 2 - 4,
              cell.cy + cell.ch / 2 - 3.2,
              layout.D / 2 + 2.5,
            ]}
            scale={9}
          />
        ))}

        {isTall && (
          <group position={[layout.W * 0.3, layout.H + 0.2, 0]}>
            {/* 高柜顶部装饰绿植：内置库 IR（cm 世界 → 场景单位缩放；I3 接 clay-library 后替换）。 */}
            <group scale={1.3}>
              <ClayObject ir={builtinIrForShape("plant")} />
            </group>
          </group>
        )}

        {selectedCell && (
          <CellFrame
            cell={selectedCell}
            z={layout.D / 2 + 0.5}
            color={palette.glow}
            active
            still={still}
            instant={instant}
          />
        )}
        {focusCell && focusCell.key !== selectedCell?.key && (
          <CellFrame
            cell={focusCell}
            z={layout.D / 2 + 0.6}
            color={palette.glow}
            active
            pulse
            still={still}
            instant={instant}
          />
        )}

        {/* 指针命中与目标高亮：直接按相机射线做三维求交，不经过屏幕 / 世界二维半径估算。 */}
        <ScenePickLayer
          layout={layout}
          built={built}
          doors={cabinet.structure.doors}
          doorsOpen={doorsOpen}
          openDrawerKey={openDrawerKey}
          focusCell={focusCell}
          openContainerIds={openContainerIds}
          itemRenderBounds={itemRenderBoundsRef.current}
          palette={palette}
          selectedCellKey={selectedCellKey}
          still={still}
          instant={instant}
          onSelectCell={onSelectCell}
          onSelectItem={onSelectItem}
          onToggleContainer={onToggleContainer}
        />
      </group>

      <Lib.OrbitControls
        ref={controlsRef}
        enablePan={false}
        enableDamping
        dampingFactor={0.12}
        minPolarAngle={0.85}
        maxPolarAngle={1.42}
        minAzimuthAngle={-0.55}
        maxAzimuthAngle={0.95}
        minZoom={8}
        maxZoom={56}
        onChange={() => invalidate()}
      />
      <CameraController
        layout={layout}
        focusCell={focusCell}
        controlsRef={controlsRef}
        still={still}
        instant={instant}
      />
    </>
  );
}

/* ---------------- 导出 ---------------- */
