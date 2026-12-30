/**
 * 柜体页数据与本地交互状态。
 *
 * 数据流：`GET /cabinets/:id/scene?detail=full` 提供格位/容器/物品位置，
 * `GET /items?cabinetId=` 只补充分类/库存/收藏，`GET /cells/:cellKey` 提供格位最新容量；
 * 页面不再读取原型 store 中的柜体/物品/容器数据。
 *
 * 本地状态只保存「打开/选中/编辑中」等瞬时 UI，不复制领域数据。
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { useApp } from "../../../store";
import { usePrefersReducedMotion } from "../../../lib/use-reduced-motion";
import { STATIC_CABINET_POSTERS } from "../../../three/staticCabinetPosters";
import {
  getScenePoster,
  scenePosterKey,
  sceneViewportKey,
  subscribeScenePosters,
} from "../../../three/scenePosterCache";
import { useItemQuery } from "../../item/queries";
import { defaultContainerColumns } from "../../container/layout";
import { focusHudDelayMs, focusMotionMode } from "../focus";
import type {
  CabinetSceneModel,
  SceneCell,
  SceneContainer,
} from "./adapter";
import { adaptCellDetail, adaptScene } from "./adapter";
import { containerChainIds, resolveSceneDeepLink } from "./deep-link";
import {
  useCabinetItemsQuery,
  useCabinetSceneQuery,
  useCellDetailQuery,
  useSceneLocationTreeQuery,
} from "./queries";

/** 数据 hook 的输入：路由参数与深链查询。 */
export interface CabinetSceneDataInput {
  cabinetId: string | undefined;
  focusItemId: string | null;
  openParam: string | null;
  cellParam: string | null;
  still: boolean;
}

/**
 * 当前选中格位的展示数据来源。
 *
 * 格位详情查询按 `selectedCell` 重新发起，而切换选中时上一格位的详情响应可能仍然留在
 * 查询结果中。只有详情格位 key 与当前选中一致时才采用详情（容量更新更及时）；否则必须
 * 回退场景快照，避免用上一个格位的名称 / 容量 / 物品渲染当前格位的 Sheet。
 *
 * @param selectedCell 当前选中的格位 key；无选中时为 null
 * @param detail 当前格位详情视图（可能仍是上一个选中格的响应）
 * @param model 场景视图（含格位快照）
 * @returns 当前选中格位的展示数据；无选中或场景未就绪时为 undefined
 */
export function resolvePickedCell(
  selectedCell: string | null,
  detail: { readonly cell: SceneCell } | null,
  model: { readonly cellByKey: ReadonlyMap<string, SceneCell> } | null,
): SceneCell | undefined {
  if (!selectedCell) return undefined;
  if (detail && detail.cell.key === selectedCell) return detail.cell;
  return model?.cellByKey.get(selectedCell);
}

/** 柜体页数据与瞬时 UI。 */
export function useCabinetSceneData(input: CabinetSceneDataInput) {
  const { cabinetId, focusItemId, openParam, cellParam, still } = input;
  const reducedMotion = usePrefersReducedMotion();
  const mood = useApp((state) => state.mood);
  const doorsOpen = useApp((state) => state.doorsOpen);
  const setDoorsOpen = useApp((state) => state.setDoorsOpen);

  const sceneQuery = useCabinetSceneQuery(cabinetId, "full");
  const itemsQuery = useCabinetItemsQuery(cabinetId);
  const treeQuery = useSceneLocationTreeQuery(true);

  const model = useMemo<CabinetSceneModel | null>(() => {
    if (!sceneQuery.data) return null;
    return adaptScene({
      scene: sceneQuery.data,
      summaries: itemsQuery.data?.items,
    });
  }, [sceneQuery.data, itemsQuery.data]);

  const [selectedCell, setSelectedCell] = useState<string | null>(null);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [openDrawerKey, setOpenDrawerKey] = useState<string | null>(null);
  const [openContainerIds, setOpenContainerIds] = useState<string[]>([]);
  const [sceneReady, setSceneReady] = useState(false);
  const [poster, setPoster] = useState<{ key: string; url: string } | null>(null);
  const [containerSheetId, setContainerSheetId] = useState<string | null>(null);
  const [collectionItemId, setCollectionItemId] = useState<string | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [menuConfirmDelete, setMenuConfirmDelete] = useState(false);
  const [listOpen, setListOpen] = useState(false);
  const [editorParentId, setEditorParentId] = useState<string | null>(null);
  const [editorCellKey, setEditorCellKey] = useState<string | null>(null);
  const [editorOpen, setEditorOpen] = useState(false);
  const [editorName, setEditorName] = useState("新收纳盒");
  const [editorColor, setEditorColor] = useState("#D9C6A6");
  const [editorKind, setEditorKind] = useState<SceneContainer["kind"]>("box");
  const [editorStack, setEditorStack] = useState(1);
  const [editorCapacity, setEditorCapacity] = useState("");
  const [editorColumns, setEditorColumns] = useState(() => defaultContainerColumns());
  const [layoutEditorContainerId, setLayoutEditorContainerId] = useState<string | null>(null);
  const [layoutColumns, setLayoutColumns] = useState(() => defaultContainerColumns());
  const [dragContainerId, setDragContainerId] = useState<string | null>(null);
  const [moveContainerId, setMoveContainerId] = useState<string | null>(null);
  const [listQuery, setListQuery] = useState("");
  const [listGroupBy, setListGroupBy] = useState<"cell" | "container" | "category">("cell");
  const [collapsedGroups, setCollapsedGroups] = useState<string[]>([]);
  const [expandedGroups, setExpandedGroups] = useState<string[]>([]);

  // 找物 HUD 按分镜延迟出现：1300ms 给相机轻移与格位脉冲留出时间；
  // reduced-motion / 截图模式不等待，避免用户在一次静态定位后还要盯着空屏。
  const hudDelay = focusHudDelayMs({ focusItemId, still, reducedMotion });
  const [focusHudVisible, setFocusHudVisible] = useState(false);
  useEffect(() => {
    if (!focusItemId) {
      setFocusHudVisible(false);
      return;
    }
    if (hudDelay === 0) {
      setFocusHudVisible(true);
      return;
    }
    setFocusHudVisible(false);
    const timer = window.setTimeout(() => setFocusHudVisible(true), hudDelay);
    return () => window.clearTimeout(timer);
  }, [focusItemId, hudDelay]);
  const focusMotion = focusMotionMode({ still, reducedMotion });

  const cellDetailQuery = useCellDetailQuery(cabinetId, selectedCell ?? undefined);
  const cellDetailView = useMemo(() => {
    if (!model || !cellDetailQuery.data) return null;
    return adaptCellDetail(cellDetailQuery.data, model);
  }, [model, cellDetailQuery.data]);

  const collectionItemQuery = useItemQuery(collectionItemId ?? undefined);

  const containerAncestors = useCallback(
    (containerId?: string) => containerChainIds(model?.containers ?? [], containerId),
    [model],
  );

  // 首次拿到场景后应用一次深链（focus/cell），后续场景刷新不再重置用户当前选择。
  const appliedFocus = useRef<string | null>(null);
  useEffect(() => {
    if (!model) return;
    const token = `${cabinetId ?? ""}|${focusItemId ?? ""}|${cellParam ?? ""}`;
    if (appliedFocus.current === token) return;
    appliedFocus.current = token;
    const target = resolveSceneDeepLink(model, { focusItemId, cellParam });
    setSelectedCell(target.selectedCellKey);
    setSheetOpen(target.sheetOpen);
    setOpenDrawerKey(target.openDrawerKey);
    setOpenContainerIds(target.openContainerIds);
    setContainerSheetId(null);
    if (target.focusItemId) setDoorsOpen(true);
  }, [model, cabinetId, focusItemId, cellParam, setDoorsOpen]);

  const appliedOpen = useRef<string | null>(null);
  useEffect(() => {
    if (!model || !openParam) return;
    const token = `${cabinetId ?? ""}|${openParam}`;
    if (appliedOpen.current === token) return;
    appliedOpen.current = token;
    setOpenContainerIds(containerChainIds(model.containers, openParam));
    setContainerSheetId(openParam);
  }, [model, openParam, cabinetId]);

  useEffect(() => {
    setSceneReady(false);
    setSelectedCell(null);
    setSheetOpen(false);
    setOpenDrawerKey(null);
    setOpenContainerIds([]);
    setContainerSheetId(null);
    setCollectionItemId(null);
    setMoveContainerId(null);
    setListOpen(false);
    appliedFocus.current = null;
    appliedOpen.current = null;
  }, [cabinetId]);

  useEffect(() => {
    document.getElementById("boot-poster")?.remove();
  }, []);

  const staticPoster = model ? STATIC_CABINET_POSTERS[model.cabinet.id] ?? null : null;
  const posterKey = useMemo(
    () =>
      model
        ? scenePosterKey({
            cabinet: model.cabinet,
            items: model.items,
            containers: model.containers,
            mood,
            doorsOpen,
            viewport: sceneViewportKey(),
          })
        : null,
    [model, mood, doorsOpen],
  );
  const visiblePoster = poster && poster.key === posterKey ? poster.url : staticPoster;

  useEffect(() => {
    if (!sceneReady && !still && visiblePoster) {
      document.documentElement.dataset.posterVisible = "1";
    } else {
      delete document.documentElement.dataset.posterVisible;
    }
    return () => {
      delete document.documentElement.dataset.posterVisible;
    };
  }, [sceneReady, still, visiblePoster]);

  useEffect(() => {
    const cached = getScenePoster(posterKey);
    setPoster(posterKey && cached ? { key: posterKey, url: cached } : null);
    return subscribeScenePosters(() => {
      const next = getScenePoster(posterKey);
      if (next && posterKey) setPoster({ key: posterKey, url: next });
    });
  }, [posterKey]);

  // 拖动 3D 时暂时移除 HUD 的实时 backdrop blur，避免 Safari 对 live canvas 做逐帧合成；
  // 停止触摸即恢复完整玻璃质感。
  useEffect(() => {
    const screen = document.querySelector(".screen.cabinet-screen");
    const onDown = () => screen?.setAttribute("data-3d-interacting", "1");
    const onUp = () => screen?.removeAttribute("data-3d-interacting");
    window.addEventListener("pointerdown", onDown, { capture: true, passive: true });
    window.addEventListener("pointerup", onUp, { capture: true, passive: true });
    window.addEventListener("pointercancel", onUp, { capture: true, passive: true });
    return () => {
      window.removeEventListener("pointerdown", onDown, { capture: true });
      window.removeEventListener("pointerup", onUp, { capture: true });
      window.removeEventListener("pointercancel", onUp, { capture: true });
    };
  }, []);

  const selectCell = (key: string | null) => {
    setSelectedCell(key);
    setSheetOpen(Boolean(key));
    const cell = key ? model?.cellByKey.get(key) : undefined;
    if (cell?.kind === "drawer") setOpenDrawerKey(cell.key);
  };

  const toggleContainer = (id: string) => {
    setOpenContainerIds((ids) => {
      if (ids.includes(id)) {
        setContainerSheetId((current) => (current === id ? null : current));
        return ids.filter((entry) => entry !== id);
      }
      setContainerSheetId(id);
      return [...ids, id];
    });
  };

  return {
    sceneQuery,
    itemsQuery,
    treeQuery,
    model,
    cellDetailQuery,
    cellDetailView,
    collectionItemQuery,
    mood,
    doorsOpen,
    setDoorsOpen,
    selectedCell,
    setSelectedCell,
    sheetOpen,
    setSheetOpen,
    openDrawerKey,
    setOpenDrawerKey,
    openContainerIds,
    setOpenContainerIds,
    sceneReady,
    setSceneReady,
    reducedMotion,
    focusHudVisible,
    focusMotion,
    poster,
    setPoster,
    staticPoster,
    posterKey,
    visiblePoster,
    containerSheetId,
    setContainerSheetId,
    collectionItemId,
    setCollectionItemId,
    menuOpen,
    setMenuOpen,
    menuConfirmDelete,
    setMenuConfirmDelete,
    listOpen,
    setListOpen,
    editorParentId,
    setEditorParentId,
    editorCellKey,
    setEditorCellKey,
    editorOpen,
    setEditorOpen,
    editorName,
    setEditorName,
    editorColor,
    setEditorColor,
    editorKind,
    setEditorKind,
    editorStack,
    setEditorStack,
    editorCapacity,
    setEditorCapacity,
    editorColumns,
    setEditorColumns,
    layoutEditorContainerId,
    setLayoutEditorContainerId,
    layoutColumns,
    setLayoutColumns,
    dragContainerId,
    setDragContainerId,
    moveContainerId,
    setMoveContainerId,
    listQuery,
    setListQuery,
    listGroupBy,
    setListGroupBy,
    collapsedGroups,
    setCollapsedGroups,
    expandedGroups,
    setExpandedGroups,
    containerAncestors,
    toggleContainer,
    selectCell,
    pickedCell: resolvePickedCell(selectedCell, cellDetailView, model),
    cellContainers: ((): SceneContainer[] => {
      if (!selectedCell || !model) return [];
      const fromScene = model.containers.filter(
        (container) => container.cellKey === selectedCell && !container.parentContainerId,
      );
      if (cellDetailView && cellDetailView.cell.key === selectedCell) {
        // 格位详情更新可能稍晚于场景：按 id 合并，detail 优先，避免新建/移动后的盒子短时消失。
        const known = new Set(cellDetailView.containers.map((container) => container.id));
        return [
          ...cellDetailView.containers,
          ...fromScene.filter((container) => !known.has(container.id)),
        ];
      }
      return fromScene;
    })(),
    drawerCount: model?.cells.filter((cell) => cell.kind === "drawer").length ?? 0,
  };
}

/** 数据 hook 暴露的形状；页面状态 hook 在其上组合写操作与派生。 */
export type CabinetSceneData = ReturnType<typeof useCabinetSceneData>;
