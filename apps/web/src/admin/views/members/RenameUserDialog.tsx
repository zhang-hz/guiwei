/**
 * 人员视图 · 改用户名对话框（一个字段）。
 *
 * 职责：owner 直接修改账号登录名；保存即生效、不影响现有会话、不需要二次确认。
 *
 * 边界：
 * - 校验只调用 `members/model.validateUsername`（3–40 字符、不含空白）；
 * - 写操作只走 `features/admin/mutations` 的 `useRenameAdminUserMutation`；
 * - 唯一性冲突 (409) 内联到用户名字段并保留输入，由父组件在成功后刷新人员表。
 *
 * 依赖方向：共享 Dialog/FormField；不依赖家庭页组件。
 */
import { useCallback, useEffect, useState } from "react";

import { Button } from "../../../components/ui";
import { DesktopDialog } from "../../../components/desktop/Dialog";
import { FormField } from "../../../components/layout/FormField";
import { useRenameAdminUserMutation } from "../../../features/admin/mutations";
import {
  describeAdminUserError,
  validateUsername,
  type MemberTableRow,
} from "./model";
import styles from "../../../components/screens/AdminMembers.module.css";

/** 改用户名对话框属性。 */
export interface RenameUserDialogProps {
  /** 目标行；关闭时通常为 null（打开时必须有值）。 */
  target: MemberTableRow | null;
  open: boolean;
  /** 当前是否在线；离线禁用保存（保留输入）。 */
  online: boolean;
  onClose: () => void;
  /** 保存成功（父组件负责 Toast 与刷新）。 */
  onUpdated: (user: { displayName: string; loginId: string }) => void;
}

/** 改用户名对话框。 */
export default function RenameUserDialog({
  target,
  open,
  online,
  onClose,
  onUpdated,
}: RenameUserDialogProps) {
  const mutation = useRenameAdminUserMutation();
  const [loginId, setLoginId] = useState("");
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);

  // 打开时预填当前用户名；目标切换时重新同步，避免显示上一位用户的值。
  useEffect(() => {
    if (!open || target === null) return;
    setLoginId(target.loginId ?? "");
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
      setSubmitError("当前离线，改用户名需要联网。");
      return;
    }
    const validation = validateUsername(loginId);
    if (validation !== null) {
      setFieldError(validation.message);
      setSubmitError(null);
      return;
    }
    const nextLoginId = loginId.trim();
    if (target.loginId === nextLoginId) {
      // 无变化：直接关闭，不产生写请求。
      close();
      return;
    }
    setFieldError(null);
    setSubmitError(null);
    mutation.mutate(
      { userId: target.userId, patch: { loginId: nextLoginId } },
      {
        onSuccess: (response) => {
          onUpdated({ displayName: response.user.displayName, loginId: response.user.loginId });
          close();
        },
        onError: (error) => {
          const copy = describeAdminUserError(error);
          if (copy.field === "loginId") setFieldError(copy.message);
          else setSubmitError(copy.message);
        },
      },
    );
  }, [mutation, online, target, loginId, onUpdated, close]);

  return (
    <DesktopDialog
      open={open}
      title={target === null ? "改用户名" : `改用户名 · ${target.displayName}`}
      subtitle="登录时使用；修改后立即生效，不需要重新登录。"
      onClose={close}
      size="sm"
      testId="admin-rename-user-dialog"
      footer={
        <>
          <Button variant="ghost" onClick={close} testId="admin-rename-user-cancel">
            取消
          </Button>
          <Button
            variant="primary"
            onClick={submit}
            disabled={mutation.isPending || !online}
            title={!online ? "当前离线，改用户名需要联网" : undefined}
            testId="admin-rename-user-submit"
          >
            {mutation.isPending ? "正在保存…" : "保存"}
          </Button>
        </>
      }
    >
      <div className="adm-members__form">
        <FormField
          label="用户名"
          htmlFor="admin-rename-user-login-id"
          hint="3–40 个字符；不能包含空格。"
          error={fieldError}
        >
          <input
            id="admin-rename-user-login-id"
            className="adm-input"
            value={loginId}
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            data-autofocus
            onFocus={(event) => event.target.select()}
            onChange={(event) => {
              setLoginId(event.target.value);
              setFieldError(null);
              setSubmitError(null);
            }}
            data-testid="admin-rename-user-login-id"
          />
        </FormField>

        {submitError && (
          <p className={`adm-members__error ${styles.errorText}`} role="alert" data-testid="admin-rename-user-error">
            {submitError}
          </p>
        )}
      </div>
    </DesktopDialog>
  );
}
