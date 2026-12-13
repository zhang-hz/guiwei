/**
 * 管理台「借还」视图：家庭借还记录（借出中 / 已逾期 / 已归还 / 全部）+ 归还操作。
 *
 * 数据流：`GET /borrows?status=`（游标分页，`overdue` 由服务端派生）+ `POST /items/:id/return`。
 * 边界：
 * - 只读筛选进 URL（`?status=`），刷新可还原；
 * - 归还需要确认（归还后物品回到在库、家庭可见）；已归还记录不提供动作；
 * - 逾期口径以服务端 `overdue` 为准，客户端只格式化「逾期 N 天」。
 */
import { useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import type { BorrowRecordDTO, BorrowRecordStatusFilter } from "@guiwei/shared";

import { useFamilyTimezone } from "../../../app/providers/use-family-timezone";
import { useOnlineStatus } from "../../../data/index";
import { DataTable, Pager, type DataTableColumn } from "../../../components/desktop/DataTable";
import { Badge, Chip } from "../../../components/layout";
import { ConfirmFlow, useConfirmFlow } from "../../../components/patterns";
import { TableRowAction } from "../../../components/ui";
import { formatRecordDateTime } from "../../../lib/datetime";
import { useReturnBorrowedItemMutation, useBorrowRecordsQuery } from "../../../features/borrow/mutations";
import { BORROW_STATUS_LABELS, borrowDueView, describeBorrowError } from "../../../features/borrow/model";
import { useAdminStatus, useAdminToast } from "../../app/admin-runtime";

const STATUS_OPTIONS: readonly BorrowRecordStatusFilter[] = ["active", "overdue", "returned", "all"];

/** 解析 `?status=`；非法值回落 active。 */
function parseStatus(raw: string | null): BorrowRecordStatusFilter {
  return raw && (STATUS_OPTIONS as readonly string[]).includes(raw)
    ? (raw as BorrowRecordStatusFilter)
    : "active";
}

/** 借还记录视图。 */
export function BorrowsView() {
  const [params, setParams] = useSearchParams();
  const status = parseStatus(params.get("status"));
  const timezone = useFamilyTimezone();
  const online = useOnlineStatus();
  const toast = useAdminToast();
  const query = useBorrowRecordsQuery(status);
  const returnMutation = useReturnBorrowedItemMutation();
  const confirm = useConfirmFlow();
  const [pending, setPending] = useState<BorrowRecordDTO | null>(null);
  const [error, setError] = useState<string | null>(null);

  const rows = useMemo(() => query.data?.pages.flatMap((page) => page.items) ?? [], [query.data]);
  const lastPage = query.data?.pages[query.data.pages.length - 1];
  const total = query.data?.pages[0]?.total ?? rows.length;
  const overdueCount = rows.filter((row) => row.overdue).length;

  useAdminStatus({
    count: `已加载 ${rows.length} / 共 ${total}`,
    loading: query.isFetching,
    sync: !online ? "offline" : query.isFetching ? "syncing" : "synced",
  });

  const submitReturn = async () => {
    if (!pending) return;
    try {
      await returnMutation.mutateAsync({ itemId: pending.itemId });
      confirm.close();
      toast.success(`已登记「${pending.itemName}」归还`);
      setPending(null);
      setError(null);
    } catch (cause) {
      setError(describeBorrowError(cause));
      confirm.close();
    }
  };

  const columns: DataTableColumn<BorrowRecordDTO>[] = [
    {
      id: "item",
      header: "物品",
      minWidth: 200,
      render: (row) => (
        <span className="adm-loc">
          <span className="adm-loc__main">{row.itemName}</span>
          <span className="adm-loc__sub">{formatRecordDateTime(row.outAt)} 借出</span>
        </span>
      ),
    },
    { id: "borrower", header: "借出人", width: 130, render: (row) => row.borrowerName },
    {
      id: "quantity",
      header: "数量",
      width: 72,
      align: "right",
      render: (row) => <span className="adm-num">{row.quantity}</span>,
    },
    {
      id: "due",
      header: "约定归还",
      width: 170,
      render: (row) => {
        const due = borrowDueView(row.dueAt, row.overdue, timezone, new Date());
        if (!due) return <span className="adm-muted">未约定</span>;
        return (
          <span className="adm-borrow-due" data-tone={due.tone} title={due.detail}>
            {due.label}
          </span>
        );
      },
    },
    {
      id: "status",
      header: "状态",
      width: 100,
      render: (row) =>
        row.returnedAt ? (
          <Badge tone="success">已归还</Badge>
        ) : row.overdue ? (
          <Badge tone="danger">已逾期</Badge>
        ) : (
          <Badge tone="warning">借出中</Badge>
        ),
    },
    {
      id: "returnedAt",
      header: "归还时间",
      width: 160,
      priority: "low",
      render: (row) =>
        row.returnedAt ? (
          <span className="adm-muted">{formatRecordDateTime(row.returnedAt)}</span>
        ) : (
          <span className="adm-muted">—</span>
        ),
    },
    {
      id: "actions",
      header: "操作",
      width: 96,
      align: "right",
      pin: "right",
      render: (row) =>
        row.returnedAt ? (
          <span className="adm-muted">已归还</span>
        ) : (
          <TableRowAction
            disabled={!online || returnMutation.isPending}
            onClick={() => {
              setPending(row);
              confirm.request();
            }}
            title={!online ? "当前离线，归还登记需要联网" : `登记「${row.itemName}」归还`}
            testId={`admin-borrow-return-${row.id}`}
          >
            归还
          </TableRowAction>
        ),
    },
  ];

  return (
    <div className="adm-view adm-borrows" data-testid="admin-view-borrows">
      {!online && (
        <div className="adm-inline-notice" data-testid="admin-offline">
          离线 · 只读 — 借还记录可浏览，登记归还需要联网。
        </div>
      )}

      <div className="adm-chips" role="tablist" aria-label="借还状态筛选" data-testid="admin-borrows-status">
        {STATUS_OPTIONS.map((option) => (
          <Chip
            key={option}
            tone={status === option ? "tinted" : "plain"}
            active={status === option}
            onClick={() => setParams(option === "active" ? {} : { status: option }, { replace: true })}
            testId={`admin-borrows-status-${option}`}
          >
            {BORROW_STATUS_LABELS[option]}
          </Chip>
        ))}
        {overdueCount > 0 && status !== "overdue" && status !== "returned" && (
          <span className="adm-hint" data-testid="admin-borrows-overdue-hint">
            当前页 {overdueCount} 条已逾期
          </span>
        )}
      </div>

      {error && (
        <div className="adm-inline-error" role="alert" data-testid="admin-borrows-error">
          {error}
        </div>
      )}

      <DataTable
        ariaLabel="借还记录表格"
        columns={columns}
        rows={rows}
        rowKey={(row) => row.id}
        loading={query.isPending}
        rowLabel={(row) => `${row.itemName} · ${row.borrowerName}`}
        empty={
          <div className="adm-hint" data-testid="admin-borrows-empty">
            {status === "overdue"
              ? "没有逾期未还的物品。"
              : status === "returned"
                ? "还没有归还记录。"
                : "还没有借出记录。在物品 Inspector 里可以登记借出。"}
          </div>
        }
        footer={
          <Pager
            total={total}
            loaded={rows.length}
            hasMore={lastPage?.hasMore ?? false}
            nextLoading={query.isFetchingNextPage}
            onNext={
              lastPage?.hasMore
                ? () => {
                    void query.fetchNextPage();
                  }
                : undefined
            }
          />
        }
      />

      <ConfirmFlow
        open={confirm.open}
        title="登记归还"
        description={
          pending
            ? `确认「${pending.itemName}」已归还？归还后物品恢复为在库，家人可见。`
            : undefined
        }
        confirmLabel="确认归还"
        onConfirm={submitReturn}
        onClose={() => {
          confirm.close();
          setPending(null);
        }}
        testId="admin-borrow-return-confirm"
      />
    </div>
  );
}

export default BorrowsView;
