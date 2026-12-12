/**
 * 管理台「柜子」视图：列表 + 筛选排序 + Inspector + 新建/编辑/复制/删除 + 柜内 3D。
 *
 * 数据：`GET /cabinets`、`GET /rooms`、`GET /locations/tree`（物品数聚合）。
 * 写：`POST/PATCH/DELETE /cabinets`、`POST /cabinets/:id/copy`、结构 validate/apply。
 * 删除只接受 `strategy=inbox`：物品与收纳盒进入待归位，绝不级联删除。
 * 视图只持有 URL 状态与对话框开关；业务规则全部来自 `features/cabinet` 与 `features/admin`。
 */
import { useCallback, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import type { CabinetDTO, CabinetDeleteResponse } from "@guiwei/shared";

import { Icon } from "../../../lib/icons";
import { EmptyState } from "../../../components/Bits";
import { DataTable, type DataTableColumn } from "../../../components/desktop/DataTable";
import { FilterBar } from "../../../components/desktop/FilterBar";
import { PageState } from "../../../app/states/PageState";
import { useOnlineStatus } from "../../../data/index";
import {
  useRegisterAdminCommands,
  useRegisterAdminRows,
  useAdminStatus,
  type AdminCommand,
  type AdminRowController,
} from "../../app/admin-runtime";
import { useCabinetListQuery, useRoomsQuery } from "../../../features/rooms/queries";
import { useSceneLocationTreeQuery } from "../../../features/cabinet/scene/queries";
import { formatDateTime } from "../../../features/admin/model";
import { TableRowAction } from "../../../components/ui";
import { CabinetFormDialog } from "./CabinetFormDialog";
import { Cabinet3DDialog } from "./Cabinet3DDialog";
import { CabinetInspector } from "./CabinetInspector";
import { CabinetCopyButton } from "./CabinetCopyButton";
import { CabinetDeleteDialog } from "./CabinetDeleteDialog";
import {
  CABINET_SORT_OPTIONS,
  cabinetCells,
  cabinetCountLabel,
  cabinetDimLabel,
  cabinetTemplateLabel,
  defaultRoomId,
  filterCabinets,
  nextCabinetSort,
  parseCabinetViewState,
  writeCabinetViewState,
  type CabinetSort,
  type CabinetViewState,
} from "./cabinet-view-model";
import "../../styles/views/cabinets.css";

/** 柜子视图。 */
export default function CabinetsView() {
  const [searchParams, setSearchParams] = useSearchParams();
  const state = parseCabinetViewState(searchParams);
  const online = useOnlineStatus();
  const cabinetsQuery = useCabinetListQuery();
  const roomsQuery = useRoomsQuery();
  const treeQuery = useSceneLocationTreeQuery(true);

  const [searchInput, setSearchInput] = useState(state.q);
  const [editor, setEditor] = useState<{ cabinet: CabinetDTO | null } | null>(null);
  const [viewTarget, setViewTarget] = useState<CabinetDTO | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<CabinetDTO | null>(null);
  const [feedback, setFeedback] = useState<{ tone: "notice" | "error"; text: string } | null>(
    null,
  );

  const rooms = roomsQuery.data?.items ?? [];
  const allCabinets = cabinetsQuery.data?.items ?? [];
  const rows = useMemo(
    () => filterCabinets(allCabinets, rooms, state),
    [allCabinets, rooms, state],
  );
  const roomNames = useMemo(() => new Map(rooms.map((room) => [room.id, room.name])), [rooms]);
  const itemCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const room of treeQuery.data?.rooms ?? []) {
      for (const cabinet of room.cabinets) {
        let total = 0;
        for (const cell of cabinet.cells) {
          total += cell.itemCount;
          for (const container of cell.containers) total += container.itemCount;
        }
        counts.set(cabinet.id, total);
      }
    }
    return counts;
  }, [treeQuery.data]);

  const selected = state.selectedId
    ? (allCabinets.find((cabinet) => cabinet.id === state.selectedId) ?? null)
    : null;
  const pending = cabinetsQuery.isPending || roomsQuery.isPending;
  const error = cabinetsQuery.error ?? roomsQuery.error;

  // URL 是视图状态唯一来源：函数式更新保证连续操作不会互相覆盖旧快照。
  const update = useCallback(
    (patch: Partial<CabinetViewState>) => {
      setSearchParams(
        (previous) => writeCabinetViewState(previous, { ...parseCabinetViewState(previous), ...patch }),
        { replace: true },
      );
    },
    [setSearchParams],
  );

  const activeIndex = state.selectedId ? rows.findIndex((row) => row.id === state.selectedId) : -1;

  const openEditor = (cabinet: CabinetDTO | null) => {
    setFeedback(null);
    setEditor({ cabinet });
  };

  const openDelete = (cabinet: CabinetDTO) => {
    if (!online) {
      setFeedback({ tone: "error", text: "离线时只能查看，联网后才能删除柜子。" });
      return;
    }
    setFeedback(null);
    setDeleteTarget(cabinet);
  };

  const handleCopied = (cabinetName: string) => {
    setFeedback({
      tone: "notice",
      text: `已复制柜子「${cabinetName}」：只复制结构与属性，不含物品与收纳盒。`,
    });
  };

  const handleDeleted = (result: CabinetDeleteResponse, name: string) => {
    setDeleteTarget(null);
    update({ selectedId: null });
    setFeedback({
      tone: "notice",
      text: `已删除柜子「${name}」：${result.movedItems} 件物品、${result.movedContainers} 个收纳盒进入待归位，30 天内可在回收站恢复。`,
    });
  };

  const commands = useMemo<AdminCommand[]>(() => {
    const list: AdminCommand[] = [
      {
        id: "create",
        label: "新建柜子",
        group: "操作",
        icon: "plus",
        keywords: "柜体 模板",
        disabled: !online,
        run: () => openEditor(null),
      },
      {
        id: "refresh",
        label: "刷新柜子列表",
        group: "操作",
        icon: "history",
        run: () => {
          void cabinetsQuery.refetch();
          void roomsQuery.refetch();
          void treeQuery.refetch();
        },
      },
    ];
    if (selected) {
      list.push(
        {
          id: "edit",
          label: `编辑「${selected.name}」`,
          group: "操作",
          icon: "pencil",
          keys: ["E"],
          disabled: !online,
          run: () => openEditor(selected),
        },
        {
          id: "view-3d",
          label: `3D 查看「${selected.name}」`,
          group: "操作",
          icon: "cube",
          run: () => setViewTarget(selected),
        },
        {
          id: "escape",
          label: "关闭柜子详情",
          group: "操作",
          icon: "close",
          run: () => update({ selectedId: null }),
        },
      );
    }
    return list;
  }, [online, selected, cabinetsQuery, roomsQuery, treeQuery]);

  const controller = useMemo<AdminRowController>(
    () => ({
      rowCount: rows.length,
      activeIndex,
      selectedCount: 0,
      setActiveIndex: (index) => {
        const row = rows[index];
        if (row) update({ selectedId: row.id });
      },
      toggleSelection: () => undefined,
      openActive: () => {
        const row = activeIndex >= 0 ? rows[activeIndex] : null;
        if (row) openEditor(row);
      },
      clearSelection: () => update({ selectedId: null }),
    }),
    [rows, activeIndex],
  );

  useRegisterAdminRows(controller);
  useRegisterAdminCommands(commands);
  useAdminStatus({
    count: cabinetCountLabel(rows.length, allCabinets.length),
    loading: cabinetsQuery.isFetching,
    sync: cabinetsQuery.isFetching ? "syncing" : "synced",
  });

  const columns = useMemo<DataTableColumn<CabinetDTO>[]>(
    () => [
      {
        id: "name",
        header: "名称",
        minWidth: 200,
        sortable: true,
        render: (cabinet) => (
          <span className="adm-cell adm-cell--name adm-cell--name-strong">
            <strong className="u-clamp-1" title={cabinet.name}>{cabinet.name}</strong>
            <span className="adm-cell__sub">{cabinetTemplateLabel(cabinet.template)}</span>
          </span>
        ),
      },
      {
        id: "room",
        header: "房间",
        width: 130,
        sortable: true,
        render: (cabinet) => roomNames.get(cabinet.roomId) ?? "未知房间",
      },
      {
        id: "dims",
        header: "尺寸",
        width: 160,
        render: (cabinet) => cabinetDimLabel(cabinet),
      },
      {
        id: "cells",
        header: "格位",
        width: 80,
        align: "right",
        sortable: true,
        render: (cabinet) => cabinetCells(cabinet),
      },
      {
        id: "items",
        header: "物品数",
        width: 90,
        align: "right",
        priority: "low",
        render: (cabinet) =>
          itemCounts.has(cabinet.id) ? (
            <span title="按位置树统计：格位直接物品 + 顶层收纳盒直接物品">
              {itemCounts.get(cabinet.id)}
            </span>
          ) : (
            <span className="adm-muted">—</span>
          ),
      },
      {
        id: "updated",
        header: "更新时间",
        width: 160,
        sortable: true,
        priority: "low",
        render: (cabinet) => (
          <span className="adm-muted">{formatDateTime(cabinet.updatedAt)}</span>
        ),
      },
      {
        id: "actions",
        header: "操作",
        width: 188,
        // 关键操作列固定在右侧：1280/1024 档横向滚动时仍可见（表格固定列契约）。
        pin: "right",
        render: (cabinet) => (
          <span className="adm-row-actions">
            <TableRowAction
              onClick={() => setViewTarget(cabinet)}
              testId={`admin-cabinet-3d-${cabinet.id}`}
            >
              3D
            </TableRowAction>
            <TableRowAction
              disabled={!online}
              onClick={() => openEditor(cabinet)}
              testId={`admin-cabinet-edit-${cabinet.id}`}
            >
              编辑
            </TableRowAction>
            <TableRowAction
              tone="danger"
              disabled={!online}
              onClick={() => openDelete(cabinet)}
              testId={`admin-cabinet-delete-${cabinet.id}`}
            >
              删除
            </TableRowAction>
          </span>
        ),
      },
    ],
    [itemCounts, online, roomNames],
  );

  const sortOptions = useMemo(
    () =>
      CABINET_SORT_OPTIONS.flatMap((option) => [
        { value: `${option.value}:asc`, label: `${option.label} ↑` },
        { value: `${option.value}:desc`, label: `${option.label} ↓` },
      ]),
    [],
  );

  const resetFilters = () => {
    setSearchInput("");
    update({ q: "", roomId: "", sort: "updated", dir: "desc", selectedId: null });
  };

  return (
    <div className="adm-view cab-view" data-testid="admin-view-cabinets" data-admin-view="cabinets">
      <FilterBar
        testId="admin-filter-cabinets"
        ariaLabel="柜子筛选与排序"
        search={{
          value: searchInput,
          onChange: setSearchInput,
          onSubmit: () => update({ q: searchInput.trim(), selectedId: null }),
          placeholder: "搜索柜子名称、房间或模板…",
          label: "搜索柜子",
        }}
        filters={[
          {
            id: "room",
            label: "房间",
            value: state.roomId,
            variant: "select",
            options: [
              { value: "", label: "全部房间" },
              ...rooms.map((room) => ({ value: room.id, label: room.name })),
            ],
            onChange: (roomId) => update({ roomId, selectedId: null }),
          },
        ]}
        sort={{
          value: `${state.sort}:${state.dir}`,
          options: sortOptions,
          onChange: (value) => {
            const [sort, dir] = value.split(":") as [CabinetSort, "asc" | "desc"];
            update({ sort, dir });
          },
        }}
        count={{ total: allCabinets.length, loaded: rows.length, label: cabinetCountLabel(rows.length, allCabinets.length) }}
        onReset={resetFilters}
        resetDisabled={
          !state.q && !state.roomId && state.sort === "updated" && state.dir === "desc"
        }
        loading={cabinetsQuery.isFetching}
        actions={
          <>
            <button
              type="button"
              className="btn btn--ghost btn--sm"
              onClick={() => {
                void cabinetsQuery.refetch();
                void roomsQuery.refetch();
                void treeQuery.refetch();
              }}
              data-testid="admin-cabinets-refresh"
            >
              <Icon name="history" size={14} strokeWidth={2} />
              刷新
            </button>
            <button
              type="button"
              className="btn btn--primary btn--sm"
              disabled={!online || rooms.length === 0}
              onClick={() => openEditor(null)}
              data-testid="admin-cabinet-create"
            >
              <Icon name="plus" size={14} strokeWidth={2.2} />
              新建柜子
            </button>
          </>
        }
      />

      {feedback && (
        <div
          className={`state-banner adm-feedback${feedback.tone === "error" ? " adm-feedback--error" : ""}`}
          role={feedback.tone === "error" ? "alert" : "status"}
          data-testid="admin-feedback"
          data-tone={feedback.tone}
        >
          <span className="adm-feedback__text">{feedback.text}</span>
          <button type="button" className="btn btn--ghost btn--sm" onClick={() => setFeedback(null)}>
            收起
          </button>
        </div>
      )}

      {pending && allCabinets.length === 0 ? (
        <PageState state="loading" title="正在加载柜子与房间…" />
      ) : error && allCabinets.length === 0 ? (
        <PageState
          state="error"
          error={error}
          title="柜子列表加载失败"
          actionLabel="重试"
          onAction={() => {
            void cabinetsQuery.refetch();
            void roomsQuery.refetch();
          }}
        />
      ) : allCabinets.length === 0 ? (
        <EmptyState
          icon="door"
          title="还没有柜子"
          caption={
            rooms.length === 0
              ? "柜子要放进一个房间。先到客户端创建房间，再回来新建柜子。"
              : "新建柜子后，这里可以编辑结构、查看柜内 3D 与删除（物品进入待归位）。"
          }
          action={
            rooms.length > 0 ? (
              <button
                type="button"
                className="btn btn--primary btn--sm"
                onClick={() => openEditor(null)}
              >
                新建第一个柜子
              </button>
            ) : undefined
          }
        />
      ) : (
        <DataTable
          columns={columns}
          rows={rows}
          rowKey={(cabinet) => cabinet.id}
          activeId={state.selectedId}
          onRowClick={(cabinet) => update({ selectedId: cabinet.id })}
          onRowOpen={(cabinet) => openEditor(cabinet)}
          onSortChange={(columnId) => {
            const sort = columnId as CabinetSort;
            const next = nextCabinetSort(state, sort);
            update(next);
          }}
          sort={{ id: state.sort, dir: state.dir }}
          empty={
            <EmptyState
              icon="search"
              title="没有匹配的柜子"
              caption="换一个关键词或房间筛选，或清除筛选后重试。"
              action={
                <button type="button" className="btn btn--ghost btn--sm" onClick={resetFilters}>
                  清除筛选
                </button>
              }
            />
          }
          ariaLabel="柜子列表"
          rowLabel={(cabinet) => `柜子 ${cabinet.name}`}
          minWidth={980}
          footer={
            <span className="adm-table__footnote">
              物品数按位置树统计（格位直接物品 + 顶层收纳盒直接物品）；删除柜子时物品进入待归位。
            </span>
          }
        />
      )}

      <CabinetInspector
        open={selected !== null}
        cabinet={selected}
        rooms={rooms}
        itemCount={selected ? (itemCounts.get(selected.id) ?? null) : null}
        onClose={() => update({ selectedId: null })}
        onEdit={(cabinet) => openEditor(cabinet)}
        onView3D={(cabinet) => setViewTarget(cabinet)}
        onDelete={openDelete}
        copyAction={
          selected ? (
            <CabinetCopyButton
              cabinet={selected}
              disabled={!online}
              onCopied={handleCopied}
              onError={(message) => setFeedback({ tone: "error", text: message })}
            />
          ) : undefined
        }
      />

      <CabinetFormDialog
        open={editor !== null}
        cabinet={editor?.cabinet ?? null}
        rooms={rooms}
        defaultRoomId={defaultRoomId(rooms)}
        onClose={() => setEditor(null)}
        onSaved={(message) => setFeedback({ tone: "notice", text: message })}
      />

      <Cabinet3DDialog
        cabinetId={viewTarget?.id ?? null}
        cabinetName={viewTarget?.name ?? ""}
        onClose={() => setViewTarget(null)}
      />

      {deleteTarget && (
        <CabinetDeleteDialog
          cabinet={deleteTarget}
          online={online}
          onClose={() => setDeleteTarget(null)}
          onDeleted={handleDeleted}
          onError={(message) => setFeedback({ tone: "error", text: message })}
        />
      )}
    </div>
  );
}
