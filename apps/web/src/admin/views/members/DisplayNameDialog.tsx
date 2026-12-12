/**
 * 人员视图 · 改显示名对话框（一个字段）。
 *
 * 职责：owner 修改成员的账号显示名（`users.display_name`），服务端同事务通知本人并写审计。
 *
 * 边界：
 * - 校验只调用 `members/model.validateDisplayName`（1–40 字符）；
 * - 写操作只走 `features/admin/mutations.useSetAdminDisplayNameMutation`；
 * - 不修改家庭成员称呼（`nickname` 属客户端家庭设置，避免双套治理）。
 *
 * 依赖方向：共享 Dialog/FormField；不依赖家庭页组件。
 */
import { useCallback, useEffect, useState } from "react";

import { Button } from "../../../components/ui";
import { DesktopDialog } from "../../../components/desktop/Dialog";
import { FormField } from "../../../components/layout/FormField";
import { useSetAdminDisplayNameMutation } from "../../../features/admin/mutations";
import { describeAdminUserError, validateDisplayName, type MemberTableRow } from "./model";
import styles from "../../../components/screens/AdminMembers.module.css";

/** 改显示名对话框属性。 */
export interface DisplayNameDialogProps {
  /** 目标行；关闭时通常为 null（打开时必须有值）。 */
  target: MemberTableRow | null;
  open: boolean;
  /** 当前是否在线；离线禁用保存（保留输入）。 */
  online: boolean;
  onClose: () => void;
  /** 保存成功（父组件负责 Toast 与刷新）。 */
  onUpdated: (user: { displayName: string; loginId: string }) => void;
}

/** 改显示名对话框。 */
export default function DisplayNameDialog({
  target,
  open,
  online,
  onClose,
  onUpdated,
}: DisplayNameDialogProps) {
  const mutation = useSetAdminDisplayNameMutation();
  const [displayName, setDisplayName] = useState("");
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);

  // 打开时预填当前显示名；目标切换时重新同步，避免显示上一位用户的值。
  useEffect(() => {
    if (!open || target === null) return;
    setDisplayName(target.displayName);
    setFieldError(null);
    setSubmitError(null);
  }, [open, target]);

  const close = useCallback(() => {
    setFieldError(null);
    setSubmitError(null);
    onClose();
  }, [onClose]);

  const submit = useCallback(() => {
    if (mutation.isPending || target === null) return;
    if (!online) {
      setSubmitError("当前离线，改显示名需要联网。");
      return;
    }
    const validation = validateDisplayName(displayName);
    if (validation !== null) {
      setFieldError(validation.message);
      setSubmitError(null);
      return;
    }
    const nextDisplayName = displayName.trim();
    if (target.displayName === nextDisplayName) {
      // 无变化：直接关闭，不产生写请求（服务端同值也是幂等）。
      close();
      return;
    }
    setFieldError(null);
    setSubmitError(null);
    mutation.mutate(
      { userId: target.userId, patch: { displayName: nextDisplayName } },
      {
        onSuccess: (response) => {
          onUpdated({ displayName: response.user.displayName, loginId: response.user.loginId });
          close();
        },
        onError: (error) => {
          const copy = describeAdminUserError(error);
          if (copy.field === "displayName") setFieldError(copy.message);
          else setSubmitError(copy.message);
        },
      },
    );
  }, [mutation, online, target, displayName, onUpdated, close]);

  return (
    <DesktopDialog
      open={open}
      title={target === null ? "改显示名" : `改显示名 · ${target.displayName}`}
      subtitle="管理台与各端展示的名称；保存后通知本人，登录名不变。"
      onClose={close}
      size="sm"
      testId="admin-display-name-dialog"
      footer={
        <>
          <Button variant="ghost" onClick={close} testId="admin-display-name-cancel">
            取消
          </Button>
          <Button
            variant="primary"
            onClick={submit}
            disabled={mutation.isPending || !online}
            title={!online ? "当前离线，改显示名需要联网" : undefined}
            testId="admin-display-name-submit"
          >
            {mutation.isPending ? "正在保存…" : "保存"}
          </Button>
        </>
      }
    >
      <div className="adm-members__form">
        <FormField
          label="显示名"
          htmlFor="admin-display-name-input"
          hint="1–40 个字符；用于成员列表与家庭内展示，不改登录名。"
          error={fieldError}
        >
          <input
            id="admin-display-name-input"
            className="adm-input"
            value={displayName}
            autoComplete="off"
            maxLength={40}
            data-autofocus
            onFocus={(event) => event.target.select()}
            onChange={(event) => {
              setDisplayName(event.target.value);
              setFieldError(null);
              setSubmitError(null);
            }}
            data-testid="admin-display-name-input"
          />
        </FormField>

        {submitError && (
          <p className={`adm-members__error ${styles.errorText}`} role="alert" data-testid="admin-display-name-error">
            {submitError}
          </p>
        )}
      </div>
    </DesktopDialog>
  );
}
