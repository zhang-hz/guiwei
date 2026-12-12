/**
 * 批次维护面板：编辑批次号/到期日/备注、删除空批次。
 *
 * 数据流：`GET /items/:id/lots`（打开时读取）+ `PATCH|DELETE /items/:id/lots/:lotId`
 * （If-Match=批次版本）。写成功后服务端返回最新批次列表，页面据此更新缓存。
 *
 * 边界：
 * - 只改批次号/到期日/备注：数量通过盘点维护（批次数量与库存合计必须一致）；
 * - 数量 >0 的批次删除由服务端拒绝并给出原因，界面不预先猜测；
 * - 库存/批次快照回退：专用批次查询失败时使用物品详情里的批次快照展示（只读提示）。
 *
 * 依赖方向：features/inventory → data（queries/mutations）、components/{layout,patterns,ui}。
 */
import { useEffect, useState } from "react";
import type { ItemDTO, LotDTO } from "@guiwei/shared";

import { FormField } from "../../../components/layout";
import { Sheet } from "../../../components/layout/Sheet";
import { ConfirmFlow, useConfirmFlow } from "../../../components/patterns";
import { Button } from "../../../components/ui";
import { useOnlineStatus } from "../../../data/index";
import { describeItemListError } from "../../item/model";
import { useLotsQuery } from "../queries";
import { usePatchLotMutation, useRemoveLotMutation } from "../mutations";
import { lotTitle } from "../model";
import "../inventory.css";

export interface LotManageSheetProps {
  open: boolean;
  item: Pick<ItemDTO, "id" | "name" | "lots" | "unit">;
  canWrite: boolean;
  onClose: () => void;
  onFeedback: (feedback: { tone: "notice" | "error"; text: string }) => void;
}

/** 编辑中的批次草稿。 */
interface LotDraft {
  lotId: string;
  version: number;
  batchNo: string;
  expiresAt: string;
  note: string;
}

/** 批次维护面板。 */
export function LotManageSheet({ open, item, canWrite, onClose, onFeedback }: LotManageSheetProps) {
  const online = useOnlineStatus();
  const lotsQuery = useLotsQuery(open ? item.id : undefined);
  const lots: LotDTO[] = lotsQuery.data?.lots ?? item.lots;
  const patchLot = usePatchLotMutation(item.id);
  const removeLot = useRemoveLotMutation(item.id);
  const confirm = useConfirmFlow();
  const [draft, setDraft] = useState<LotDraft | null>(null);
  const [pendingDelete, setPendingDelete] = useState<LotDTO | null>(null);
  const [error, setError] = useState<string | null>(null);
  const blocked = !online ? "当前离线，批次维护需要联网" : !canWrite ? "你是只读成员，不能维护批次" : null;

  useEffect(() => {
    if (!open) {
      setDraft(null);
      setError(null);
      setPendingDelete(null);
      confirm.close();
    }
    // 仅在关闭时清理；confirm 控制器在 open 期间保持引用稳定。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const startEdit = (lot: LotDTO) => {
    setError(null);
    setDraft({
      lotId: lot.id,
      version: lot.version,
      batchNo: lot.batchNo ?? "",
      expiresAt: lot.expiresAt ? lot.expiresAt.slice(0, 10) : "",
      note: lot.note ?? "",
    });
  };

  const save = () => {
    if (!draft) return;
    patchLot.mutate(
      {
        lotId: draft.lotId,
        version: draft.version,
        patch: {
          batchNo: draft.batchNo.trim() || null,
          expiresAt: draft.expiresAt || null,
          note: draft.note.trim() || null,
        },
      },
      {
        onSuccess: () => {
          setDraft(null);
          setError(null);
          onFeedback({ tone: "notice", text: "批次已更新；临期与 FEFO 会按新的到期日重新计算。" });
        },
        onError: (cause) => setError(describeItemListError(cause, "move")),
      },
    );
  };

  const confirmDelete = async () => {
    if (!pendingDelete) return;
    try {
      await removeLot.mutateAsync({ lotId: pendingDelete.id, version: pendingDelete.version });
      confirm.close();
      setPendingDelete(null);
      onFeedback({ tone: "notice", text: "批次已删除。" });
    } catch (cause) {
      confirm.close();
      setError(describeItemListError(cause, "purge"));
    }
  };

  return (
    <Sheet
      open={open}
      onClose={onClose}
      title="批次"
      subtitle={`${item.name} · 共 ${lots.length} 个批次`}
      detent="large"
      testId="lot-manage-sheet"
      footer={
        <div className="lot-manage__footer">
          <Button variant="ghost" size="sm" onClick={onClose} testId="lot-manage-close">
            完成
          </Button>
        </div>
      }
    >
      <div className="lot-manage" data-testid="lot-manage">
        {blocked && <p className="lot-manage__hint">{blocked}</p>}
        {lotsQuery.isError && (
          <p className="lot-manage__hint" role="alert">
            批次列表没有读出来，当前显示的是物品详情里的快照。
          </p>
        )}
        {lots.length === 0 && (
          <p className="lot-manage__hint">还没有批次。添加物品时登记批次，或在此记录批次号与到期日。</p>
        )}

        <ul className="lot-manage__list">
          {lots.map((lot) => (
            <li key={lot.id} className="lot-manage__row" data-testid={`lot-manage-row-${lot.id}`}>
              <div className="lot-manage__body">
                <span className="lot-manage__title">{lotTitle(lot)}</span>
                <span className="lot-manage__meta">
                  剩余 {lot.quantity} {item.unit}
                  {lot.expiresAt ? ` · 到期 ${lot.expiresAt.slice(0, 10)}` : " · 未填到期日"}
                  {lot.note ? ` · ${lot.note}` : ""}
                </span>
              </div>
              {draft?.lotId === lot.id ? (
                <div className="lot-manage__editor" data-testid="lot-manage-editor">
                  <FormField label="批次号" htmlFor={`lot-batch-${lot.id}`}>
                    <input
                      id={`lot-batch-${lot.id}`}
                      className="form-input"
                      value={draft.batchNo}
                      maxLength={40}
                      onChange={(event) => setDraft({ ...draft, batchNo: event.target.value })}
                      data-testid="lot-manage-batch-no"
                    />
                  </FormField>
                  <FormField label="到期日" htmlFor={`lot-expires-${lot.id}`}>
                    <input
                      id={`lot-expires-${lot.id}`}
                      className="form-input"
                      type="date"
                      value={draft.expiresAt}
                      onChange={(event) => setDraft({ ...draft, expiresAt: event.target.value })}
                      data-testid="lot-manage-expires"
                    />
                  </FormField>
                  <FormField label="备注" htmlFor={`lot-note-${lot.id}`}>
                    <input
                      id={`lot-note-${lot.id}`}
                      className="form-input"
                      value={draft.note}
                      maxLength={200}
                      onChange={(event) => setDraft({ ...draft, note: event.target.value })}
                      data-testid="lot-manage-note"
                    />
                  </FormField>
                  <div className="lot-manage__actions">
                    <Button
                      variant="primary"
                      size="sm"
                      onClick={save}
                      disabled={Boolean(blocked) || patchLot.isPending}
                      testId="lot-manage-save"
                    >
                      {patchLot.isPending ? "保存中…" : "保存批次"}
                    </Button>
                    <Button variant="ghost" size="sm" onClick={() => setDraft(null)} testId="lot-manage-cancel">
                      取消
                    </Button>
                  </div>
                </div>
              ) : (
                <div className="lot-manage__actions">
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => startEdit(lot)}
                    disabled={Boolean(blocked)}
                    testId={`lot-manage-edit-${lot.id}`}
                  >
                    编辑
                  </Button>
                  <Button
                    variant="danger"
                    size="sm"
                    onClick={() => {
                      setPendingDelete(lot);
                      confirm.request();
                    }}
                    disabled={Boolean(blocked)}
                    testId={`lot-manage-delete-${lot.id}`}
                  >
                    删除
                  </Button>
                </div>
              )}
            </li>
          ))}
        </ul>

        {error && (
          <p className="lot-manage__error" role="alert" data-testid="lot-manage-error">
            {error}
          </p>
        )}
      </div>

      <ConfirmFlow
        open={confirm.open}
        title="删除批次"
        description={
          pendingDelete
            ? `删除批次「${lotTitle(pendingDelete)}」后不可恢复；数量大于 0 的批次需要先通过盘点清零。`
            : undefined
        }
        confirmLabel="删除批次"
        tone="danger"
        onConfirm={confirmDelete}
        onClose={() => {
          confirm.close();
          setPendingDelete(null);
        }}
        testId="lot-delete-confirm"
      />
    </Sheet>
  );
}
