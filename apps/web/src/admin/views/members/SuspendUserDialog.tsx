/**
 * 人员视图 · 停用/恢复账号确认对话框。
 *
 * 职责：owner 停用（可填原因，立即吊销全部会话并禁止登录）或恢复（解除登录拦截，不恢复旧会话）
 * 成员账号；两者都写审计并通知本人（服务端事务内完成）。
 *
 * 边界：
 * - 能力判定只调用 `members/model.accountLifecycleState`（owner + 非本人 + 目标状态）；
 * - 写操作只走 `features/admin/mutations` 的 suspend/resume mutation；
 * - 不在前端伪造“登录假成功”修复：登录拦截由服务端负责，本对话框只做治理入口。
 *
 * 依赖方向：共享 Dialog；不依赖家庭页组件。
 */
import { useCallback, useEffect, useState } from "react";

import { Button } from "../../../components/ui";
import { DesktopDialog } from "../../../components/desktop/Dialog";
import { FormField } from "../../../components/layout/FormField";
import {
  useResumeAdminUserMutation,
  useSuspendAdminUserMutation,
} from "../../../features/admin/mutations";
import { describeAccountAdminError } from "../../../features/admin/model";
import {
  accountLifecycleState,
  resumeUserCopy,
  suspendUserCopy,
  type MemberTableRow,
} from "./model";
import type { ApiRole } from "@guiwei/shared";
import styles from "../../../components/screens/AdminMembers.module.css";

/** 停用/恢复模式。 */
export type SuspendMode = "suspend" | "resume";

/** 停用/恢复对话框属性。 */
export interface SuspendUserDialogProps {
  target: MemberTableRow | null;
  mode: SuspendMode;
  open: boolean;
  /** 当前会话角色（用于能力判定提示）。 */
  actor: ApiRole | null;
  online: boolean;
  onClose: () => void;
  /** 成功：父组件刷新列表并给出反馈；返回被吊销的会话数。 */
  onDone: (result: { mode: SuspendMode; displayName: string; revokedSessions: number }) => void;
}

/** 停用/恢复账号确认对话框。 */
export default function SuspendUserDialog({
  target,
  mode,
  open,
  actor,
  online,
  onClose,
  onDone,
}: SuspendUserDialogProps) {
  const suspendMutation = useSuspendAdminUserMutation();
  const resumeMutation = useResumeAdminUserMutation();
  const [reason, setReason] = useState("");
  const [submitError, setSubmitError] = useState<string | null>(null);
  const pending = suspendMutation.isPending || resumeMutation.isPending;

  useEffect(() => {
    if (!open) return;
    setReason("");
    setSubmitError(null);
  }, [open, target, mode]);

  const close = useCallback(() => {
    if (pending) return;
    setSubmitError(null);
    onClose();
  }, [pending, onClose]);

  const submit = useCallback(() => {
    if (target === null || pending) return;
    if (!online) {
      setSubmitError("当前离线，账号治理需要联网。");
      return;
    }
    const lifecycle = accountLifecycleState(actor, target);
    if (mode === "suspend" && !lifecycle.canSuspend) {
      setSubmitError(lifecycle.suspendDisabledReason ?? "当前状态不能停用该账号。");
      return;
    }
    if (mode === "resume" && !lifecycle.canResume) {
      setSubmitError(lifecycle.resumeDisabledReason ?? "当前状态不能恢复该账号。");
      return;
    }
    setSubmitError(null);
    const trimmedReason = reason.trim();
    const input = trimmedReason.length > 0 ? { reason: trimmedReason } : {};
    const onSuccess = (result: { revokedSessions: number }) => {
      onDone({ mode, displayName: target.displayName, revokedSessions: result.revokedSessions });
      close();
    };
    const onError = (error: unknown) => setSubmitError(describeAccountAdminError(error));
    if (mode === "suspend") {
      suspendMutation.mutate({ userId: target.userId, input }, { onSuccess, onError });
    } else {
      resumeMutation.mutate({ userId: target.userId, input }, { onSuccess, onError });
    }
  }, [target, pending, online, actor, mode, reason, suspendMutation, resumeMutation, onDone, close]);

  const copy = target === null ? null : mode === "suspend" ? suspendUserCopy(target) : resumeUserCopy(target);
  const isSuspend = mode === "suspend";

  return (
    <DesktopDialog
      open={open}
      title={copy?.title ?? (isSuspend ? "停用账号" : "恢复账号")}
      subtitle={
        isSuspend
          ? "停用会立即吊销全部登录会话并阻止登录；操作写入审计并通知本人。"
          : "恢复只解除登录拦截；旧会话不会恢复，对方需要重新登录。"
      }
      onClose={close}
      size="sm"
      testId={isSuspend ? "admin-suspend-user-dialog" : "admin-resume-user-dialog"}
      footer={
        <>
          <Button variant="ghost" onClick={close} disabled={pending} testId="admin-suspend-cancel">
            取消
          </Button>
          <Button
            variant={isSuspend ? "danger" : "primary"}
            onClick={submit}
            disabled={pending || !online}
            title={!online ? "当前离线，账号治理需要联网" : undefined}
            testId="admin-suspend-submit"
          >
            {pending ? "正在提交…" : isSuspend ? "确认停用" : "确认恢复"}
          </Button>
        </>
      }
    >
      <div className="adm-members__form">
        {copy && (
          <ul className={`adm-members__confirm-lines ${styles.confirmLines}`}>
            {copy.lines.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        )}

        {isSuspend && (
          <FormField
            label="停用原因（可选）"
            htmlFor="admin-suspend-reason"
            hint="会写入审计与状态元数据并随通知发送给本人，不要填写密码等敏感内容。"
          >
            <textarea
              id="admin-suspend-reason"
              className="adm-input adm-members__reason"
              value={reason}
              maxLength={200}
              rows={3}
              onChange={(event) => {
                setReason(event.target.value);
                setSubmitError(null);
              }}
              data-testid="admin-suspend-reason"
            />
          </FormField>
        )}

        {submitError && (
          <p className={`adm-members__error ${styles.errorText}`} role="alert" data-testid="admin-suspend-error">
            {submitError}
          </p>
        )}
      </div>
    </DesktopDialog>
  );
}
