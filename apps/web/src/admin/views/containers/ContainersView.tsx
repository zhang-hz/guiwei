/**
 * 管理台「收纳盒」视图：列表 + 柜子筛选 + Inspector + 编辑/叠放/移动/删除 + 所属柜体 3D。
 *
 * 数据：`GET /containers`（可按柜体筛选）。
 * 写：canonical `features/cabinet/mutations`（id 绑定 + If-Match）：名称/类型/颜色/容量/内部隔板、
 * 叠放坐标、整体移动、软删除。容量只展示，不参与裁决。
 * 交互：点击行打开右侧 Inspector；Enter/双击打开编辑收纳盒对话框；J/K 只移动 active 行。
 */
import { useCallback, useMemo, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import type { ContainerDTO } from "@guiwei/shared";

import { Icon } from "../../../lib/icons";
import { EmptyState } from "../../../components/Bits";
import { DataTable, type DataTableColumn } from "../../../components/desktop/DataTable";
import { FilterBar } from "../../../components/desktop/FilterBar";
import { PageState } from "../../../app/states/PageState";
import { Banner } from "../../../components/layout/Banner";
import { useOnlineStatus } from "../../../data/index";
import {
  useAdminStatus,
  useRegisterAdminCommands,
  useRegisterAdminRows,
  type AdminCommand,
  type AdminRowController,
} from "../../app/admin-runtime";
import { useCabinetListQuery } from "../../../features/rooms/queries";
import { useAdminContainersQuery } from "../../../features/admin/queries";
import { TableRowAction } from "../../../components/ui";
import { ContainerInspector } from "./ContainerInspector";
import { ContainerEditDialog } from "./ContainerEditDialog";
import { ContainerLayoutDialog } from "./ContainerLayoutDialog";
import { ContainerMoveDialog } from "./ContainerMoveDialog";
import { ContainerDeleteDialog } from "./ContainerDeleteDialog";
import { NewContainerDialog } from "./NewContainerDialog";
import { Cabinet3DDialog } from "../cabinets/Cabinet3DDialog";
import {
  containerCapacityText,
  containerContentText,
  containerCountLabel,
  containerKindLabel,
  canEditPlacement,
  containerLocationText,
  containerPlacementText,
  filterContainers,
  parseContainerViewState,
  withCabinetName,
  writeContainerViewState,
  type ContainerViewState,
} from "./container-view-model";
import "../../styles/views/containers.css";
import styles from "../../../components/screens/AdminContainers.module.css";

/** 收纳盒视图。 */
export default function ContainersView() {
  const [searchParams, setSearchParams] = useSearchParams();
  const state = parseContainerViewState(searchParams);
  const online = useOnlineStatus();
  const navigate = useNavigate();
  const cabinetsQuery = useCabinetListQuery();
  const containersQuery = useAdminContainersQuery(
    state.cabinetId ? { cabinetId: state.cabinetId } : {},
  );

  const [searchInput, setSearchInput] = useState(state.q);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [editId, setEditId] = useState<string | null>(null);
  const [moveTarget, setMoveTarget] = useState<ContainerDTO | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<ContainerDTO | null>(null);
  const [view3DTarget, setView3DTarget] = useState<ContainerDTO | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [feedback, setFeedback] = useState<{ tone: "notice" | "error"; text: string } | null>(
    null,
  );

  const cabinets = cabinetsQuery.data?.items ?? [];
  const cabinetNames = useMemo(
    () => new Map(cabinets.map((cabinet) => [cabinet.id, cabinet.name])),
    [cabinets],
  );
  const allContainers = containersQuery.data?.items ?? [];
  const rows = useMemo(
    () => filterContainers(allContainers, cabinetNames, state),
    [allContainers, cabinetNames, state],
  );
  const selected = state.detailId
    ? (allContainers.find((container) => container.id === state.detailId) ?? null)
    : null;
  const activeRow = activeId ? (rows.find((container) => container.id === activeId) ?? null) : null;
  const editTarget = editId
    ? (allContainers.find((container) => container.id === editId) ?? null)
    : null;
  const layoutTarget = state.layoutId
    ? (allContainers.find((container) => container.id === state.layoutId) ?? null)
    : null;
  const activeIndex = activeRow ? rows.findIndex((container) => container.id === activeRow.id) : -1;

  // URL 是视图状态唯一来源：函数式更新保证连续操作不会互相覆盖旧快照。
  const update = useCallback(
    (patch: Partial<ContainerViewState>) => {
      setSearchParams(
        (previous) =>
          writeContainerViewState(previous, {
            ...parseContainerViewState(previous),
            ...patch,
          }),
        { replace: true },
      );
    },
    [setSearchParams],
  );

  const openLayout = (container: ContainerDTO) => {
    if (!online) {
      setFeedback({ tone: "error", text: "离线时只能查看，联网后才能调整叠放布局。" });
      return;
    }
    setFeedback(null);
    // 一次 URL 更新同时写 Inspector 选中与对话框目标，避免同一次点击里两次
    // setSearchParams 互相覆盖（函数式更新在 react-router 中仍以同一份 location 起算）。
    update({ layoutId: container.id, detailId: container.id });
  };

  const openEdit = (container: ContainerDTO) => {
    if (!online) {
      setFeedback({ tone: "error", text: "离线时只能查看，联网后才能编辑收纳盒。" });
      return;
    }
    setFeedback(null);
    setEditId(container.id);
    update({ detailId: container.id });
  };

  const openMove = (container: ContainerDTO) => {
    if (!online) {
      setFeedback({ tone: "error", text: "离线时只能查看，联网后才能移动收纳盒。" });
      return;
    }
    setFeedback(null);
    setMoveTarget(container);
  };

  const openDelete = (container: ContainerDTO) => {
    if (!online) {
      setFeedback({ tone: "error", text: "离线时只能查看，联网后才能删除收纳盒。" });
      return;
    }
    setFeedback(null);
    setDeleteTarget(container);
  };

  const openView3D = (container: ContainerDTO) => {
    setFeedback(null);
    setView3DTarget(container);
  };

  const commands = useMemo<AdminCommand[]>(() => {
    const list: AdminCommand[] = [
      {
        id: "create",
        label: "新建收纳盒",
        group: "操作",
        icon: "plus",
        keywords: "收纳盒 新建 格位",
        disabled: !online,
        run: () => {
          setFeedback(null);
          setCreateOpen(true);
        },
      },
      {
        id: "refresh",
        label: "刷新收纳盒列表",
        group: "操作",
        icon: "history",
        run: () => void containersQuery.refetch(),
      },
    ];
    if (selected) {
      list.push(
        {
          id: "edit",
          label: `编辑收纳盒「${selected.name}」`,
          group: "操作",
          icon: "pencil",
          keys: ["E"],
          disabled: !online,
          run: () => openEdit(selected),
        },
        ...(canEditPlacement(selected)
          ? [
              {
                id: "stack",
                label: `叠放布局「${selected.name}」`,
                group: "操作",
                icon: "grid",
                disabled: !online,
                run: () => openLayout(selected),
              } satisfies AdminCommand,
            ]
          : []),
        {
          id: "move",
          label: `移动「${selected.name}」`,
          group: "操作",
          icon: "layers",
          disabled: !online,
          run: () => openMove(selected),
        },
        {
          id: "escape",
          label: "关闭收纳盒详情",
          group: "操作",
          icon: "close",
          run: () => update({ detailId: null }),
        },
      );
    }
    return list;
  }, [selected, online, containersQuery]);

  const controller = useMemo<AdminRowController>(
    () => ({
      rowCount: rows.length,
      activeIndex,
      selectedCount: 0,
      // J/K 只移动 active 行，不打开详情/对话框。
      setActiveIndex: (index) => {
        const row = rows[index];
        if (row) setActiveId(row.id);
      },
      toggleSelection: () => undefined,
      // Enter 打开编辑收纳盒对话框；叠放与移动仍需显式选择对应动作。
      openActive: () => {
        if (activeRow) openEdit(activeRow);
      },
      clearSelection: () => {
        setActiveId(null);
        update({ detailId: null });
      },
    }),
    [rows, activeIndex, activeRow, online],
  );

  useRegisterAdminRows(controller);
  useRegisterAdminCommands(commands);
  useAdminStatus({
    count: containerCountLabel(rows.length, allContainers.length),
    loading: containersQuery.isFetching,
    sync: containersQuery.isFetching ? "syncing" : "synced",
  });

  const resetFilters = () => {
    setSearchInput("");
    update({ q: "", cabinetId: "", detailId: null });
  };

  const columns = useMemo<DataTableColumn<ContainerDTO>[]>(
    () => [
      {
        id: "name",
        header: "名称",
        minWidth: 180,
        render: (container) => (
          <span className="adm-cell adm-cell--name">
            <strong className="u-clamp-1" title={container.name}>{container.name}</strong>
            <span className="adm-cell__sub">
              {containerKindLabel(container.kind)} · 版本 v{container.version}
            </span>
          </span>
        ),
      },
      {
        id: "kind",
        header: "类型",
        width: 96,
        priority: "low",
        render: (container) => (
          <span className="badge">{containerKindLabel(container.kind)}</span>
        ),
      },
      {
        id: "location",
        header: "位置路径",
        minWidth: 200,
        render: (container) => {
          const enriched = withCabinetName(container, cabinetNames);
          return (
            <span className="adm-cell">
              <span className="adm-cell__location u-clamp-1" title={containerLocationText(enriched)}>
                {containerLocationText(enriched)}
              </span>
              <span className="adm-cell__sub">{containerPlacementText(enriched)}</span>
            </span>
          );
        },
      },
      {
        id: "capacity",
        header: "容量（展示）",
        width: 140,
        render: (container) => (
          <span
            className={styles.capacity}
            data-over={container.capacity && container.capacity.over > 0 ? "1" : undefined}
            title="容量只展示，不阻止移动或保存"
          >
            {containerCapacityText(container)}
          </span>
        ),
      },
      {
        id: "content",
        header: "物品数",
        width: 110,
        align: "right",
        render: (container) => containerContentText(container),
      },
      {
        id: "actions",
        header: "操作",
        width: 244,
        pin: "right",
        render: (container) => (
          <span className="adm-row-actions">
            <TableRowAction
              tone="primary"
              onClick={(event) => {
                event.stopPropagation();
                setActiveId(container.id);
                openEdit(container);
              }}
              disabled={!online}
              testId={`admin-container-edit-${container.id}`}
            >
              编辑
            </TableRowAction>
            {canEditPlacement(container) && (
              <TableRowAction
                onClick={(event) => {
                  // 行内动作与行点击分开：阻止冒泡，避免同一事件里两次 URL 更新互相覆盖。
                  event.stopPropagation();
                  setActiveId(container.id);
                  openLayout(container);
                }}
                disabled={!online}
                testId={`admin-container-stack-${container.id}`}
              >
                叠放
              </TableRowAction>
            )}
            <TableRowAction
              disabled={!online}
              onClick={(event) => {
                event.stopPropagation();
                setActiveId(container.id);
                openMove(container);
              }}
              testId={`admin-container-move-${container.id}`}
            >
              移动
            </TableRowAction>
            <TableRowAction
              tone="danger"
              disabled={!online}
              onClick={(event) => {
                event.stopPropagation();
                setActiveId(container.id);
                openDelete(container);
              }}
              testId={`admin-container-delete-${container.id}`}
            >
              删除
            </TableRowAction>
          </span>
        ),
      },
    ],
    [cabinetNames, online],
  );

  return (
    <div
      className="adm-view con-view"
      data-testid="admin-view-containers"
      data-admin-view="containers"
    >
      <FilterBar
        testId="admin-filter-containers"
        ariaLabel="收纳盒筛选"
        search={{
          value: searchInput,
          onChange: setSearchInput,
          onSubmit: () => update({ q: searchInput.trim(), detailId: null }),
          placeholder: "搜索收纳盒名称、柜子或格位…",
          label: "搜索收纳盒",
        }}
        filters={[
          {
            id: "cabinet",
            label: "柜子",
            value: state.cabinetId,
            variant: "select",
            options: [
              { value: "", label: "全部柜子" },
              ...cabinets.map((cabinet) => ({ value: cabinet.id, label: cabinet.name })),
            ],
            onChange: (cabinetId) => update({ cabinetId, detailId: null }),
          },
        ]}
        count={{
          total: allContainers.length,
          loaded: rows.length,
          label: containerCountLabel(rows.length, allContainers.length),
        }}
        onReset={resetFilters}
        resetDisabled={!state.q && !state.cabinetId}
        loading={containersQuery.isFetching}
        actions={
          <>
            <button
              type="button"
              className="btn btn--primary btn--sm"
              onClick={() => {
                setFeedback(null);
                setCreateOpen(true);
              }}
              data-testid="admin-containers-create"
            >
              <Icon name="plus" size={14} strokeWidth={2.2} />
              新建收纳盒
            </button>
            <button
              type="button"
              className="btn btn--ghost btn--sm"
              onClick={() => void containersQuery.refetch()}
              data-testid="admin-containers-refresh"
            >
              <Icon name="history" size={14} strokeWidth={2} />
              刷新
            </button>
            <button
              type="button"
              className="btn btn--ghost btn--sm"
              onClick={() => navigate("/admin/cabinets")}
              data-testid="admin-containers-goto-cabinets"
            >
              <Icon name="door" size={14} strokeWidth={2} />
              去柜子视图
            </button>
          </>
        }
      />

      {feedback && (
        <Banner
          icon={feedback.tone === "error" ? "close" : "check"}
          title={feedback.tone === "error" ? "操作失败" : "操作结果"}
          caption={feedback.text}
          role={feedback.tone === "error" ? "alert" : "status"}
          actionLabel="收起"
          onAction={() => setFeedback(null)}
          testId="admin-feedback"
        />
      )}

      {containersQuery.isPending && allContainers.length === 0 ? (
        <PageState state="loading" title="正在加载收纳盒…" />
      ) : containersQuery.isError && allContainers.length === 0 ? (
        <PageState
          state="error"
          error={containersQuery.error}
          title="收纳盒列表加载失败"
          actionLabel="重试"
          onAction={() => void containersQuery.refetch()}
        />
      ) : allContainers.length === 0 ? (
        <EmptyState
          icon="layers"
          title={state.cabinetId ? "这个柜子还没有收纳盒" : "还没有收纳盒"}
          caption="直接在这里选择柜子与格位新建收纳盒；也可以到柜子视图查看结构。"
          action={
            <div className="con-empty-actions">
              <button
                type="button"
                className="btn btn--primary btn--sm"
                onClick={() => {
                  setFeedback(null);
                  setCreateOpen(true);
                }}
                data-testid="admin-containers-create-empty"
              >
                <Icon name="plus" size={14} strokeWidth={2.2} />
                新建收纳盒
              </button>
              <button
                type="button"
                className="btn btn--ghost btn--sm"
                onClick={() => navigate("/admin/cabinets")}
              >
                去柜子视图
              </button>
            </div>
          }
        />
      ) : (
        <DataTable
          columns={columns}
          rows={rows}
          rowKey={(container) => container.id}
          activeId={activeRow?.id ?? state.detailId}
          onRowClick={(container) => {
            // 点击行先打开 Inspector；编辑/叠放/移动/删除仍由 Inspector 动作或行内按钮触发。
            setActiveId(container.id);
            update({ detailId: container.id });
          }}
          onRowOpen={(container) => {
            setActiveId(container.id);
            openEdit(container);
          }}
          empty={
            <EmptyState
              icon="search"
              title="没有匹配的收纳盒"
              caption="换一个关键词或柜子筛选，或清除筛选后重试。"
              action={
                <button type="button" className="btn btn--ghost btn--sm" onClick={resetFilters}>
                  清除筛选
                </button>
              }
            />
          }
          ariaLabel="收纳盒列表"
          rowLabel={(container) => `收纳盒 ${container.name}`}
          minWidth={1020}
          footer={
            <span className="adm-table__footnote">
              容量是服务端派生的展示值（件位），只提示不阻止保存；名称、类型、颜色、容量与内部隔板在
              「编辑收纳盒」中修改。
            </span>
          }
        />
      )}

      <ContainerInspector
        open={selected !== null}
        container={selected}
        cabinetName={selected ? (cabinetNames.get(selected.cabinetId) ?? "") : ""}
        onClose={() => update({ detailId: null })}
        onEdit={openEdit}
        onEditStack={openLayout}
        onMove={openMove}
        onDelete={openDelete}
        onView3D={openView3D}
        online={online}
      />

      {layoutTarget && (
        <ContainerLayoutDialog
          container={layoutTarget}
          online={online}
          onClose={() => update({ layoutId: null })}
          onSaved={(message) => setFeedback({ tone: "notice", text: message })}
        />
      )}

      {editTarget && (
        <ContainerEditDialog
          key={editTarget.id}
          container={editTarget}
          online={online}
          onClose={() => setEditId(null)}
          onStale={() => void containersQuery.refetch()}
          onSaved={(saved) => {
            setEditId(null);
            update({ detailId: saved.id });
            void containersQuery.refetch();
            setFeedback({
              tone: "notice",
              text: `已保存「${saved.name}」的名称、类型、颜色、容量与内部隔板。`,
            });
          }}
        />
      )}

      {/* 位置树只在移动对话框打开时查询，避免列表页多发一次请求。 */}
      {moveTarget && (
        <ContainerMoveDialog
          container={moveTarget}
          onClose={() => setMoveTarget(null)}
          onMoved={(message) => setFeedback({ tone: "notice", text: message })}
        />
      )}

      {deleteTarget && (
        <ContainerDeleteDialog
          container={deleteTarget}
          online={online}
          onClose={() => setDeleteTarget(null)}
          onDeleted={(strategy, name) => {
            const isChildContainer = deleteTarget?.parentContainerId != null;
            setDeleteTarget(null);
            update({ detailId: null });
            setFeedback({
              tone: "notice",
              text:
                strategy === "inbox"
                  ? `已删除「${name}」并软删到回收站：内容物已进入待归位，30 天内可恢复。`
                  : isChildContainer
                    ? `已删除「${name}」并软删到回收站：内容物已回到父盒，30 天内可恢复。`
                    : `已删除「${name}」并软删到回收站：内容物已上移到所在格位/父级，30 天内可恢复。`,
            });
          }}
          onError={(message) => setFeedback({ tone: "error", text: message })}
        />
      )}

      <Cabinet3DDialog
        cabinetId={view3DTarget?.cabinetId ?? null}
        cabinetName={
          view3DTarget ? (cabinetNames.get(view3DTarget.cabinetId) ?? "所属柜体") : ""
        }
        onClose={() => setView3DTarget(null)}
      />

      <NewContainerDialog
        open={createOpen}
        cabinets={cabinets}
        initialCabinetId={state.cabinetId || undefined}
        online={online}
        onClose={() => setCreateOpen(false)}
        onCreated={(response) => {
          const container = response.container;
          // 创建后把筛选与 Inspector 指向新盒，避免“创建成功但列表看不到”。
          update({ cabinetId: container.cabinetId, detailId: container.id });
          setFeedback({
            tone: "notice",
            text: `已创建收纳盒「${container.name}」：${container.cellLabel ?? "所在格位"}。`,
          });
        }}
        onGoCabinets={() => {
          setCreateOpen(false);
          navigate("/admin/cabinets");
        }}
      />
    </div>
  );
}
