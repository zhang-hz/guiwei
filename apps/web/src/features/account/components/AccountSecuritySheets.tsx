/**
 * 账号页安全 Sheet：设置/修改密码、添加 Passkey、重命名 Passkey、移除 Passkey。
 *
 * 职责：只负责 Sheet 内的输入、校验展示与 WebAuthn 调用编排；网络命令来自
 * `features/auth/security-mutations`，错误文案映射来自 `features/family/security-model`。
 *
 * 边界：不做页面级导航与区块反馈（由 `screens/Account` 承接 onFeedback）；
 * 不复制密码/恢复码校验阈值（复用共享纯函数与后端权威校验）。
 *
 * 依赖方向：features/account → features/auth + features/family 的共享表单/模型、
 * components/layout；不得被 data 层反向依赖。
 *
 * 关键不变量：
 * - 移除 Passkey 是破坏性动作：Sheet 内明确「所有设备都不能再用它登录」，
 *   最后一个认证因子需恢复码二次验证（422 时补输入，而不是预判）；
 * - Passkey 标题永不为「未命名设备」；未命名时展示类型描述并提供命名动作；
 * - 敏感 Sheet 提交中禁用输入，失败不关闭、保留输入。
 */
import { useEffect, useRef, useState } from "react";

import type { PasskeySummary } from "@guiwei/shared";

import { ActionBar, FormField, Sheet } from "../../../components/layout";
import { Icon } from "../../../lib/icons";
import {
  useBeginAddPasskeyMutation,
  useBeginStepUpMutation,
  useChangePasswordMutation,
  useDeletePasskeyMutation,
  useFinishAddPasskeyMutation,
  useFinishStepUpMutation,
  useRenamePasskeyMutation,
} from "../../auth/security-mutations";
import { startPasskeyAuthentication, startPasskeyRegistration } from "../../auth/webauthn";
import { describeAuthError } from "../../auth/model";
import { PasswordSheet } from "../../family/components/AccountSecurityForms";
import { isMissingAuthFactorError, passkeyRevokeError } from "../../family/security-model";
import { passkeyView, type AccountFeedback } from "../model";

/** 无密码账号设置密码：Passkey step-up 或恢复码。 */
export function SetPasswordSheet({
  open,
  hasPasskeys,
  onClose,
  onFeedback,
}: {
  open: boolean;
  hasPasskeys: boolean;
  onClose: () => void;
  onFeedback: (feedback: AccountFeedback | null) => void;
}) {
  const changePassword = useChangePasswordMutation();
  const beginStepUp = useBeginStepUpMutation();
  const finishStepUp = useFinishStepUpMutation();
  const [mode, setMode] = useState<"stepup" | "recovery">("stepup");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [recoveryCode, setRecoveryCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [stepUpChallenge, setStepUpChallenge] = useState<{
    challengeId: string;
    options: Record<string, unknown>;
    expiresAt: string;
  } | null>(null);
  const preparedRef = useRef(false);

  useEffect(() => {
    if (!open) {
      preparedRef.current = false;
      setStepUpChallenge(null);
      return;
    }
    if (!hasPasskeys || mode !== "stepup" || preparedRef.current) return;
    preparedRef.current = true;
    beginStepUp.mutate(undefined, {
      onSuccess: (data) => setStepUpChallenge(data),
      onError: () => setMode("recovery"),
    });
  }, [open, hasPasskeys, mode, beginStepUp]);

  const reset = () => {
    setNewPassword("");
    setConfirmPassword("");
    setRecoveryCode("");
    setError(null);
    setStepUpChallenge(null);
    setMode("stepup");
  };
  const close = () => {
    reset();
    onClose();
  };

  const submit = async () => {
    setError(null);
    if (newPassword.length < 12) {
      setError("密码至少 12 位");
      return;
    }
    if (newPassword !== confirmPassword) {
      setError("两次输入的密码不一致");
      return;
    }
    try {
      if (mode === "recovery") {
        if (recoveryCode.replace(/[\s-]/gu, "").length < 8) {
          setError("请输入恢复码");
          return;
        }
        await changePassword.mutateAsync({ recoveryCode, newPassword });
      } else {
        if (!hasPasskeys) {
          setError("账号没有 Passkey，请改用恢复码设置密码");
          return;
        }
        // step-up begin 在打开 Sheet 时预取；提交手势内直接调起认证器（Safari 要求）。
        const prepared =
          stepUpChallenge !== null &&
          Date.parse(stepUpChallenge.expiresAt) - Date.now() > 30_000
            ? stepUpChallenge
            : await beginStepUp.mutateAsync();
        const credential = await startPasskeyAuthentication(prepared.options);
        await finishStepUp.mutateAsync({ challengeId: prepared.challengeId, credential });
        await changePassword.mutateAsync({ newPassword });
      }
      onFeedback({ tone: "notice", text: "密码已设置；现在可以在其他设备用用户名 + 密码登录" });
      close();
    } catch (failure) {
      setError(describeAuthError(failure));
    }
  };

  return (
    <Sheet
      open={open}
      onClose={close}
      title="设置密码"
      subtitle="用户名 + 密码是在新手机 / 电脑登录的兜底方式"
      footer={
        <ActionBar
          primary={{
            label: "设置密码",
            busy: changePassword.isPending || beginStepUp.isPending || finishStepUp.isPending,
            busyLabel: "正在设置…",
            onClick: () => void submit(),
            testId: "account-set-password-confirm",
          }}
          secondary={{ label: "取消", onClick: close }}
          variant="pinned"
        />
      }
    >
      <div data-testid="account-set-password-sheet">
        {hasPasskeys ? (
          <p className="auth-hint">
            本次需要在本机 Passkey 上完成一次面容 / 指纹验证（
            {stepUpChallenge ? "已准备验证" : "正在准备验证…"}）。
          </p>
        ) : (
          <p className="auth-hint">账号还没有 Passkey，请用一组未使用的恢复码验证身份。</p>
        )}
        <FormField label="新密码" htmlFor="account-new-password" hint="至少 12 位；不要求复杂度">
          <input
            id="account-new-password"
            className="form-input"
            type="password"
            value={newPassword}
            autoComplete="new-password"
            disabled={changePassword.isPending}
            onChange={(event) => setNewPassword(event.target.value)}
          />
        </FormField>
        <FormField label="确认密码" htmlFor="account-confirm-password">
          <input
            id="account-confirm-password"
            className="form-input"
            type="password"
            value={confirmPassword}
            autoComplete="new-password"
            disabled={changePassword.isPending}
            onChange={(event) => setConfirmPassword(event.target.value)}
          />
        </FormField>
        {!hasPasskeys && (
          <FormField label="恢复码" htmlFor="account-recovery-code" hint="一组未使用过的恢复码">
            <input
              id="account-recovery-code"
              className="form-input"
              value={recoveryCode}
              autoComplete="one-time-code"
              disabled={changePassword.isPending}
              onChange={(event) => setRecoveryCode(event.target.value)}
            />
          </FormField>
        )}
        {error && (
          <div className="inline-feedback inline-feedback--error" role="alert" data-testid="account-set-password-error">
            <Icon name="shield" size={14} strokeWidth={2} />
            <span>{error}</span>
          </div>
        )}
      </div>
    </Sheet>
  );
}

/** 已设置密码的账号：复用共享密码修改表单。 */
export function ChangePasswordSheet({
  open,
  onClose,
  onFeedback,
}: {
  open: boolean;
  onClose: () => void;
  onFeedback: (feedback: AccountFeedback | null) => void;
}) {
  return <PasswordSheet open={open} onClose={onClose} onFeedback={onFeedback} />;
}

/** 登录后添加 Passkey（step-up 或当前密码重验）。 */
export function AddPasskeySheet({
  open,
  hasPassword,
  hasPasskeys,
  onClose,
  onFeedback,
}: {
  open: boolean;
  hasPassword: boolean;
  hasPasskeys: boolean;
  onClose: () => void;
  onFeedback: (feedback: AccountFeedback | null) => void;
}) {
  const beginAdd = useBeginAddPasskeyMutation();
  const finishAdd = useFinishAddPasskeyMutation();
  const beginStepUp = useBeginStepUpMutation();
  const finishStepUp = useFinishStepUpMutation();
  const [currentPassword, setCurrentPassword] = useState("");
  const [label, setLabel] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const close = () => {
    setCurrentPassword("");
    setLabel("");
    setError(null);
    onClose();
  };

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      if (!hasPassword && !hasPasskeys) {
        setError("没有可用的验证方式；请先用恢复码设置密码");
        return;
      }
      if (hasPassword) {
        const begin = await beginAdd.mutateAsync(
          currentPassword.length === 0 ? {} : { currentPassword },
        );
        const credential = await startPasskeyRegistration(begin.options);
        const passkey = await finishAdd.mutateAsync({
          challengeId: begin.challengeId,
          credential,
          ...(label.trim().length === 0 ? {} : { label: label.trim() }),
        });
        onFeedback({
          tone: "notice",
          text: passkey.backupEligible
            ? "Passkey 已添加；它支持云同步，换设备也能使用"
            : "Passkey 已添加；这台设备下次可直接用它登录",
        });
      } else {
        const stepUp = await beginStepUp.mutateAsync();
        const assertion = await startPasskeyAuthentication(stepUp.options);
        await finishStepUp.mutateAsync({ challengeId: stepUp.challengeId, credential: assertion });
        const begin = await beginAdd.mutateAsync({});
        const credential = await startPasskeyRegistration(begin.options);
        const passkey = await finishAdd.mutateAsync({
          challengeId: begin.challengeId,
          credential,
          ...(label.trim().length === 0 ? {} : { label: label.trim() }),
        });
        onFeedback({
          tone: "notice",
          text: passkey.backupEligible
            ? "Passkey 已添加；它支持云同步，换设备也能使用"
            : "Passkey 已添加；这台设备下次可直接用它登录",
        });
      }
      close();
    } catch (failure) {
      setError(describeAuthError(failure));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Sheet
      open={open}
      onClose={close}
      title="添加 Passkey"
      subtitle="添加后可用面容 / 指纹登录；是否可跨设备使用取决于认证器是否支持云同步"
      footer={
        <ActionBar
          primary={{
            label: "开始添加",
            busy,
            busyLabel: "正在添加…",
            onClick: () => void submit(),
            testId: "account-add-passkey-confirm",
          }}
          secondary={{ label: "取消", onClick: close }}
          variant="pinned"
        />
      }
    >
      <div data-testid="account-add-passkey-sheet">
        {hasPassword && (
          <FormField
            label="当前密码"
            htmlFor="account-add-passkey-password"
            hint="如果会话刚做过 Passkey 验证，可留空"
          >
            <input
              id="account-add-passkey-password"
              className="form-input"
              type="password"
              value={currentPassword}
              autoComplete="current-password"
              disabled={busy}
              onChange={(event) => setCurrentPassword(event.target.value)}
            />
          </FormField>
        )}
        {!hasPassword && (
          <p className="auth-hint">本机将先要求一次已注册 Passkey 的面容 / 指纹验证。</p>
        )}
        <FormField
          label="设备名称（可选）"
          htmlFor="account-add-passkey-label"
          hint="例如：这台 iPhone 的 Passkey"
        >
          <input
            id="account-add-passkey-label"
            className="form-input"
            value={label}
            maxLength={60}
            disabled={busy}
            onChange={(event) => setLabel(event.target.value)}
          />
        </FormField>
        {error && (
          <div className="inline-feedback inline-feedback--error" role="alert" data-testid="account-add-passkey-error">
            <Icon name="shield" size={14} strokeWidth={2} />
            <span>{error}</span>
          </div>
        )}
      </div>
    </Sheet>
  );
}

/** 重命名 Passkey：未命名时用类型描述作默认提示，第一次命名即写入用户标签。 */
export function RenamePasskeySheet({
  target,
  onClose,
  onFeedback,
}: {
  target: PasskeySummary | null;
  onClose: () => void;
  onFeedback: (feedback: AccountFeedback | null) => void;
}) {
  const rename = useRenamePasskeyMutation();
  const [label, setLabel] = useState(target?.label ?? "");
  const [error, setError] = useState<string | null>(null);
  const view = target ? passkeyView(target) : null;

  useEffect(() => {
    setLabel(target?.label ?? "");
    setError(null);
  }, [target]);

  const submit = () => {
    if (!target) return;
    if (label.trim().length === 0) {
      setError("请输入设备名称");
      return;
    }
    rename.mutate(
      { passkeyId: target.id, label: label.trim() },
      {
        onSuccess: () => {
          onFeedback({ tone: "notice", text: "Passkey 名称已更新" });
          onClose();
        },
        onError: (failure) => setError(describeAuthError(failure)),
      },
    );
  };

  return (
    <Sheet
      open={target !== null}
      onClose={onClose}
      title="重命名 Passkey"
      subtitle={view ? `${view.typeLabel} · ${view.syncLabel}` : undefined}
      footer={
        <ActionBar
          primary={{
            label: "保存名称",
            busy: rename.isPending,
            busyLabel: "正在保存…",
            onClick: submit,
            testId: "account-rename-passkey-confirm",
          }}
          secondary={{ label: "取消", onClick: onClose }}
          variant="pinned"
        />
      }
    >
      <FormField
        label="Passkey 名称"
        htmlFor="account-rename-passkey"
        hint="用于在登录方式和设备列表中识别，不会影响凭据本身"
        error={error}
      >
        <input
          id="account-rename-passkey"
          className="form-input"
          value={label}
          maxLength={60}
          placeholder={view?.typeLabel}
          onChange={(event) => setLabel(event.target.value)}
        />
      </FormField>
    </Sheet>
  );
}

/** 移除 Passkey：破坏性动作，最后一个认证因子需恢复码。 */
export function RemovePasskeySheet({
  target,
  onClose,
  onFeedback,
}: {
  target: PasskeySummary | null;
  onClose: () => void;
  onFeedback: (feedback: AccountFeedback | null) => void;
}) {
  const remove = useDeletePasskeyMutation();
  const [recoveryCode, setRecoveryCode] = useState("");
  const [needRecovery, setNeedRecovery] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const view = target ? passkeyView(target) : null;

  useEffect(() => {
    setRecoveryCode("");
    setNeedRecovery(false);
    setError(null);
  }, [target]);

  const submit = () => {
    if (!target) return;
    remove.mutate(
      {
        passkeyId: target.id,
        ...(needRecovery ? { recoveryCode } : {}),
      },
      {
        onSuccess: () => {
          onFeedback({ tone: "notice", text: "Passkey 已移除；使用它的设备不能再登录本账号" });
          onClose();
        },
        onError: (failure) => {
          // 最后一个认证因子保护：422 时补恢复码输入，而不是预判账号是否有密码。
          if (!needRecovery && isMissingAuthFactorError(failure)) {
            setNeedRecovery(true);
            return;
          }
          setError(passkeyRevokeError(failure));
        },
      },
    );
  };

  return (
    <Sheet
      open={target !== null}
      onClose={onClose}
      title="移除 Passkey"
      subtitle={view ? `${view.title} · ${view.lastUsedLabel}` : undefined}
      footer={
        <ActionBar
          primary={{
            label: "移除 Passkey",
            tone: "danger",
            busy: remove.isPending,
            busyLabel: "正在移除…",
            onClick: submit,
            testId: "account-delete-passkey-confirm",
          }}
          secondary={{ label: "取消", onClick: onClose }}
          variant="pinned"
        />
      }
    >
      <div data-testid="account-remove-passkey-sheet">
        <p className="security-warning">
          移除后，所有使用它的设备都不能再用它登录本账号；认证器里的云备份副本不会自动删除，
          但已无法登录本账号。
        </p>
        {view && (
          <p className="inline-hint">
            名称：{view.title} · 类型：{view.typeLabel} · {view.syncLabel}
          </p>
        )}
        {needRecovery && (
          <FormField
            label="恢复码"
            htmlFor="account-delete-recovery"
            hint="移除最后一个认证因子时必填：确认你还有其它恢复账号的方式"
          >
            <input
              id="account-delete-recovery"
              className="form-input"
              value={recoveryCode}
              autoComplete="one-time-code"
              onChange={(event) => setRecoveryCode(event.target.value)}
            />
          </FormField>
        )}
        {error && (
          <div className="inline-feedback inline-feedback--error" role="alert" data-testid="account-delete-passkey-error">
            <Icon name="shield" size={14} strokeWidth={2} />
            <span>{error}</span>
          </div>
        )}
      </div>
    </Sheet>
  );
}
