/**
 * 柜体页 `/cabinets/:cabinetId` 的状态与派生数据。
 *
 * 数据流：场景查询（服务端格位/容器/物品位置）→ 视图适配 → 3D/列表/Sheet；
 * 写操作经 `useCabinetActions`（If-Match/幂等/失效矩阵），页面组件只消费本 hook 的返回值。
 *
 * 职责边界：
 * - 纯派生（容量文案、位置路径、分组、可见性）在此计算，子组件不重复业务规则；
 * - UI 偏好（mood/doorsOpen）与 toast 来自跨页 store，领域数据不再读取 store/mock；
 * - 页面七态由 `resolveCabinetViewState` 归一，错误详情不外泄服务端内部字段。
 */
import { useEffect, useMemo, useState } from "react";
import { useNavigate, useParams, useSearchParams } from "react-router-dom";
import type { LocationTreeResponse } from "@guiwei/shared";
import { usePlatformBack } from "../../platform/usePlatformNavigate";
import { useApp } from "../../store";
import { useSession } from "../../app/providers/SessionProvider";
import { can, sessionRole } from "../session/model";
import { matchesItemQuery } from "../../core/itemQuery";
import { formatLocationPath, resolveStackPlacement } from "@guiwei/shared/pure";
import { readableCellLabel } from "../catalog/location-label";
import {
  compartmentsFromColumns,
  columnsFromContainer,
} from "../container/layout";
import { useCabinetActions } from "./use-cabinet-actions";
import { containerDraftFromEditor } from "./container-draft";
import { addItemPathForCabinet, parseCabinetDeepLink } from "./deep-link";
import type { SceneContainer } from "./scene/adapter";
import { useCabinetSceneData } from "./scene/use-cabinet-scene-data";
import {
  cabinetReadOnlyReason,
  containerDeleteResultText,
  isCabinetEmpty,
  resolveCabinetViewState,
  stackPresetPlacements,
  type CabinetViewStatus,
  type ContainerDeleteStrategy,
  type StackPresetAction,
} from "./scene/view-model";
import type { Container, Item } from "../../data/model";

/** 浏览器在线状态；SSR/测试环境默认在线。 */
function useOnline(): boolean {
  const [online, setOnline] = useState(() =>
    typeof navigator === "undefined" ? true : navigator.onLine,
  );
  useEffect(() => {
    const goOnline = () => setOnline(true);
    const goOffline = () => setOnline(false);
    window.addEventListener("online", goOnline);
    window.addEventListener("offline", goOffline);
    return () => {
      window.removeEventListener("online", goOnline);
      window.removeEventListener("offline", goOffline);
    };
  }, []);
  return online;
}

/** 柜体页状态入口。 */
export function useCabinetScreenState() {
  const navigate = useNavigate();
  const goBack = usePlatformBack("/spaces");
  const { cabinetId } = useParams();
  const [params] = useSearchParams();
  const deepLink = parseCabinetDeepLink(params);
  const focusItemId = deepLink.focusItemId;
  const openParam = deepLink.openContainerId;
  const cellParam = deepLink.cellKey;
  const still = deepLink.still;

  const showToast = useApp((state) => state.showToast);
  const { session } = useSession();
  const online = useOnline();
  // 柜体页快捷新建入口：与格位详情共用同一创建 mutation，但允许先选择格位。
  const [quickContainerOpen, setQuickContainerOpen] = useState(false);

  const data = useCabinetSceneData({
    cabinetId,
    focusItemId,
    openParam,
    cellParam,
    still,
  });
  const { model, sceneQuery } = data;

  const role = sessionRole(session);
  const view = resolveCabinetViewState({
    cabinetId,
    scenePending: sceneQuery.isPending,
    // 刷新失败但已有场景时保留场景，只记一次内联提示；整页错误只在首读失败时出现。
    sceneError: model ? undefined : sceneQuery.error,
    hasScene: Boolean(model),
    cellCount: model?.cells.length ?? 0,
    online,
  });
  const status: CabinetViewStatus = view.status;
  const offline = status === "offline-readonly";
  const canWrite = can(session, "editor") && online;
  const readOnlyReason =
    cabinetReadOnlyReason(role) ?? (offline ? "离线时只能查看，联网后才能修改" : null);

  const focusItem = useMemo(
    () => (model && focusItemId ? model.items.find((item) => item.id === focusItemId) : undefined),
    [model, focusItemId],
  );
  const collectionItem = data.collectionItemId
    ? model?.items.find((item) => item.id === data.collectionItemId)
    : undefined;

  const actions = useCabinetActions({
    cabinetId: cabinetId ?? "",
    model,
    sceneQuery,
    canWrite,
    collectionItemId: data.collectionItemId,
    collectionItemQuantity: collectionItem?.quantity ?? 1,
    collectionItemVersion: data.collectionItemQuery.data?.item.version ?? null,
    onToast: showToast,
  });

  const retry = () => {
    void sceneQuery.refetch();
    if (data.itemsQuery.isError) void data.itemsQuery.refetch();
  };

  if (!model || (status !== "ready" && status !== "offline-readonly")) {
    return {
      status,
      state: null,
      title: view.title,
      description: view.description,
      error: sceneQuery.error,
      retry,
      goBack,
      navigate,
      feedback: actions.feedback,
    };
  }

  const { cabinet, room, cells, containers, items, counts } = model;
  const selectedCell = data.selectedCell;
  const pickedCell = data.pickedCell;
  const cellItems = pickedCell ? items.filter((item) => item.cellKey === pickedCell.key) : [];
  const directItems = cellItems.filter((item) => !item.containerId);
  const cellContainers = data.cellContainers;
  const activeContainer = data.containerSheetId
    ? containers.find((container) => container.id === data.containerSheetId)
    : undefined;
  const containerIsOpen = activeContainer
    ? data.openContainerIds.includes(activeContainer.id)
    : false;
  const containerItems = activeContainer
    ? items.filter((item) => item.containerId === activeContainer.id)
    : [];
  const childrenContainers = activeContainer
    ? containers.filter((container) => container.parentContainerId === activeContainer.id)
    : [];
  const editorCell = data.editorCellKey
    ? cells.find((cell) => cell.key === data.editorCellKey)
    : undefined;

  const containerPathText = activeContainer
    ? formatLocationPath({
        roomName: room.name,
        cabinetName: cabinet.name,
        cellLabel: (() => {
          const cell = cells.find((entry) => entry.key === activeContainer.cellKey);
          return readableCellLabel(
            activeContainer.cellLabel ?? cell?.label ?? pickedCell?.label,
            activeContainer.cellKey ?? cell?.key,
            cell?.kind,
          );
        })(),
        containerNames: (() => {
          const chain: string[] = [];
          let cursor: SceneContainer | undefined = activeContainer;
          let guard = 0;
          while (cursor && guard < 4) {
            chain.unshift(cursor.name);
            cursor = cursor.parentContainerId
              ? containers.find((entry) => entry.id === cursor?.parentContainerId)
              : undefined;
            guard += 1;
          }
          return chain;
        })(),
      })
    : "";

  const openItem = (id: string) => {
    const item = items.find((entry) => entry.id === id);
    if (item && item.quantity > 1) {
      data.setCollectionItemId(id);
      return;
    }
    navigate(`/items/${id}`);
  };

  const openContainerEditor = (cellKey: string, parentId: string | null = null) => {
    data.setSheetOpen(false);
    data.setEditorCellKey(cellKey);
    data.setEditorParentId(parentId);
    data.setEditorName(parentId ? "新分隔盒" : "新收纳盒");
    data.setEditorColor(parentId ? "#D9C6A6" : "#C9B6A0");
    data.setEditorKind(parentId ? "divider" : "box");
    data.setEditorStack(1);
    data.setEditorCapacity("");
    data.setEditorColumns(columnsFromContainer(undefined));
    data.setEditorOpen(true);
  };

  const createContainer = async () => {
    if (!canWrite) {
      showToast("只读成员不能创建收纳盒");
      return;
    }
    if (!data.editorCellKey) return;
    const targetCell = cells.find((cell) => cell.key === data.editorCellKey);
    if (!targetCell) return;
    const name = data.editorName.trim() || "收纳盒";
    const siblings = containers.filter(
      (container) =>
        container.cabinetId === cabinet.id &&
        container.cellKey === data.editorCellKey &&
        !container.parentContainerId,
    );
    const draft = containerDraftFromEditor({
      cellKey: data.editorCellKey,
      kind: data.editorKind,
      name,
      color: data.editorColor,
      parentContainerId: data.editorParentId,
      stack: data.editorStack,
      siblingCount: siblings.length,
      columns: data.editorColumns,
      capacity: data.editorCapacity,
    });
    const response = await actions.createContainer(draft);
    if (!response) return;
    data.setOpenContainerIds((ids) => [...ids, response.container.id]);
    data.setContainerSheetId(response.container.id);
    data.setEditorOpen(false);
  };

  const openContainerLayout = (container: Container) => {
    data.setLayoutColumns(columnsFromContainer(container));
    data.setLayoutEditorContainerId(container.id);
  };

  const saveContainerLayout = async () => {
    if (!data.layoutEditorContainerId) return;
    const ok = await actions.updateContainer(data.layoutEditorContainerId, {
      compartments: compartmentsFromColumns(data.layoutColumns),
    });
    if (!ok) return;
    data.setLayoutEditorContainerId(null);
    showToast("收纳盒内部隔板已更新");
  };

  /** 保存收纳盒容量覆盖；`null` 表示恢复按类型默认，容量始终只展示。 */
  const saveContainerCapacity = async (
    containerId: string,
    capacityPoints: number | null,
  ): Promise<boolean> => {
    const ok = await actions.updateContainer(containerId, { capacityPoints });
    if (!ok) return false;
    showToast(
      capacityPoints === null ? "已恢复默认容量" : `收纳盒容量已设为 ${capacityPoints} 件位`,
    );
    return true;
  };

  const siblingContainers = activeContainer
    ? containers
        .filter(
          (container) =>
            container.cabinetId === activeContainer.cabinetId &&
            container.cellKey === activeContainer.cellKey &&
            !container.parentContainerId,
        )
        .sort((a, b) => {
          const pa = resolveStackPlacement(a);
          const pb = resolveStackPlacement(b);
          return pa.layer - pb.layer || pa.column - pb.column || a.id.localeCompare(b.id);
        })
    : [];
  const activePlacement = activeContainer ? resolveStackPlacement(activeContainer) : null;

  const moveContainerStack = async (direction: -1 | 1) => {
    if (!activeContainer || !activePlacement) return;
    const layer = Math.max(0, Math.min(3, activePlacement.layer + direction));
    if (layer === activePlacement.layer) return;
    await actions.updateContainer(activeContainer.id, {
      placement: { ...activePlacement, layer, column: 0 },
    });
  };

  const deleteActiveContainer = async (
    strategy: ContainerDeleteStrategy = "move_to_parent",
  ) => {
    if (!activeContainer) return;
    const name = activeContainer.name;
    const response = await actions.deleteContainer(activeContainer.id, strategy);
    if (!response) return;
    data.setContainerSheetId(null);
    data.setOpenContainerIds((ids) => ids.filter((id) => id !== activeContainer.id));
    showToast(
      containerDeleteResultText({
        name,
        strategy,
        movedItems: response.movedItems,
        movedContainers: response.movedContainers,
      }),
    );
  };

  const reorderContainers = async (sourceId: string, targetId: string) => {
    if (!pickedCell || sourceId === targetId) return;
    const list = [...cellContainers].sort((a, b) => {
      const pa = resolveStackPlacement(a);
      const pb = resolveStackPlacement(b);
      return pa.layer - pb.layer || pa.column - pb.column || a.id.localeCompare(b.id);
    });
    const from = list.findIndex((container) => container.id === sourceId);
    const to = list.findIndex((container) => container.id === targetId);
    if (from < 0 || to < 0) return;
    const [moved] = list.splice(from, 1);
    if (!moved) return;
    list.splice(to, 0, moved);
    const counters = new Map<number, number>();
    const updates = list.map((container) => {
      const placement = resolveStackPlacement(container);
      const column = counters.get(placement.layer) ?? 0;
      counters.set(placement.layer, column + 1);
      return { id: container.id, placement: { ...placement, column } };
    });
    await Promise.all(
      updates.map((entry) =>
        actions.updateContainer(entry.id, { placement: entry.placement }, { refresh: false }),
      ),
    );
    await sceneQuery.refetch();
    showToast("已调整收纳盒顺序");
  };

  /** 常用叠放排布：并排 / 一托二 / 二托一 / 一托四 / 二乘二（坐标来自共享预设）。 */
  const applyStackPreset = async (preset: StackPresetAction) => {
    if (!pickedCell) return;
    const list = [...cellContainers].sort((a, b) => {
      const pa = resolveStackPlacement(a);
      const pb = resolveStackPlacement(b);
      return pa.layer - pb.layer || pa.column - pb.column || a.id.localeCompare(b.id);
    });
    if (list.length < 2) return;
    const updates = stackPresetPlacements(list, preset);
    await Promise.all(
      updates.map((entry) =>
        actions.updateContainer(entry.id, { placement: entry.placement }, { refresh: false }),
      ),
    );
    await sceneQuery.refetch();
    showToast("已重新排布叠放");
  };

  const moveActiveContainer = async (cellKey: string) => {
    if (!data.moveContainerId) return;
    const target = findTreeCell(data.treeQuery.data, cellKey);
    const cell = cells.find((entry) => entry.key === cellKey);
    const label = readableCellLabel(target?.label ?? cell?.label, cellKey, cell?.kind);
    const ok = await actions.moveContainer(data.moveContainerId, cellKey);
    if (!ok) return;
    data.setMoveContainerId(null);
    data.setContainerSheetId(null);
    showToast(`已移动到 ${label}`);
  };

  const duplicateCabinet = async () => {
    await actions.copyCabinet();
  };

  const removeCabinet = async () => {
    const ok = await actions.deleteCabinet();
    if (!ok) return;
    showToast("柜子已删除，柜内物品已进入待归位");
    navigate("/spaces");
  };

  const splitCollectionItem = async () => {
    const count = await actions.splitCollectionItem();
    if (count === null) return;
    data.setCollectionItemId(null);
    showToast(`已拆分为 ${count} 件独立物品`);
  };

  const focusPathText = focusItem
    ? formatLocationPath({
        roomName: room.name,
        cabinetName: cabinet.name,
        cellLabel: (() => {
          if (!focusItem.cellKey) return null;
          const cell = cells.find((entry) => entry.key === focusItem.cellKey);
          return readableCellLabel(cell?.label, focusItem.cellKey, cell?.kind);
        })(),
        containerNames: (() => {
          const chain: string[] = [];
          let cursor = focusItem.containerId
            ? containers.find((entry) => entry.id === focusItem.containerId)
            : undefined;
          let guard = 0;
          while (cursor && guard < 4) {
            chain.unshift(cursor.name);
            cursor = cursor.parentContainerId
              ? containers.find((entry) => entry.id === cursor?.parentContainerId)
              : undefined;
            guard += 1;
          }
          return chain;
        })(),
      })
    : "";

  const listQueryClean = data.listQuery.trim();
  /** 列表等价视图的完整位置路径：房间 · 柜子 · 格位 · 收纳盒。 */
  const itemPathText = (item: Item): string => {
    const chain: string[] = [];
    let cursor = item.containerId
      ? containers.find((container) => container.id === item.containerId)
      : undefined;
    let guard = 0;
    while (cursor && guard < 4) {
      chain.unshift(cursor.name);
      cursor = cursor.parentContainerId
        ? containers.find((entry) => entry.id === cursor?.parentContainerId)
        : undefined;
      guard += 1;
    }
    return formatLocationPath({
      roomName: room.name,
      cabinetName: cabinet.name,
      cellLabel: (() => {
        if (!item.cellKey) return null;
        const cell = cells.find((entry) => entry.key === item.cellKey);
        return readableCellLabel(cell?.label, item.cellKey, cell?.kind);
      })(),
      containerNames: chain,
    });
  };  const listFiltered = items.filter((item) => {
    const containerName =
      containers.find((container) => container.id === item.containerId)?.name ?? "";
    return matchesItemQuery(item, listQueryClean, containerName);
  });
  const listGroups: { key: string; label: string; items: Item[] }[] = (() => {
    if (data.listGroupBy === "cell") {
      return cells
        .map((cell) => ({
          key: `cell:${cell.key}`,
          label: readableCellLabel(cell.label, cell.key, cell.kind),
          items: listFiltered.filter((item) => item.cellKey === cell.key),
        }))
        .filter((group) => group.items.length > 0);
    }
    if (data.listGroupBy === "container") {
      const map = new Map<string, { key: string; label: string; items: Item[] }>();
      for (const item of listFiltered) {
        const container = containers.find((entry) => entry.id === item.containerId);
        const key = container ? `con:${container.id}` : "direct";
        const label = container ? container.name : "直接放在格位";
        const group = map.get(key) ?? { key, label, items: [] };
        group.items.push(item);
        map.set(key, group);
      }
      return [...map.values()];
    }
    const map = new Map<string, { key: string; label: string; items: Item[] }>();
    for (const item of listFiltered) {
      const key = `cat:${item.category}`;
      const group = map.get(key) ?? { key, label: item.category, items: [] };
      group.items.push(item);
      map.set(key, group);
    }
    return [...map.values()];
  })();

  const toggleListGroup = (key: string, list: "collapsed" | "expanded") => {
    if (list === "collapsed") {
      data.setCollapsedGroups((groups) =>
        groups.includes(key) ? groups.filter((entry) => entry !== key) : [...groups, key],
      );
    } else {
      data.setExpandedGroups((groups) =>
        groups.includes(key) ? groups.filter((entry) => entry !== key) : [...groups, key],
      );
    }
  };

  const state = {
    navigate,
    goBack,
    params,
    focusItemId,
    openParam,
    still,
    mood: data.mood,
    doorsOpen: data.doorsOpen,
    setDoorsOpen: data.setDoorsOpen,
    showToast,
    cabinet,
    room,
    cells,
    containers,
    allContainers: containers,
    cabinetItems: items,
    counts,
    isEmptyCabinet: isCabinetEmpty(counts.items, counts.containers),
    inboxCount: counts.inboxItems,
    canWrite,
    readOnlyReason,
    offline,
    feedback: actions.feedback,
    dismissFeedback: () => actions.setFeedback(null),
    selectedCell,
    setSelectedCell: data.setSelectedCell,
    sheetOpen: data.sheetOpen,
    setSheetOpen: data.setSheetOpen,
    openDrawerKey: data.openDrawerKey,
    setOpenDrawerKey: data.setOpenDrawerKey,
    openContainerIds: data.openContainerIds,
    setOpenContainerIds: data.setOpenContainerIds,
    sceneReady: data.sceneReady,
    setSceneReady: data.setSceneReady,
    poster: data.poster,
    setPoster: data.setPoster,
    staticPoster: data.staticPoster,
    posterKey: data.posterKey,
    visiblePoster: data.visiblePoster,
    containerSheetId: data.containerSheetId,
    setContainerSheetId: data.setContainerSheetId,
    collectionItemId: data.collectionItemId,
    setCollectionItemId: data.setCollectionItemId,
    menuOpen: data.menuOpen,
    setMenuOpen: data.setMenuOpen,
    menuConfirmDelete: data.menuConfirmDelete,
    setMenuConfirmDelete: data.setMenuConfirmDelete,
    listOpen: data.listOpen,
    setListOpen: data.setListOpen,
    quickContainerOpen,
    setQuickContainerOpen,
    editorParentId: data.editorParentId,
    setEditorParentId: data.setEditorParentId,
    editorCellKey: data.editorCellKey,
    setEditorCellKey: data.setEditorCellKey,
    editorOpen: data.editorOpen,
    setEditorOpen: data.setEditorOpen,
    editorName: data.editorName,
    setEditorName: data.setEditorName,
    editorColor: data.editorColor,
    setEditorColor: data.setEditorColor,
    editorKind: data.editorKind,
    setEditorKind: data.setEditorKind,
    editorStack: data.editorStack,
    setEditorStack: data.setEditorStack,
    editorCapacity: data.editorCapacity,
    setEditorCapacity: data.setEditorCapacity,
    editorColumns: data.editorColumns,
    setEditorColumns: data.setEditorColumns,
    layoutEditorContainerId: data.layoutEditorContainerId,
    setLayoutEditorContainerId: data.setLayoutEditorContainerId,
    layoutColumns: data.layoutColumns,
    setLayoutColumns: data.setLayoutColumns,
    dragContainerId: data.dragContainerId,
    setDragContainerId: data.setDragContainerId,
    moveContainerId: data.moveContainerId,
    setMoveContainerId: data.setMoveContainerId,
    listQuery: data.listQuery,
    setListQuery: data.setListQuery,
    listGroupBy: data.listGroupBy,
    setListGroupBy: data.setListGroupBy,
    collapsedGroups: data.collapsedGroups,
    setCollapsedGroups: data.setCollapsedGroups,
    expandedGroups: data.expandedGroups,
    setExpandedGroups: data.setExpandedGroups,
    focusItem,
    focusPathText,
    focusHudVisible: data.focusHudVisible,
    focusMotion: data.focusMotion,
    reducedMotion: data.reducedMotion,
    addItemPath: addItemPathForCabinet({
      cabinetId: cabinet.id,
      cellKey: selectedCell,
    }),
    containerAncestors: data.containerAncestors,
    toggleContainer: data.toggleContainer,
    pickedCell,
    cellItems,
    directItems,
    cellContainers,
    drawerCount: data.drawerCount,
    cellDetailStatus: data.cellDetailQuery.isPending
      ? ("loading" as const)
      : data.cellDetailQuery.isError
        ? ("error" as const)
        : ("ready" as const),
    retryCellDetail: () => void data.cellDetailQuery.refetch(),
    activeContainer,
    containerIsOpen,
    containerItems,
    childrenContainers,
    collectionItem,
    collectionItemVersion: data.collectionItemQuery.data?.item.version ?? null,
    splitPending: actions.splitPending,
    editorCell,
    containerPathText,
    selectCell: data.selectCell,
    openItem,
    openContainerEditor,
    createContainer,
    openContainerLayout,
    saveContainerLayout,
    saveContainerCapacity,
    siblingContainers,
    activePlacement,
    moveContainerStack,
    deleteActiveContainer,
    reorderContainers,
    applyStackPreset,
    moveActiveContainer,
    duplicateCabinet,
    removeCabinet,
    splitCollectionItem,
    updateContainer: actions.updateContainer,
    locationTree: data.treeQuery.data,
    listQueryClean,
    itemPathText,
    listFiltered,
    listGroups,
    toggleListGroup,
  };

  return {
    status,
    state,
    title: view.title,
    description: view.description,
    error: null,
    retry,
    goBack,
    navigate,
    feedback: actions.feedback,
  };
}

/** 页面与子组件共享的状态契约。 */
export type CabinetScreenState = NonNullable<
  ReturnType<typeof useCabinetScreenState>["state"]
>;

/** 从位置树查找格位标签（移动成功提示用）。 */
function findTreeCell(
  tree: LocationTreeResponse | undefined,
  cellKey: string,
): { label: string } | undefined {
  if (!tree) return undefined;
  for (const room of tree.rooms) {
    for (const cabinet of room.cabinets) {
      const cell = cabinet.cells.find((entry) => entry.key === cellKey);
      if (cell) return { label: cell.label };
    }
  }
  return undefined;
}
