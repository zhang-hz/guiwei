/**
 * 物品编辑对话框：管理台表格/Inspector 的编辑入口。
 *
 * 数据流：`GET /items/:id` 回填 → `PATCH /items/:id`（If-Match=读取到的 version）。
 * 边界：
 * - 字段清单、校验与 payload 复用 `features/item/editor-fields`（与客户端物品编辑共用）；
 * - 状态选项来自共享迁移表，借出中/终态不伪造可写状态；
 * - 409 由共享 `useItemEditSave` 读取服务端最新版本，用户可选择重新加载或保留修改重放一次；
 * - viewer 只读、离线时禁用写入口并说明原因。
 */
import type { ItemDTO } from "@guiwei/shared";
import { Button } from "../../../components/ui/Button";

import { DesktopDialog } from "../../../components/desktop/Dialog";
import { describeAdminError } from "../../../features/admin/model";
import { ItemConflictBar } from "../../../features/item/components/ItemEditSheet";
import { ItemEditorFields } from "./ItemEditorFields";
import { useItemEditor } from "./useItemEditor";
import styles from "../../../components/screens/AdminItems.module.css";

export interface ItemEditorDialogProps {
  /** 选中物品；`null` 表示关闭。 */
  itemId: string | null;
  onClose: () => void;
  onSaved?: (item: ItemDTO) => void;
  online: boolean;
  canWrite: boolean;
}

/** 物品编辑对话框。 */
export function ItemEditorDialog({
  itemId,
  onClose,
  onSaved,
  online,
  canWrite,
}: ItemEditorDialogProps) {
  const editor = useItemEditor({
    itemId,
    online,
    canWrite,
    onSaved: (item) => {
      onSaved?.(item);
      onClose();
    },
  });
  const { item, draft, query } = editor;

  return (
    <DesktopDialog
      open={Boolean(itemId)}
      title={item ? `编辑「${item.name}」` : "编辑物品"}
      subtitle={
        item ? `已载入最新内容（版本 ${item.version}）` : "正在读取物品详情…"
      }
      size="lg"
      onClose={onClose}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} testId="admin-dialog-cancel">
            取消
          </Button>
          <Button variant="primary" onClick={editor.submit} disabled={!item || !draft || editor.busy || Boolean(editor.writeBlocked)} title={editor.writeBlocked ?? "保存修改"} testId="admin-dialog-submit">
            {editor.busy ? "正在保存…" : "保存"}
          </Button>
        </>
      }
    >
      {query.isPending && <p className="adm-hint">正在读取物品详情…</p>}
      {query.isError && (
        <div className="adm-inline-error" role="alert">
          <span>物品详情加载失败：{describeAdminError(query.error)}</span>
          <Button variant="ghost" size="sm" onClick={() => void query.refetch()}>
            重试
          </Button>
        </div>
      )}

      {item && draft && (
        <>
          <ItemEditorFields
            draft={draft}
            item={item}
            fieldErrors={editor.fieldErrors}
            onChange={editor.updateDraft}
            disabledReason={editor.writeBlocked}
          />

          {editor.conflict && (
            <ItemConflictBar
              conflict={editor.conflict}
              busy={editor.busy}
              onReload={editor.reloadFromServer}
              onReplay={editor.replay}
              onDismiss={editor.dismissConflict}
            />
          )}

          {editor.pendingStatus && (
            <div className={styles.confirm} role="alertdialog" data-testid="admin-item-editor-status-confirm">
              <p className="adm-hint">{editor.pendingStatusText}</p>
              <div className="adm-inspector__action-row">
                <Button variant="danger" size="sm" onClick={editor.confirmStatusChange} testId="admin-item-editor-status-confirm-submit">
                  确认更改
                </Button>
                <Button variant="ghost" size="sm" onClick={editor.cancelStatusChange} testId="admin-item-editor-status-confirm-cancel">
                  取消
                </Button>
              </div>
            </div>
          )}

          {editor.error && (
            <div className="adm-inline-error" role="alert" data-testid="admin-item-editor-error">
              {editor.error}
            </div>
          )}
        </>
      )}
    </DesktopDialog>
  );
}
