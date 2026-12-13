/**
 * 柜子删除确认对话框。
 *
 * 写路径来自 `features/cabinet/mutations.useDeleteCabinetMutation`（id 绑定 + If-Match 版本）；
 * 删除策略固定 `strategy=inbox`：物品与收纳盒进入待归位，绝不级联删除。
 */
import type { CabinetDTO } from "@guiwei/shared";
import { Button } from "../../../components/ui/Button";

import { DesktopDialog } from "../../../components/desktop/Dialog";
import { useDeleteCabinetMutation } from "../../../features/cabinet/mutations";
import { describeCabinetWriteError } from "../../../features/cabinet/definition";
import type { CabinetDeleteResponse } from "@guiwei/shared";
import styles from "../../../components/screens/AdminCabinets.module.css";

/** 对话框属性。 */
export interface CabinetDeleteDialogProps {
  cabinet: CabinetDTO;
  online: boolean;
  onClose: () => void;
  onDeleted: (result: CabinetDeleteResponse, cabinetName: string) => void;
  onError: (message: string) => void;
}

/** 柜子删除确认。 */
export function CabinetDeleteDialog({
  cabinet,
  online,
  onClose,
  onDeleted,
  onError,
}: CabinetDeleteDialogProps) {
  const remove = useDeleteCabinetMutation(cabinet.id);
  return (
    <DesktopDialog
      open
      size="sm"
      title={`删除柜子「${cabinet.name}」`}
      subtitle="删除策略固定为 inbox：物品与收纳盒进入待归位，不级联删除。"
      onClose={onClose}
      testId="admin-dialog"
      footer={
        <>
          <Button variant="ghost" size="sm" onClick={onClose} testId="admin-dialog-cancel">
            取消
          </Button>
          <Button variant="danger" size="sm" disabled={remove.isPending || !online} onClick={() => {
              remove.mutate(
                { version: cabinet.version },
                {
                  onSuccess: (result) => onDeleted(result, cabinet.name),
                  onError: (error) => onError(describeCabinetWriteError(error)),
                },
              );
            }} testId="admin-cabinet-delete-confirm">
            {remove.isPending ? "正在删除…" : "确认删除"}
          </Button>
        </>
      }
    >
      <p className={styles.note} data-testid="admin-cabinet-delete-dialog">
        柜子软删后 30 天内可在回收站恢复；服务端会返回进入待归位的物品与收纳盒数量，删除后展示。
        如果你希望保留物品位置，请先把物品移动到其他格位。
      </p>
    </DesktopDialog>
  );
}
