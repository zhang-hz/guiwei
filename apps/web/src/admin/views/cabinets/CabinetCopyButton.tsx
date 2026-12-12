/**
 * 柜子行级写动作：复制。
 *
 * 为什么单独成组件：canonical 写 hook 是「id 绑定」的（`useCopyCabinetMutation(cabinetId)`），
 * 只能在行/项组件里按当前柜体调用；表格 `render` 是回调，不能直接调 hook。
 * 逻辑全部来自 `features/cabinet/mutations`，这里只提供按钮与反馈转发。
 */
import { Icon } from "../../../lib/icons";
import { useCopyCabinetMutation } from "../../../features/cabinet/mutations";
import { describeCabinetWriteError } from "../../../features/cabinet/definition";
import type { CabinetDTO } from "@guiwei/shared";

/** 复制按钮属性。 */
export interface CabinetCopyButtonProps {
  cabinet: CabinetDTO;
  disabled?: boolean;
  onCopied: (cabinetName: string) => void;
  onError: (message: string) => void;
}

/** 复制当前柜子（只复制结构与属性，不含物品与收纳盒）。 */
export function CabinetCopyButton({
  cabinet,
  disabled = false,
  onCopied,
  onError,
}: CabinetCopyButtonProps) {
  const copy = useCopyCabinetMutation(cabinet.id);
  return (
    <button
      type="button"
      className="btn btn--ghost btn--sm"
      disabled={disabled || copy.isPending}
      onClick={() =>
        copy.mutate(undefined, {
          onSuccess: (response) => onCopied(response.cabinet.name),
          onError: (error) => onError(describeCabinetWriteError(error)),
        })
      }
      data-testid="admin-inspector-action-copy"
    >
      <Icon name="layers" size={14} strokeWidth={2} />
      {copy.isPending ? "正在复制…" : "复制柜子"}
    </button>
  );
}
