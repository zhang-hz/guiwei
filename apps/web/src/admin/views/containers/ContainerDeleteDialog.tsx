/**
 * 收纳盒删除确认对话框。
 *
 * 写路径来自 canonical `features/cabinet/mutations.useDeleteContainerMutation`（cabinetId 绑定 +
 * If-Match version）；删除总是软删到 30 天回收站，`strategy` 只决定内容物去向：
 * `move_to_parent`（默认，顶层盒回到当前格位、子盒回到父盒）或 `inbox`（进入待归位），
 * 永不级联删除物品。
 */
import type { ContainerDTO } from "@guiwei/shared";
import { useState } from "react";
import { Button } from "../../../components/ui/Button";

import { DesktopDialog } from "../../../components/desktop/Dialog";
import { useDeleteContainerMutation } from "../../../features/cabinet/mutations";
import { describeAdminError } from "../../../features/admin/model";
import styles from "../../../components/screens/AdminContainers.module.css";

/** 删除策略：内容物上移父级（默认）或进入待归位。 */
type DeleteStrategy = "move_to_parent" | "inbox";

/** 对话框属性。 */
export interface ContainerDeleteDialogProps {
  container: ContainerDTO;
  online: boolean;
  onClose: () => void;
  onDeleted: (strategy: DeleteStrategy, containerName: string) => void;
  onError: (message: string) => void;
}

/** 收纳盒删除确认。 */
export function ContainerDeleteDialog({
  container,
  online,
  onClose,
  onDeleted,
  onError,
}: ContainerDeleteDialogProps) {
  const remove = useDeleteContainerMutation(container.cabinetId);
  const [strategy, setStrategy] = useState<DeleteStrategy>("move_to_parent");
  const isChildContainer =
    typeof container.parentContainerId === "string" && container.parentContainerId.length > 0;

  return (
    <DesktopDialog
      open
      size="sm"
      title={`删除收纳盒「${container.name}」`}
      subtitle="删除总是软删到 30 天回收站；策略只决定内容物去向，不级联删除物品。"
      onClose={onClose}
      testId="admin-dialog"
      footer={
        <>
          <Button variant="ghost" size="sm" onClick={onClose} testId="admin-dialog-cancel">
            取消
          </Button>
          <Button variant="danger" size="sm" onClick={() =>
              remove.mutate(
                { containerId: container.id, version: container.version, strategy },
                {
                  onSuccess: () => onDeleted(strategy, container.name),
                  onError: (error) => onError(describeAdminError(error)),
                },
              )
            } disabled={remove.isPending || !online} testId="admin-container-delete-confirm">
            {remove.isPending ? "正在删除…" : "确认删除"}
          </Button>
        </>
      }
    >
      <fieldset className={`con-delete ${styles.deleteGroup}`} data-testid="admin-container-delete-dialog">
        <legend className={styles.deleteLegend}>内容物去向</legend>
        <label className={`con-delete__option ${styles.deleteOption}`}>
          <input
            type="radio"
            name="container-delete-strategy"
            value="move_to_parent"
            checked={strategy === "move_to_parent"}
            onChange={() => setStrategy("move_to_parent")}
          />
          <span>
            {isChildContainer
              ? "回到父盒（默认）：盒内物品回到父盒，仍可直接看到。"
              : "上移到所在格位/父级（默认）：物品数量不变，仍可直接看到。"}
          </span>
        </label>
        <label className={`con-delete__option ${styles.deleteOption}`}>
          <input
            type="radio"
            name="container-delete-strategy"
            value="inbox"
            checked={strategy === "inbox"}
            onChange={() => setStrategy("inbox")}
          />
          <span>进入待归位：物品与子盒不再属于任何格位，需要重新归位。</span>
        </label>
      </fieldset>
    </DesktopDialog>
  );
}
