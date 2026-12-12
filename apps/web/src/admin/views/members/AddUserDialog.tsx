/**
 * 人员视图 · 添加用户对话框。
 *
 * 职责：一次提交完成「创建账号 + 加入当前家庭」：显示名、用户名、直接密码、角色；
 * 无初始密码概念、无二次确认、无 step-up（家庭 owner 即开发者本人）。
 *
 * 边界：
 * - 校验只调用 `members/model` 的纯函数（阈值复用 `features/auth/model` 常量）；
 * - 写操作只走 `features/admin/mutations` 的 `useCreateAdminUserMutation`，页面不直接 fetch；
 * - 失败保持全部输入，字段级错误内联显示；成功由父组件负责刷新与行内高亮；
 * - 登录名已存在（409 `hint=invite_existing_account`）是可恢复分支：内联引导改用「邀请已有账号」，
 *   不反复重试创建；
 * - 密码交付防错：二次确认 + 一键生成/复制一次性交付密码；不提供“临时密码强制改密”流程
 *   （服务端未提供首登改密标记，避免伪造能力）。
 *
 * 依赖方向：共享 Dialog/FormField/Icon + 剪贴板工具；不依赖家庭页组件。
 */
import { useCallback, useState } from "react";
import type { CreateAdminUserRequest } from "@guiwei/shared";

import { Button } from "../../../components/ui";
import { DesktopDialog } from "../../../components/desktop/Dialog";
import { FormField } from "../../../components/layout/FormField";
import { copyToClipboard } from "../../../features/family/invite-link";
import { useCreateAdminUserMutation } from "../../../features/admin/mutations";
import {
  ADD_USER_ROLE_OPTIONS,
  describeAdminUserError,
  generateTemporaryPassword,
  validateAddUserDraft,
  validatePasswordConfirm,
  type AddUserDraft,
} from "./model";
import styles from "../../../components/screens/AdminMembers.module.css";

/** 添加用户对话框属性。 */
export interface AddUserDialogProps {
  open: boolean;
  /** 当前是否在线；离线禁用提交（保留已填内容）。 */
  online: boolean;
  onClose: () => void;
  /** 创建成功（父组件负责关闭、Toast、刷新与高亮新行）。 */
  onCreated: (user: { displayName: string; memberId: string }) => void;
  /** 登录名已存在时改用邀请流程（父组件切换到邀请对话框）。 */
  onUseInvite: () => void;
}

/** 字段级错误。 */
interface FieldErrors {
  displayName?: string;
  loginId?: string;
  password?: string;
}

/** 添加用户对话框。 */
export default function AddUserDialog({
  open,
  online,
  onClose,
  onCreated,
  onUseInvite,
}: AddUserDialogProps) {
  const mutation = useCreateAdminUserMutation();
  const [draft, setDraft] = useState<AddUserDraft>({
    displayName: "",
    loginId: "",
    password: "",
    role: "editor",
  });
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [passwordVisible, setPasswordVisible] = useState(false);
  const [confirmPassword, setConfirmPassword] = useState("");
  const [inviteHint, setInviteHint] = useState(false);
  const [copied, setCopied] = useState(false);

  const reset = useCallback(() => {
    setDraft({ displayName: "", loginId: "", password: "", role: "editor" });
    setFieldErrors({});
    setSubmitError(null);
    setPasswordVisible(false);
    setConfirmPassword("");
    setInviteHint(false);
    setCopied(false);
  }, []);

  const close = useCallback(() => {
    reset();
    onClose();
  }, [reset, onClose]);

  const update = useCallback(<K extends keyof AddUserDraft>(key: K, value: AddUserDraft[K]) => {
    setDraft((current) => ({ ...current, [key]: value }));
    setFieldErrors((current) => ({ ...current, [key]: undefined }));
    setSubmitError(null);
  }, []);

  const submit = useCallback(() => {
    if (mutation.isPending) return;
    if (!online) {
      setSubmitError("当前离线，添加用户需要联网。");
      return;
    }
    const validation = validateAddUserDraft(draft);
    if (!validation.ok) {
      setFieldErrors({ [validation.field]: validation.message });
      setSubmitError(null);
      return;
    }
    const confirmError = validatePasswordConfirm(draft.password, confirmPassword);
    if (confirmError !== null) {
      setFieldErrors({ password: confirmError.message });
      setSubmitError(null);
      return;
    }
    const input: CreateAdminUserRequest = {
      displayName: draft.displayName.trim(),
      loginId: draft.loginId.trim(),
      password: draft.password,
      role: draft.role,
    };
    setFieldErrors({});
    setSubmitError(null);
    mutation.mutate(input, {
      onSuccess: (response) => {
        const { displayName, memberId } = response.user;
        reset();
        onCreated({ displayName, memberId });
      },
      onError: (error) => {
        const copy = describeAdminUserError(error);
        setInviteHint(copy.hint === "invite_existing_account");
        if (copy.field !== null) {
          setFieldErrors({ [copy.field]: copy.message });
        } else {
          setSubmitError(copy.message);
        }
      },
    });
  }, [mutation, online, draft, confirmPassword, reset, onCreated]);

  /** 生成一次性交付密码并写入两次输入（不自动复制：让 owner 先确认）。 */
  const fillGeneratedPassword = useCallback(() => {
    const password = generateTemporaryPassword();
    setDraft((current) => ({ ...current, password }));
    setConfirmPassword(password);
    setPasswordVisible(true);
    setFieldErrors((current) => ({ ...current, password: undefined }));
    setSubmitError(null);
    setCopied(false);
  }, []);

  /** 复制当前密码（交付给成员；剪贴板不可用时提示手动复制）。 */
  const copyPassword = useCallback(async () => {
    if (draft.password.length === 0) return;
    const ok = await copyToClipboard(draft.password);
    if (!ok) {
      setSubmitError("复制失败，请手动选中密码后复制。");
      return;
    }
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1_500);
  }, [draft.password]);

  return (
    <DesktopDialog
      open={open}
      title="添加用户"
      subtitle="创建账号并加入当前家庭；把用户名和密码告诉对方，对方即可登录。"
      onClose={close}
      size="sm"
      testId="admin-add-user-dialog"
      footer={
        <>
          <Button variant="ghost" onClick={close} testId="admin-add-user-cancel">
            取消
          </Button>
          <Button
            variant="primary"
            onClick={submit}
            disabled={mutation.isPending || !online}
            title={!online ? "当前离线，添加用户需要联网" : undefined}
            testId="admin-add-user-submit"
          >
            {mutation.isPending ? "正在添加…" : "添加用户"}
          </Button>
        </>
      }
    >
      <div className="adm-members__form">
        <FormField label="显示名" htmlFor="admin-add-user-name" error={fieldErrors.displayName ?? null}>
          <input
            id="admin-add-user-name"
            className="adm-input"
            value={draft.displayName}
            autoComplete="off"
            data-autofocus
            onChange={(event) => update("displayName", event.target.value)}
            data-testid="admin-add-user-name"
          />
        </FormField>

        <FormField
          label="用户名"
          htmlFor="admin-add-user-login-id"
          hint="3–40 个字符，登录时使用；不能包含空格。"
          error={fieldErrors.loginId ?? null}
        >
          <input
            id="admin-add-user-login-id"
            className="adm-input"
            value={draft.loginId}
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            onChange={(event) => update("loginId", event.target.value)}
            data-testid="admin-add-user-login-id"
          />
        </FormField>

        <FormField
          label="密码"
          htmlFor="admin-add-user-password"
          hint="至少 12 位，不要求复杂度；可一键生成一次性交付密码。"
          error={fieldErrors.password ?? null}
        >
          <div className="adm-members__password-row">
            <input
              id="admin-add-user-password"
              className="adm-input"
              type={passwordVisible ? "text" : "password"}
              value={draft.password}
              autoComplete="new-password"
              onChange={(event) => update("password", event.target.value)}
              data-testid="admin-add-user-password"
            />
            <Button
              variant="ghost"
              size="sm"
              ariaPressed={passwordVisible}
              onClick={() => setPasswordVisible((visible) => !visible)}
              testId="admin-add-user-password-toggle"
            >
              {passwordVisible ? "隐藏" : "显示"}
            </Button>
            <Button variant="ghost" size="sm" onClick={fillGeneratedPassword} testId="admin-add-user-password-generate">
              生成
            </Button>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => void copyPassword()}
              disabled={draft.password.length === 0}
              testId="admin-add-user-password-copy"
            >
              {copied ? "已复制" : "复制"}
            </Button>
          </div>
        </FormField>

        <FormField
          label="确认密码"
          htmlFor="admin-add-user-password-confirm"
          hint="再输入一次，避免手滑导致对方无法登录。"
        >
          <input
            id="admin-add-user-password-confirm"
            className="adm-input"
            type={passwordVisible ? "text" : "password"}
            value={confirmPassword}
            autoComplete="new-password"
            onChange={(event) => {
              setConfirmPassword(event.target.value);
              setFieldErrors((current) => ({ ...current, password: undefined }));
              setSubmitError(null);
            }}
            data-testid="admin-add-user-password-confirm"
          />
        </FormField>

        <FormField label="角色" htmlFor="admin-add-user-role">
          <select
            id="admin-add-user-role"
            className="adm-input"
            value={draft.role}
            onChange={(event) => update("role", event.target.value as AddUserDraft["role"])}
            data-testid="admin-add-user-role"
          >
            {ADD_USER_ROLE_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </FormField>

        {inviteHint && (
          <div className="adm-members__invite-hint" data-testid="admin-add-user-invite-hint">
            <p className={`adm-members__hint ${styles.hint}`}>
              这个登录名可能属于一个已有账号：不要重复创建。改用邀请可以让对方用原账号加入本家庭，
              原有 Passkey 与恢复码保留。
            </p>
            <Button variant="primary" size="sm" onClick={onUseInvite} testId="admin-add-user-use-invite">
              改用邀请已有账号
            </Button>
          </div>
        )}

        {submitError && (
          <p className={`adm-members__error ${styles.errorText}`} role="alert" data-testid="admin-add-user-error">
            {submitError}
          </p>
        )}

        <p className={`adm-members__hint ${styles.hint}`}>
          添加后，把用户名和密码当面或私下告诉对方，对方即可登录并自行添加 Passkey。
          如果对方已有账号，请改用邀请（关闭本对话框后点「邀请成员」）。
        </p>
      </div>
    </DesktopDialog>
  );
}
