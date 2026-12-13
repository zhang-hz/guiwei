/**
 * 物品视图：管理台的高密度主列表（服务端筛选/排序/游标分页 + 多选批量 + Inspector）。
 *
 * 状态来源：
 * - URL（`q/filter/sort/density/limit/item/room/category/categoryId/tag/tagId/status/favorite/
 *   borrowed/trash/cursor/prev`）是唯一状态源，刷新与分享可还原；分类/标签/状态/收藏/借出筛选
 *   与管理台低库存/首页提醒同口径；
 * - 选择集合只在已加载行内，不跨筛选/分页持久（设计契约 §4.4）；
 * - 数据只经 `features/admin` 查询与写操作消费，库存/容量/逐行结果不重算。
 *
 * 键盘：J/K/Space/Enter 与命令由 `app/admin-runtime` 注册，壳层分发；视图不监听 window 键盘。
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import type {
  BulkItemsRequest,
  BulkItemsResponse,
  ExportJobResponse,
  ItemDTO,
  ItemSummaryDTO,
} from "@guiwei/shared";

import { DataTable, Pager } from "../../../components/desktop/DataTable";
import { FilterBar } from "../../../components/desktop/FilterBar";
import { DesktopDialog } from "../../../components/desktop/Dialog";
import { Icon } from "../../../lib/icons";
import { useCan } from "../../../app/providers/SessionProvider";
import { useOnlineStatus } from "../../../data/index";
import { useSceneLocationTreeQuery } from "../../../features/cabinet/scene/queries";
import { useAdminExportMutation, useBulkItemsMutation } from "../../../features/admin/mutations";
import { useAdminItemsQuery, useJobQuery } from "../../../features/admin/queries";
import { useCategoriesQuery, useTagsQuery } from "../../../features/taxonomy/queries";
import { ITEM_STATUS_LABELS } from "../../../features/item/model";
import { describeAdminError } from "../../../features/admin/model";
import {
  areAllSelected,
  selectRange,
  toggleAllSelected,
  toggleSelected,
} from "../../../features/admin/selection";
import {
  useAdminStatus,
  useRegisterAdminCommands,
  useRegisterAdminRows,
  useAdminToast,
  type AdminCommand,
  type AdminRowController,
} from "../../app/admin-runtime";
import { BulkMoveDialog } from "./BulkMoveDialog";
import { buildItemsColumns } from "./items-columns";
import { ItemEditorDialog } from "./ItemEditorDialog";
import { ItemInspector } from "./ItemInspector";
import { ItemRowMenu, type ItemMenuAction } from "./ItemRowMenu";
import { NewItemDialog } from "./NewItemDialog";
import {
  ItemsBulkBar,
  ItemsBulkResult,
  ItemsEmpty,
  ItemsExportStrip,
  ItemsFeedback,
} from "./ItemsBulk";
import {
  ITEMS_FILTER_OPTIONS,
  ITEMS_LIMIT_OPTIONS,
  ITEMS_SORT_OPTIONS,
  ITEMS_STATUS_OPTIONS,
  MAX_BULK_ITEMS,
  buildItemsSearchParams,
  buildLocationIndex,
  canGoPrev,
  clearItemsFilters,
  hasActiveItemsFilters,
  isSortableItemsColumn,
  itemsQueryFromState,
  nextPage,
  parseItemsUrlState,
  prevPage,
  resolveItemLocation,
  setFilter,
  setItemsFilters,
  setLimit,
  setSearch,
  setSelectedItem,
  setSort,
  setTrashView,
  sortDirectionOf,
  type ItemsFilter,
  type ItemsScope,
  type ItemsSort,
  type ItemsUrlState,
} from "./items-model";
import "../../styles/views/items.css";

export type { ItemsScope };

/** 物品视图内部实现；低库存视图复用同一实现并固定 `filter=low`。 */
export interface ItemsWorkspaceProps {
  scope: ItemsScope;
}

/** 物品/低库存视图工作区。 */
export function ItemsWorkspace({ scope }: ItemsWorkspaceProps) {
  const [searchParams, setSearchParams] = useSearchParams();
  const online = useOnlineStatus();
  const canWrite = useCan("admin");
  const toast = useAdminToast();
  const state = useMemo(() => parseItemsUrlState(searchParams, scope), [searchParams, scope]);

  const applyState = useCallback(
    (next: ItemsUrlState, mode: "replace" | "push" = "replace") => {
      setSearchParams(buildItemsSearchParams(next, scope), { replace: mode === "replace" });
    },
    [scope, setSearchParams],
  );

  // URL 规范化：非法/多余参数回落默认值后清理地址栏，保证刷新与分享语义稳定。
  useEffect(() => {
    const canonical = buildItemsSearchParams(state, scope);
    if (canonical.toString() !== searchParams.toString()) {
      setSearchParams(canonical, { replace: true });
    }
  }, [state, scope, searchParams, setSearchParams]);

  // ---- 数据 ----
  const query = useMemo(() => itemsQueryFromState(state), [state]);
  const items = useAdminItemsQuery(query);
  const pages = useMemo(() => items.data?.pages ?? [], [items.data]);
  const rows = useMemo(() => pages.flatMap((page) => page.items), [pages]);
  const total = pages[0]?.total ?? rows.length;
  const lastPage = pages[pages.length - 1];
  const hasMore = lastPage?.hasMore ?? false;
  const nextCursor = lastPage?.nextCursor ?? null;
  const orderedIds = useMemo(() => rows.map((row) => row.id), [rows]);

  const tree = useSceneLocationTreeQuery(true);
  const locationIndex = useMemo(() => (tree.data ? buildLocationIndex(tree.data) : undefined), [tree.data]);
  const categoriesQuery = useCategoriesQuery();
  const tagsQuery = useTagsQuery();
  const roomOptions = useMemo(
    () => (tree.data?.rooms ?? []).map((room) => ({ value: room.id, label: room.name })),
    [tree.data],
  );
  const categoryOptions = useMemo(
    () => (categoriesQuery.data?.items ?? []).map((category) => ({ value: category.id, label: category.path })),
    [categoriesQuery.data],
  );
  const tagOptions = useMemo(
    () => (tagsQuery.data?.items ?? []).map((tag) => ({ value: tag.id, label: tag.name })),
    [tagsQuery.data],
  );

  // ---- 选择与行交互 ----
  const [searchDraft, setSearchDraft] = useState(state.q);
  const [selectedIds, setSelectedIds] = useState<ReadonlySet<string>>(() => new Set());
  const [selectionAnchor, setSelectionAnchor] = useState<string | null>(null);
  /**
   * 键盘高亮的 active 行：J/K 只移动它（本地状态、不写 URL、不 push 历史），
   * Enter/点击才打开 Inspector 并写一次 `?item=`；筛选变化时随选择一起清空。
   */
  const [activeRowId, setActiveRowId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ tone: "notice" | "error"; text: string } | null>(null);
  const [bulkResult, setBulkResult] = useState<BulkItemsResponse | null>(null);
  const [lastBulkRequest, setLastBulkRequest] = useState<BulkItemsRequest | null>(null);
  const [moveRequest, setMoveRequest] = useState<readonly string[] | null>(null);
  const [pendingDelete, setPendingDelete] = useState<{ ids: readonly string[]; label: string } | null>(null);
  const [editorItemId, setEditorItemId] = useState<string | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [rowMenu, setRowMenu] = useState<{ item: ItemSummaryDTO; x: number; y: number } | null>(null);
  const [exportJob, setExportJob] = useState<ExportJobResponse | null>(null);
  /** Inspector 展开态：行选中/深链才打开居中详情；关闭按钮收起。 */
  const [inspectorOpen, setInspectorOpen] = useState(false);

  useEffect(() => {
    if (state.item) setInspectorOpen(true);
  }, [state.item]);

  useEffect(() => {
    setSearchDraft(state.q);
  }, [state.q]);

  // 筛选/排序/游标变化后清空选择：选中项与 active 行只在当前结果集内有意义。
  const filterSignature = [
    scope,
    state.q,
    state.filter,
    state.sort,
    state.limit,
    state.room ?? "",
    state.category ?? "",
    state.categoryId ?? "",
    state.tag ?? "",
    state.tagId ?? "",
    state.status ?? "",
    state.favorite ? "fav" : "",
    state.borrowed ? "borrowed" : "",
    state.trash ? "trash" : "",
    state.cursor ?? "",
    state.prev.join(","),
  ].join("|");
  useEffect(() => {
    setSelectedIds(new Set());
    setSelectionAnchor(null);
    setActiveRowId(null);
  }, [filterSignature]);

  // 数据刷新后 active 行可能已不在结果集（删除/移动/筛选），及时清掉避免指向不存在的行。
  useEffect(() => {
    setActiveRowId((current) => (current && !orderedIds.includes(current) ? null : current));
  }, [orderedIds]);

  const bulk = useBulkItemsMutation();
  const exportMutation = useAdminExportMutation();
  const exportJobQuery = useJobQuery(exportJob?.taskJobId ?? null);
  const exportJobStatus = exportJobQuery.data?.job;
  const exportDownloadUrl =
    typeof exportJobStatus?.result?.["downloadUrl"] === "string"
      ? (exportJobStatus.result["downloadUrl"] as string)
      : null;

  const applySelection = useCallback((next: Set<string>) => {
    if (next.size > MAX_BULK_ITEMS) {
      setFeedback({ tone: "error", text: `一次最多批量处理 ${MAX_BULK_ITEMS} 件，请减少选择后重试。` });
      return;
    }
    setSelectedIds(next);
    setFeedback(null);
  }, []);

  const writeBlocked = !online ? "当前离线，写操作需要联网" : !canWrite ? "当前角色为只读" : null;

  const runBulk = useCallback(
    (request: BulkItemsRequest) => {
      setFeedback(null);
      bulk.mutate(request, {
        onSuccess: (result) => {
          setBulkResult(result);
          setLastBulkRequest(request);
          const failedIds = new Set(result.items.filter((row) => !row.ok).map((row) => row.itemId));
          setSelectedIds(new Set([...failedIds]));
          setSelectionAnchor(null);
          if (result.succeeded > 0) {
            toast.success(
              result.failed === 0
                ? `批量操作完成：${result.succeeded} 项成功`
                : `部分成功：${result.succeeded} 项成功 · ${result.failed} 项失败`,
            );
          }
        },
        onError: (error) => setFeedback({ tone: "error", text: describeAdminError(error) }),
      });
    },
    [bulk, toast],
  );

  const runBulkForIds = useCallback(
    (ids: readonly string[], action: BulkItemsRequest["action"], payload: BulkItemsRequest["payload"]) => {
      if (ids.length === 0) return;
      runBulk({ action, itemIds: [...ids], payload });
    },
    [runBulk],
  );

  const handleRowClick = (row: ItemSummaryDTO, event: React.MouseEvent<HTMLElement>) => {
    setActiveRowId(row.id);
    if (event.metaKey || event.ctrlKey) {
      setSelectionAnchor(row.id);
      applySelection(toggleSelected(selectedIds, row.id));
      return;
    }
    if (event.shiftKey) {
      applySelection(selectRange(orderedIds, selectionAnchor, row.id, selectedIds));
      setSelectionAnchor((current) => current ?? row.id);
      return;
    }
    // 普通点击：打开 Inspector（写 URL 一次，push 历史）。
    openItem(row.id);
  };

  const handleRowToggle = (row: ItemSummaryDTO, modifiers: { shiftKey: boolean }) => {
    setActiveRowId(row.id);
    if (modifiers.shiftKey) {
      applySelection(selectRange(orderedIds, selectionAnchor, row.id, selectedIds));
      setSelectionAnchor((current) => current ?? row.id);
      return;
    }
    applySelection(toggleSelected(selectedIds, row.id));
    setSelectionAnchor(row.id);
  };

  const handleToggleAll = () => {
    applySelection(toggleAllSelected(orderedIds, selectedIds));
  };

  const submitSearch = () => applyState(setSearch(state, searchDraft));
  const resetFilters = () => {
    setSearchDraft("");
    applyState(clearItemsFilters(state));
  };

  // ---- 导出 ----
  const runExport = useCallback(() => {
    setFeedback(null);
    exportMutation.mutate(
      {
        format: "csv",
        filters: {
          ...(state.q ? { q: state.q } : {}),
          ...(state.filter ? { filter: state.filter } : {}),
          ...(state.room ? { roomId: state.room } : {}),
          ...(state.categoryId ? { categoryId: state.categoryId } : {}),
          ...(state.category ? { category: state.category } : {}),
          ...(state.tagId ? { tagId: state.tagId } : {}),
          ...(state.tag ? { tag: state.tag } : {}),
          ...(state.status ? { status: state.status } : {}),
          ...(state.favorite ? { favorite: true } : {}),
          ...(state.borrowed ? { borrowed: true } : {}),
          ...(state.trash ? { trash: true } : {}),
          sort: state.sort,
        },
      },
      {
        onSuccess: (job) => {
          setExportJob(job);
          toast.success(`已创建导出任务（${job.taskJobId}）`);
        },
        onError: (error) => setFeedback({ tone: "error", text: describeAdminError(error) }),
      },
    );
  }, [
    exportMutation,
    state.q,
    state.filter,
    state.room,
    state.category,
    state.categoryId,
    state.tag,
    state.tagId,
    state.status,
    state.favorite,
    state.borrowed,
    state.trash,
    state.sort,
    toast,
  ]);

  // ---- 命令与行控制器（壳层分发 J/K/Space/Enter 与命令面板） ----
  // active 行优先取本地键盘高亮；没有键盘高亮时回落到 Inspector 选中项（点击/深链打开的行）。
  const effectiveActiveId = activeRowId ?? state.item;
  const activeIndex = rows.findIndex((row) => row.id === effectiveActiveId);
  const activeItem = activeIndex >= 0 ? rows[activeIndex] : null;

  const openItem = (id: string) => {
    setInspectorOpen(true);
    applyState(setSelectedItem(state, id), "push");
  };
  const rowController: AdminRowController = {
    rowCount: rows.length,
    activeIndex,
    selectedCount: selectedIds.size,
    setActiveIndex: (index) => {
      // J/K 只移动 active 行：本地状态 + replace，不打开 Inspector、不产生历史记录。
      if (index < 0) {
        setActiveRowId(null);
        return;
      }
      const row = rows[index];
      if (row) setActiveRowId(row.id);
    },
    toggleSelection: (index) => {
      const row = rows[index ?? activeIndex];
      if (row) handleRowToggle(row, { shiftKey: false });
    },
    openActive: () => {
      // Enter 才打开 Inspector，并 push 一次历史。
      const row = activeItem ?? rows[0];
      if (row) openItem(row.id);
    },
    clearSelection: () => {
      setSelectedIds(new Set());
      setSelectionAnchor(null);
    },
  };
  useRegisterAdminRows(rowController);

  const commands = useMemo<readonly AdminCommand[]>(() => {
    const list: AdminCommand[] = [
      {
        id: "create",
        label: "新建物品",
        group: "操作",
        icon: "plus",
        keywords: "添加 创建 new",
        disabled: !online || state.trash,
        run: () => setCreateOpen(true),
      },
      {
        id: "export",
        label: "导出当前筛选数据",
        group: "操作",
        icon: "download",
        keys: ["⌘", "E"],
        keywords: "下载 表格",
        disabled: exportMutation.isPending || !online,
        run: () => runExport(),
      },
      {
        id: "select-all",
        label: "全选已加载行",
        group: "操作",
        icon: "check",
        hint: `${orderedIds.length} 行`,
        keywords: "多选 勾选",
        run: () => applySelection(toggleAllSelected(orderedIds, selectedIds)),
      },
      {
        id: "refresh",
        label: "刷新物品表格",
        group: "操作",
        icon: "history",
        keywords: "重新加载",
        run: () => void items.refetch(),
      },
    ];
    // 当前行命令：E 编辑 active 行；escape 只在 Inspector 实际展示物品时注册，
    // 否则会挡住壳层 Esc 的最后一层（清除 active 行高亮）。
    if (activeItem) {
      list.push({
        id: "edit",
        label: "编辑当前物品",
        group: "当前对象",
        icon: "pencil",
        keys: ["E"],
        disabled: Boolean(writeBlocked),
        run: () => setEditorItemId(activeItem.id),
      });
    }
    if (state.item) {
      list.push({
        id: "escape",
        label: "关闭物品详情",
        group: "当前对象",
        icon: "close",
        keywords: "关闭 inspector",
        run: () => {
          setInspectorOpen(false);
          applyState(setSelectedItem(state, null));
        },
      });
    }
    return list;
  }, [activeItem, applySelection, exportMutation.isPending, items, online, orderedIds, runExport, selectedIds, state, writeBlocked]);

  useRegisterAdminCommands(commands);
  useAdminStatus({
    count: `已加载 ${rows.length} / 共 ${total}`,
    selectedCount: selectedIds.size,
    loading: items.isFetching,
    sync: !online ? "offline" : items.isFetching ? "syncing" : "synced",
  });

  const moveTargetIds = moveRequest ?? [];
  const columns = useMemo(
    () =>
      buildItemsColumns(locationIndex, {
        onMenu: (item, position) => setRowMenu({ item, x: position.x, y: position.y }),
        ...(state.trash
          ? { onRestore: (item: ItemSummaryDTO) => runBulkForIds([item.id], "restore", {}) }
          : {}),
        disabledReason: state.trash ? writeBlocked : null,
      }),
    [locationIndex, state.trash, writeBlocked, runBulkForIds],
  );
  const allSelected = areAllSelected(orderedIds, selectedIds);

  const rowMenuActions: readonly ItemMenuAction[] = rowMenu
    ? state.trash
      ? [
          {
            id: "open",
            label: "打开详情",
            icon: "arrowRight",
            onSelect: () => openItem(rowMenu.item.id),
          },
          {
            id: "restore",
            label: "恢复物品",
            icon: "history",
            disabledReason: writeBlocked ?? undefined,
            onSelect: () => runBulkForIds([rowMenu.item.id], "restore", {}),
          },
        ]
      : [
        {
          id: "open",
          label: "打开详情",
          icon: "arrowRight",
          onSelect: () => openItem(rowMenu.item.id),
        },
        {
          id: "edit",
          label: "编辑物品",
          icon: "pencil",
          disabledReason: writeBlocked ?? undefined,
          onSelect: () => setEditorItemId(rowMenu.item.id),
        },
        {
          id: "move",
          label: "移动到…",
          icon: "move",
          disabledReason: writeBlocked ?? undefined,
          onSelect: () => setMoveRequest([rowMenu.item.id]),
        },
        {
          id: "inbox",
          label: "移入待归位",
          icon: "pin",
          disabledReason: writeBlocked ?? undefined,
          onSelect: () => runBulkForIds([rowMenu.item.id], "move", { to: { inbox: true } }),
        },
        {
          id: "delete",
          label: "移入回收站",
          icon: "trash",
          danger: true,
          disabledReason: writeBlocked ?? undefined,
          onSelect: () => setPendingDelete({ ids: [rowMenu.item.id], label: rowMenu.item.name }),
        },
      ]
    : [];

  return (
    <div className="adm-view adm-items" data-testid={`admin-view-${scope === "low-stock" ? "low-stock" : "items"}`}>
      {!online && (
        <div className="adm-inline-notice" data-testid="admin-offline">
          离线 · 只读 — 已加载的内容可以继续浏览，联网后才能修改。
        </div>
      )}

      <FilterBar
        search={{
          value: searchDraft,
          onChange: setSearchDraft,
          onSubmit: submitSearch,
          placeholder:
            scope === "low-stock" ? "搜索低库存物品…" : "搜索物品名称 / 分类 / 位置关键词…",
          label: "搜索物品",
        }}
        filters={[
          ...(scope === "items" && !state.trash
            ? [
                {
                  id: "filter",
                  label: "快捷筛选",
                  value: state.filter,
                  options: ITEMS_FILTER_OPTIONS.map((option) => ({
                    value: option.value,
                    label: option.label,
                  })),
                  onChange: (value: string) => applyState(setFilter(state, value as ItemsFilter)),
                },
              ]
            : []),
          {
            id: "room",
            label: "房间",
            value: state.room ?? "",
            options: [{ value: "", label: "全部房间" }, ...roomOptions],
            onChange: (value: string) => applyState(setItemsFilters(state, { room: value || null })),
          },
          {
            id: "category",
            label: "分类",
            value: state.categoryId ?? "",
            options: [{ value: "", label: "全部分类" }, ...categoryOptions],
            onChange: (value: string) =>
              applyState(setItemsFilters(state, { categoryId: value || null, category: null })),
          },
          {
            id: "tag",
            label: "标签",
            value: state.tagId ?? "",
            options: [{ value: "", label: "全部标签" }, ...tagOptions],
            onChange: (value: string) =>
              applyState(setItemsFilters(state, { tagId: value || null, tag: null })),
          },
          {
            id: "status",
            label: "状态",
            value: state.status ?? "",
            options: [
              { value: "", label: "全部状态" },
              ...ITEMS_STATUS_OPTIONS.map((option) => ({ value: option.value, label: option.label })),
            ],
            onChange: (value: string) =>
              applyState(setItemsFilters(state, { status: (value || null) as ItemsUrlState["status"] })),
          },
          {
            id: "limit",
            label: "每页",
            value: String(state.limit),
            options: ITEMS_LIMIT_OPTIONS.map((limit) => ({ value: String(limit), label: `${limit} 条` })),
            onChange: (value: string) => applyState(setLimit(state, Number(value))),
          },
        ]}
        sort={{
          value: state.sort,
          options: ITEMS_SORT_OPTIONS.map((option) => ({ value: option.value, label: option.label })),
          onChange: (value: string) => {
            if (value === state.sort) return;
            applyState(setSort(state, value as ItemsSort));
          },
        }}
        count={{ total, loaded: rows.length }}
        onReset={resetFilters}
        resetDisabled={!hasActiveItemsFilters(state, scope)}
        loading={items.isFetching && !items.isPending}
        tools={
          <div className="adm-chips" data-testid="admin-filter-views">
            <button
              type="button"
              className={`chip ${state.trash ? "" : "chip--tinted"}`}
              aria-pressed={!state.trash}
              onClick={() => applyState(setTrashView(state, false))}
              data-testid="admin-filter-view-all"
            >
              全部物品
            </button>
            <button
              type="button"
              className={`chip ${state.trash ? "chip--tinted" : ""}`}
              aria-pressed={state.trash}
              onClick={() => applyState(setTrashView(state, true))}
              data-testid="admin-filter-view-trash"
            >
              回收站
            </button>
            {!state.trash && (
              <>
                <button
                  type="button"
                  className={`chip ${state.favorite ? "chip--tinted" : ""}`}
                  aria-pressed={state.favorite}
                  onClick={() => applyState(setItemsFilters(state, { favorite: !state.favorite }))}
                  data-testid="admin-filter-favorite"
                >
                  收藏
                </button>
                <button
                  type="button"
                  className={`chip ${state.borrowed ? "chip--tinted" : ""}`}
                  aria-pressed={state.borrowed}
                  onClick={() => applyState(setItemsFilters(state, { borrowed: !state.borrowed }))}
                  data-testid="admin-filter-borrowed"
                >
                  借出中
                </button>
              </>
            )}
            {state.room && (
              <button
                type="button"
                className="chip chip--tinted"
                onClick={() => applyState(setItemsFilters(state, { room: null }))}
                data-testid="admin-filter-room-clear"
              >
                房间筛选 ×
              </button>
            )}
            {state.categoryId && (
              <button
                type="button"
                className="chip chip--tinted"
                onClick={() => applyState(setItemsFilters(state, { categoryId: null }))}
                data-testid="admin-filter-category-clear"
              >
                分类筛选 ×
              </button>
            )}
            {state.tagId && (
              <button
                type="button"
                className="chip chip--tinted"
                onClick={() => applyState(setItemsFilters(state, { tagId: null }))}
                data-testid="admin-filter-tag-clear"
              >
                标签筛选 ×
              </button>
            )}
            {state.status && (
              <button
                type="button"
                className="chip chip--tinted"
                onClick={() => applyState(setItemsFilters(state, { status: null }))}
                data-testid="admin-filter-status-clear"
              >
                状态：{ITEM_STATUS_LABELS[state.status] ?? state.status} ×
              </button>
            )}
            {state.category && (
              <button
                type="button"
                className="chip chip--tinted"
                onClick={() => applyState(setItemsFilters(state, { category: null }))}
                data-testid="admin-filter-category-text-clear"
              >
                分类：{state.category} ×
              </button>
            )}
            {state.tag && (
              <button
                type="button"
                className="chip chip--tinted"
                onClick={() => applyState(setItemsFilters(state, { tag: null }))}
                data-testid="admin-filter-tag-text-clear"
              >
                标签：{state.tag} ×
              </button>
            )}
          </div>
        }
        actions={
          state.trash ? (
            <span className="adm-hint" data-testid="admin-items-trash-note">
              回收站保留 30 天，可批量恢复
            </span>
          ) : (
            <button
              type="button"
              className="btn btn--primary btn--sm"
              onClick={() => setCreateOpen(true)}
              disabled={!online}
              title={!online ? "当前离线，新建物品需要联网" : "新建物品（创建后进入待归位）"}
              data-testid="admin-items-create"
            >
              <Icon name="plus" size={13} strokeWidth={2.2} />
              新建物品
            </button>
          )
        }
        batchBar={
          <ItemsBulkBar
            count={selectedIds.size}
            loadedCount={rows.length}
            allSelected={allSelected}
            pending={bulk.isPending}
            disabledReason={writeBlocked}
            trashMode={state.trash}
            actions={{
              move: () => setMoveRequest([...selectedIds]),
              inbox: () => runBulkForIds([...selectedIds], "move", { to: { inbox: true } }),
              markStored: () => runBulkForIds([...selectedIds], "status", { status: "stored" }),
              restore: () => runBulkForIds([...selectedIds], "restore", {}),
              remove: () => setPendingDelete({ ids: [...selectedIds], label: `已选 ${selectedIds.size} 件物品` }),
              toggleAll: handleToggleAll,
              clear: () => {
                setSelectedIds(new Set());
                setSelectionAnchor(null);
              },
              close: () => {
                setSelectedIds(new Set());
                setSelectionAnchor(null);
              },
            }}
          />
        }
      />

      {feedback && <ItemsFeedback tone={feedback.tone} text={feedback.text} />}
      {bulkResult && (
        <ItemsBulkResult
          result={bulkResult}
          retryPending={bulk.isPending}
          onDismiss={() => {
            setBulkResult(null);
            setLastBulkRequest(null);
          }}
          onRetryFailed={
            lastBulkRequest
              ? () => {
                  const failedIds = bulkResult.items.filter((row) => !row.ok).map((row) => row.itemId);
                  if (failedIds.length === 0) return;
                  setSelectedIds(new Set(failedIds));
                  runBulk({ ...lastBulkRequest, itemIds: failedIds });
                }
              : undefined
          }
        />
      )}
      {exportJob && (
        <ItemsExportStrip
          jobId={exportJob.taskJobId}
          status={exportJobStatus?.status ?? exportJob.status}
          progress={exportJobStatus?.progress ?? exportJob.progress}
          downloadUrl={exportDownloadUrl}
          onDismiss={() => setExportJob(null)}
        />
      )}

      {items.isError && (
        <div className="adm-error" role="alert" data-testid="admin-error">
          <strong>加载失败</strong>
          <p className="adm-hint">{describeAdminError(items.error)}</p>
          <button type="button" className="btn btn--ghost btn--sm" onClick={() => void items.refetch()}>
            重试
          </button>
        </div>
      )}

      <DataTable
        ariaLabel={scope === "low-stock" ? "低库存物品表格" : "物品表格"}
        columns={columns}
        rows={rows}
        rowKey={(row) => row.id}
        density={state.density ?? undefined}
        selectable
        selectedIds={selectedIds}
        activeId={effectiveActiveId}
        allSelected={allSelected}
        onToggleAll={handleToggleAll}
        sort={{ id: state.sort, dir: sortDirectionOf(state.sort) }}
        onSortChange={(columnId) => {
          if (!isSortableItemsColumn(columnId)) return;
          applyState(setSort(state, columnId));
        }}
        onRowClick={handleRowClick}
        onRowToggle={handleRowToggle}
        onRowOpen={(row) => openItem(row.id)}
        onRowDoubleClick={(row) => setEditorItemId(row.id)}
        onRowContextMenu={(row, position) => setRowMenu({ item: row, x: position.x, y: position.y })}
        loading={items.isPending}
        rowLabel={(row) => row.name}
        empty={
          <ItemsEmpty
            filtersActive={hasActiveItemsFilters(state, scope)}
            onClearFilters={resetFilters}
            onAddHint={
              state.trash ? (
                <span className="adm-hint">回收站里没有物品；删除的物品会在这里保留 30 天。</span>
              ) : (
                <button
                  type="button"
                  className="btn btn--primary btn--sm"
                  onClick={() => setCreateOpen(true)}
                  disabled={!online}
                  title={!online ? "当前离线，新建物品需要联网" : "新建物品"}
                  data-testid="admin-empty-create"
                >
                  新建物品
                </button>
              )
            }
          />
        }
        footer={
          <Pager
            total={total}
            loaded={rows.length}
            hasMore={hasMore}
            nextLoading={items.isFetchingNextPage}
            onPrev={canGoPrev(state) ? () => applyState(prevPage(state)) : undefined}
            onNext={hasMore ? () => applyState(nextPage(state, nextCursor)) : undefined}
          />
        }
      />

      <ItemInspector
        open={inspectorOpen}
        itemId={state.item}
        locationIndex={locationIndex}
        online={online}
        canWrite={canWrite}
        onClose={() => {
          setInspectorOpen(false);
          applyState(setSelectedItem(state, null));
        }}
        onMove={(item) => setMoveRequest([item.id])}
        onMoveToInbox={(item) => runBulkForIds([item.id], "move", { to: { inbox: true } })}
        onDelete={(item) => setPendingDelete({ ids: [item.id], label: item.name })}
        onOpenInClient={(item: ItemDTO) => window.location.assign(`/items/${item.id}`)}
      />

      <BulkMoveDialog
        open={moveRequest !== null}
        count={moveTargetIds.length}
        pending={bulk.isPending}
        onClose={() => setMoveRequest(null)}
        onConfirm={(cellKey) => {
          setMoveRequest(null);
          runBulkForIds(moveTargetIds, "move", { to: { cellKey } });
        }}
      />

      <DesktopDialog
        open={pendingDelete !== null}
        title="移入回收站"
        subtitle={pendingDelete?.label}
        size="sm"
        onClose={() => setPendingDelete(null)}
        footer={
          <>
            <button
              type="button"
              className="btn btn--ghost"
              onClick={() => setPendingDelete(null)}
              data-testid="admin-dialog-cancel"
            >
              取消
            </button>
            <button
              type="button"
              className="btn btn--danger"
              disabled={bulk.isPending}
              onClick={() => {
                const target = pendingDelete;
                setPendingDelete(null);
                if (target) runBulkForIds(target.ids, "delete", {});
              }}
              data-testid="admin-dialog-submit"
            >
              {bulk.isPending ? "正在移入…" : "移入回收站"}
            </button>
          </>
        }
      >
        <div data-testid="admin-items-delete-confirm">
          <p className="adm-hint">
            将 {pendingDelete?.ids.length ?? 0} 件物品移入回收站：回收站保留 30 天，可恢复；不级联删除照片、模型或库存记录。
          </p>
        </div>
      </DesktopDialog>

      <ItemEditorDialog
        itemId={editorItemId}
        online={online}
        canWrite={canWrite}
        onClose={() => setEditorItemId(null)}
        onSaved={(item) => {
          setFeedback({ tone: "notice", text: `已保存「${item.name}」的修改。` });
          toast.success(`已保存「${item.name}」`);
        }}
      />

      <NewItemDialog
        open={createOpen}
        online={online}
        onClose={() => setCreateOpen(false)}
        onCreated={(item) => {
          // 创建走 feature 层 mutation（只失效 items.list/admin.stats），管理台表格查询键不同，主动 refetch 当前筛选列表。
          void items.refetch();
          setFeedback({
            tone: "notice",
            text: `已创建「${item.name}」；可在表格中用「移动到…」归位。`,
          });
          toast.success(`已创建「${item.name}」`);
        }}
      />

      {rowMenu && (
        <ItemRowMenu
          open
          position={{ x: rowMenu.x, y: rowMenu.y }}
          title={rowMenu.item.name}
          subtitle={resolveItemLocation(rowMenu.item, locationIndex).primary}
          actions={rowMenuActions}
          onClose={() => setRowMenu(null)}
        />
      )}
    </div>
  );
}

/** 物品视图（路由默认导出）。 */
export function ItemsView() {
  return <ItemsWorkspace scope="items" />;
}

export default ItemsView;
