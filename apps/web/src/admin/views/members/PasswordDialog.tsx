/**
 * 人员视图 · 改密码对话框（一个字段）。
 *
 * 职责：owner 直接为成员设置新密码：不需要旧密码、不回传明文；提交前二次确认。
 *
 * 边界：
 * - 客户端只做长度与二次确认校验（`members/model`），强度规则以服务端为准；
 * - 写操作只走 `features/admin/mutations` 的 `useResetAdminUserPasswordMutation`；
 * - 服务端同事务吊销目标用户其它会话并通知本人；错误内联显示，失败保留输入；
 * - 不提供“临时密码/首登强制改密”：服务端没有该标记，界面不伪造。
 *
 * 依赖方向：共享 Dialog/FormField；不依赖家庭页组件。
 */
import { useCallback, useEffect, useState } from "react";

import { Button } from "../../../components/ui";
import { DesktopDialog } from "../../../components/desktop/Dialog";
import { FormField } from "../../../components/layout/FormField";
import { useResetAdminUserPasswordMutation } from "../../../features/admin/mutations";
import {
  describeAdminUserError,
  generateTemporaryPassword,
  validateNewPassword,
  validatePasswordConfirm,
  type MemberTableRow,
} from "./model";
import styles from "../../../components/screens/AdminMembers.module.css";

/** 改密码对话框属性。 */
export interface PasswordDialogProps {
  /** 目标行；关闭时通常为 null（打开时必须有值）。 */
  target: MemberTableRow | null;
  open: boolean;
  /** 当前是否在线；离线禁用保存（保留输入）。 */
  online: boolean;
  onClose: () => void;
  /** 保存成功（父组件负责 Toast；列表无需刷新）。 */
  onUpdated: (displayName: string) => void;
}

/** 改密码对话框。 */
export default function PasswordDialog({
  target,
  open,
  online,
  onClose,
  onUpdated,
}: PasswordDialogProps) {
  const mutation = useResetAdminUserPasswordMutation();
  const [password, setPassword] = useState("");
  const [passwordVisible, setPasswordVisible] = useState(false);
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [confirmPassword, setConfirmPassword] = useState("");
  const [confirmError, setConfirmError] = useState<string | null>(null);

  // 打开时清空；目标切换时也不残留上一位用户的输入。
  useEffect(() => {
    if (!open) return;
    setPassword("");
    setConfirmPassword("");
    setPasswordVisible(false);
    setFieldError(null);
    setConfirmError(null);
    setSubmitError(null);
  }, [open, target]);

  const close = useCallback(() => {
    setPassword("");
    setConfirmPassword("");
    setPasswordVisible(false);
    setFieldError(null);
    setConfirmError(null);
    setSubmitError(null);
    onClose();
  }, [onClose]);

  const submit = useCallback(() => {
    if (mutation.isPending || target === null) return;
    if (!online) {
      setSubmitError("当前离线，改密码需要联网。");
      return;
    }
    const validation = validateNewPassword(password);
    if (validation !== null) {
      setFieldError(validation.message);
      setSubmitError(null);
      return;
    }
    const mismatch = validatePasswordConfirm(password, confirmPassword);
    if (mismatch !== null) {
      setConfirmError(mismatch.message);
      setFieldError(null);
      setSubmitError(null);
      return;
    }
    setFieldError(null);
    setConfirmError(null);
    setSubmitError(null);
    mutation.mutate(
      { userId: target.userId, patch: { password } },
      {
        onSuccess: () => {
          onUpdated(target.displayName);
          close();
        },
        onError: (error) => {
          const copy = describeAdminUserError(error);
          if (copy.field === "password") setFieldError(copy.message);
          else setSubmitError(copy.message);
        },
      },
    );
  }, [mutation, online, target, password, confirmPassword, onUpdated, close]);

  /** 生成一次性交付密码并写入两次输入（不自动复制：让 owner 先确认）。 */
  const fillGeneratedPassword = useCallback(() => {
    const generated = generateTemporaryPassword();
    setPassword(generated);
    setConfirmPassword(generated);
    setPasswordVisible(true);
    setFieldError(null);
    setConfirmError(null);
    setSubmitError(null);
  }, []);

  return (
    <DesktopDialog
      open={open}
      title={target === null ? "改密码" : `改密码 · ${target.displayName}`}
      subtitle="至少 12 位。保存后，这个人已登录的其他设备会退出，系统会通知本人。"
      onClose={close}
      size="sm"
      testId="admin-password-dialog"
      footer={
        <>
          <Button variant="ghost" onClick={close} testId="admin-password-cancel">
            取消
          </Button>
          <Button
            variant="primary"
            onClick={submit}
            disabled={mutation.isPending || !online}
            title={!online ? "当前离线，改密码需要联网" : undefined}
            testId="admin-password-submit"
          >
            {mutation.isPending ? "正在保存…" : "保存"}
          </Button>
        </>
      }
    >
      <div className="adm-members__form">
        <FormField
          label="新密码"
          htmlFor="admin-password-new"
          hint="至少 12 位，不要求复杂度；服务端不回传任何密码明文。"
          error={fieldError}
        >
          <div className="adm-members__password-row">
            <input
              id="admin-password-new"
              className="adm-input"
              type={passwordVisible ? "text" : "password"}
              value={password}
              autoComplete="new-password"
              data-autofocus
              onChange={(event) => {
                setPassword(event.target.value);
                setFieldError(null);
                setSubmitError(null);
              }}
              data-testid="admin-password-new"
            />
            <Button
              variant="ghost"
              size="sm"
              ariaPressed={passwordVisible}
              onClick={() => setPasswordVisible((visible) => !visible)}
              testId="admin-password-toggle"
            >
              {passwordVisible ? "隐藏" : "显示"}
            </Button>
            <Button variant="ghost" size="sm" onClick={fillGeneratedPassword} testId="admin-password-generate">
              生成
            </Button>
          </div>
        </FormField>

        <FormField
          label="确认新密码"
          htmlFor="admin-password-confirm"
          hint="再输入一次；两次不一致时不会提交。"
          error={confirmError}
        >
          <input
            id="admin-password-confirm"
            className="adm-input"
            type={passwordVisible ? "text" : "password"}
            value={confirmPassword}
            autoComplete="new-password"
            onChange={(event) => {
              setConfirmPassword(event.target.value);
              setConfirmError(null);
              setSubmitError(null);
            }}
            data-testid="admin-password-confirm"
          />
        </FormField>

        {submitError && (
          <p className={`adm-members__error ${styles.errorText}`} role="alert" data-testid="admin-password-error">
            {submitError}
          </p>
        )}
      </div>
    </DesktopDialog>
  );
}
