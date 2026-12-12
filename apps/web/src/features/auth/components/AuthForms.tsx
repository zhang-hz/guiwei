/**
 * 认证表单组件：密码登录、恢复码、首次部署创建家庭、受邀加入、恢复码展示。
 *
 * 约束：
 * - 表单只做受控输入与提交回调；校验在 `features/auth/model.ts`，错误由父级传入；
 * - 提交中禁用输入与按钮（`submitting`），失败不清空输入；
 * - 字段级错误用 `aria-invalid` + `aria-describedby`，错误文本为内联可读原因。
 */
import { useState } from "react";
import type { InvitePreviewResponse } from "@guiwei/shared";

import { FormField } from "../../../components/layout";
import { Button } from "../../../components/ui";
import { Icon } from "../../../lib/icons";
import surfaces from "../../../components/surfaces/auth/AuthSurfaces.module.css";
import type { AuthFailure } from "../bootstrap";
import {
  fieldErrorOf,
  validateBootstrap,
  validateInvite,
  validatePasswordLogin,
  validateRecovery,
  type BootstrapDraft,
  type InviteDraft,
  type PasswordLoginDraft,
  type RecoveryDraft,
  type ValidationResult,
} from "../model";

/** 表单通用提交按钮（含处理中状态）。 */
function SubmitButton({
  label,
  busy,
  disabled,
  icon = "arrowRight",
}: {
  label: string;
  busy: boolean;
  disabled?: boolean;
  icon?: Parameters<typeof Icon>[0]["name"];
}) {
  return (
    <Button
      type="submit"
      variant="primary"
      block
      testId="auth-submit"
      disabled={busy || disabled}
    >
      <Icon name={busy ? "clock" : icon} size={20} strokeWidth={2} />
      {busy ? "请稍候…" : label}
    </Button>
  );
}

/**
 * 认证失败提示：可读文案 + 可复制的问题编号/请求编号。
 *
 * 问题编号与请求编号只在服务端返回时展示；复制动作失败不影响文案展示。
 */
export function AuthErrorNotice({
  failure,
  inline = false,
}: {
  failure: AuthFailure | string | null | undefined;
  inline?: boolean;
}) {
  const [copied, setCopied] = useState(false);
  if (!failure) return null;
  const info: AuthFailure = typeof failure === "string" ? { message: failure } : failure;
  const meta = [
    info.code ? `问题编号 ${info.code}` : null,
    info.requestId ? `请求编号 ${info.requestId}` : null,
  ]
    .filter((entry): entry is string => entry !== null)
    .join(" · ");

  const copy = () => {
    const clipboard = navigator.clipboard;
    if (!clipboard) return;
    const lines = [
      info.message,
      info.code ? `问题编号: ${info.code}` : null,
      info.requestId ? `请求编号: ${info.requestId}` : null,
    ].filter((entry): entry is string => entry !== null);
    void clipboard
      .writeText(lines.join("\n"))
      .then(() => setCopied(true))
      .catch(() => undefined);
  };

  return (
    <div className={inline ? `${surfaces.error} ${surfaces.errorInline}` : surfaces.error} role="alert">
      <Icon name="shield" size={15} strokeWidth={1.9} />
      <div className={surfaces.errorBody}>
        <span>{info.message}</span>
        {meta ? (
          // 技术编号默认收起：首屏只给可操作的一句话，需要报障时再展开复制。
          <details className={surfaces.errorMeta}>
            <summary>遇到问题？查看问题编号</summary>
            <span className={surfaces.errorMetaRow}>
              <span>{meta}</span>
              <button type="button" className={surfaces.errorCopy} onClick={copy}>
                {copied ? "已复制" : "复制"}
              </button>
            </span>
          </details>
        ) : null}
      </div>
    </div>
  );
}

/** 密码登录表单。 */
export function PasswordForm({
  busy,
  error,
  onSubmit,
  onBack,
  onRecovery,
  showBack = true,
  recoveryTestId,
  formTestId,
}: {
  busy: boolean;
  error?: AuthFailure | string | null;
  onSubmit: (draft: PasswordLoginDraft) => void;
  onBack?: () => void;
  onRecovery: () => void;
  /** 作为登录页默认主表单时隐藏“返回”（没有上一级）。 */
  showBack?: boolean;
  /** 恢复入口的稳定测试锚点；登录页首屏直接展示密码表单时由页面传入。 */
  recoveryTestId?: string;
  /** 密码登录表单的稳定测试锚点；登录页把密码表单作为首屏入口时由页面传入。 */
  formTestId?: string;
}) {
  const [loginId, setLoginId] = useState("");
  const [password, setPassword] = useState("");
  const [validation, setValidation] = useState<ValidationResult>({ ok: true });

  return (
    <form
      className="auth-form"
      data-testid={formTestId}
      onSubmit={(event) => {
        event.preventDefault();
        const result = validatePasswordLogin({ loginId, password });
        setValidation(result);
        if (result.ok) onSubmit({ loginId, password });
      }}
    >
      <FormField label="用户名" htmlFor="auth-login-id" error={fieldErrorOf(validation, "loginId")}>
        <input
          id="auth-login-id"
          className="form-input"
          value={loginId}
          autoComplete="username"
          disabled={busy}
          aria-invalid={Boolean(fieldErrorOf(validation, "loginId"))}
          onChange={(event) => setLoginId(event.target.value)}
        />
      </FormField>
      <FormField label="密码" htmlFor="auth-password" error={fieldErrorOf(validation, "password")}>
        <input
          id="auth-password"
          className="form-input"
          type="password"
          value={password}
          autoComplete="current-password"
          disabled={busy}
          aria-invalid={Boolean(fieldErrorOf(validation, "password"))}
          onChange={(event) => setPassword(event.target.value)}
        />
      </FormField>
      {error && <AuthErrorNotice failure={error} inline />}
      <SubmitButton label="登录" busy={busy} icon="lock" />
      <div className="auth-links">
        <button
          type="button"
          className={surfaces.link}
          onClick={onRecovery}
          disabled={busy}
          data-testid={recoveryTestId}
        >
          忘记密码？用恢复码找回
        </button>
        {showBack && onBack && (
          <button type="button" className={surfaces.link} onClick={onBack} disabled={busy}>
            返回
          </button>
        )}
      </div>
    </form>
  );
}

/** 恢复码重置表单。 */
export function RecoveryForm({
  busy,
  error,
  onSubmit,
  onBack,
}: {
  busy: boolean;
  error?: AuthFailure | string | null;
  onSubmit: (draft: RecoveryDraft) => void;
  onBack: () => void;
}) {
  const [loginId, setLoginId] = useState("");
  const [recoveryCode, setRecoveryCode] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [addPasskey, setAddPasskey] = useState(false);
  const [validation, setValidation] = useState<ValidationResult>({ ok: true });

  return (
    <form
      className="auth-form"
      onSubmit={(event) => {
        event.preventDefault();
        const result = validateRecovery({ loginId, recoveryCode, newPassword });
        setValidation(result);
        if (result.ok) onSubmit({ loginId, recoveryCode, newPassword, addPasskey });
      }}
    >
      <FormField
        label="登录标识"
        htmlFor="auth-recovery-login"
        error={fieldErrorOf(validation, "loginId")}
      >
        <input
          id="auth-recovery-login"
          className="form-input"
          value={loginId}
          autoComplete="username"
          disabled={busy}
          onChange={(event) => setLoginId(event.target.value)}
        />
      </FormField>
      <FormField
        label="恢复码"
        htmlFor="auth-recovery-code"
        error={fieldErrorOf(validation, "recoveryCode")}
        hint="每组只能使用一次，不区分大小写"
      >
        <input
          id="auth-recovery-code"
          className="form-input"
          value={recoveryCode}
          autoComplete="one-time-code"
          disabled={busy}
          onChange={(event) => setRecoveryCode(event.target.value)}
        />
      </FormField>
      <FormField
        label="新密码"
        htmlFor="auth-new-password"
        error={fieldErrorOf(validation, "newPassword")}
        hint="至少 12 位，不要求复杂度"
      >
        <input
          id="auth-new-password"
          className="form-input"
          type="password"
          value={newPassword}
          autoComplete="new-password"
          disabled={busy}
          onChange={(event) => setNewPassword(event.target.value)}
        />
      </FormField>
      <label className={surfaces.check}>
        <input
          type="checkbox"
          checked={addPasskey}
          disabled={busy}
          data-testid="recovery-add-passkey"
          onChange={(event) => setAddPasskey(event.target.checked)}
        />
        <span>恢复后在这台设备添加 Passkey（推荐，下次可用面容/指纹登录）</span>
      </label>
      {error && <AuthErrorNotice failure={error} inline />}
      <SubmitButton label="恢复账户" busy={busy} icon="shield" />
      <button type="button" className={surfaces.link} onClick={onBack} disabled={busy}>
        返回
      </button>
    </form>
  );
}

/** 首次部署：创建首个家庭并注册 Passkey。 */
export function BootstrapForm({
  busy,
  disabled = false,
  error,
  failures = 0,
  onSubmit,
  onRetryChallenge,
  retryAvailable = true,
  onBack,
}: {
  busy: boolean;
  /** 预取挑战准备中：禁用提交，避免在点击手势内先 await 网络。 */
  disabled?: boolean;
  error?: AuthFailure | string | null;
  /** 连续失败次数：达到 2 次后页面不再自动重发，并显示手动出口。 */
  failures?: number;
  onSubmit: (draft: BootstrapDraft) => void;
  /** 显式重新发起注册挑战（失败后不自动调用）。 */
  onRetryChallenge?: () => void;
  retryAvailable?: boolean;
  onBack: () => void;
}) {
  const [familyName, setFamilyName] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [loginId, setLoginId] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [validation, setValidation] = useState<ValidationResult>({ ok: true });
  const [confirmError, setConfirmError] = useState<string | null>(null);

  return (
    <form
      className="auth-form"
      onSubmit={(event) => {
        event.preventDefault();
        const result = validateBootstrap({ familyName, displayName, loginId, password });
        setValidation(result);
        if (password !== confirmPassword) {
          setConfirmError("两次输入的密码不一致");
          return;
        }
        setConfirmError(null);
        if (result.ok) onSubmit({ familyName, displayName, loginId, password });
      }}
    >
      <FormField
        label="家庭名"
        htmlFor="auth-family-name"
        error={fieldErrorOf(validation, "familyName")}
      >
        <input
          id="auth-family-name"
          className="form-input"
          value={familyName}
          disabled={busy}
          placeholder="例如：林家的小窝"
          onChange={(event) => setFamilyName(event.target.value)}
        />
      </FormField>
      <FormField
        label="你的称呼"
        htmlFor="auth-display-name"
        error={fieldErrorOf(validation, "displayName")}
      >
        <input
          id="auth-display-name"
          className="form-input"
          value={displayName}
          disabled={busy}
          placeholder="例如：林太"
          onChange={(event) => setDisplayName(event.target.value)}
        />
      </FormField>
      <FormField
        label="用户名"
        htmlFor="auth-bootstrap-login"
        error={fieldErrorOf(validation, "loginId")}
        hint="3–40 个字符；创建后不可自助修改，请确认拼写"
      >
        <input
          id="auth-bootstrap-login"
          className="form-input"
          value={loginId}
          autoComplete="username"
          disabled={busy}
          onChange={(event) => setLoginId(event.target.value)}
        />
      </FormField>
      <FormField
        label="密码"
        htmlFor="auth-bootstrap-password"
        error={fieldErrorOf(validation, "password")}
        hint="至少 12 位；用于在其他手机/电脑登录，请务必记住"
      >
        <input
          id="auth-bootstrap-password"
          className="form-input"
          type="password"
          value={password}
          autoComplete="new-password"
          disabled={busy}
          onChange={(event) => setPassword(event.target.value)}
        />
      </FormField>
      <FormField
        label="确认密码"
        htmlFor="auth-bootstrap-password-confirm"
        error={confirmError}
      >
        <input
          id="auth-bootstrap-password-confirm"
          className="form-input"
          type="password"
          value={confirmPassword}
          autoComplete="new-password"
          disabled={busy}
          onChange={(event) => setConfirmPassword(event.target.value)}
        />
      </FormField>
      {error && <AuthErrorNotice failure={error} inline />}
      {failures >= 2 && (
        <p className="auth-hint" role="status">
          已连续失败 {failures} 次，不再自动重新发起。请手动重试、复制问题编号与请求编号联系管理员，
          或返回登录。
        </p>
      )}
      {failures > 0 && retryAvailable && onRetryChallenge && (
        <Button
          variant="ghost"
          block
          disabled={busy || disabled}
          onClick={onRetryChallenge}
        >
          重新发起验证
        </Button>
      )}
      <SubmitButton label="创建家庭并注册 Face ID" busy={busy} disabled={disabled} icon="faceid" />
      <button type="button" className={surfaces.link} onClick={onBack} disabled={busy}>
        返回登录
      </button>
    </form>
  );
}

/** 受邀加入表单：预览家庭信息后填写显示名（可选密码）并注册 Passkey。 */
export function InviteForm({
  preview,
  busy,
  error,
  existingSession,
  onSubmit,
  onBack,
}: {
  preview: InvitePreviewResponse;
  busy: boolean;
  error?: AuthFailure | string | null;
  existingSession: boolean;
  onSubmit: (draft: InviteDraft) => void;
  onBack: () => void;
}) {
  const [displayName, setDisplayName] = useState("");
  const [loginId, setLoginId] = useState("");
  const [password, setPassword] = useState("");
  const [validation, setValidation] = useState<ValidationResult>({ ok: true });

  return (
    <form
      className="auth-form"
      onSubmit={(event) => {
        event.preventDefault();
        // 已登录无家庭接受邀请只发空 body（服务端用会话身份），不校验未渲染的新用户字段。
        if (existingSession) {
          onSubmit({ displayName, loginId, password });
          return;
        }
        const result = validateInvite({ displayName, loginId, password });
        setValidation(result);
        if (result.ok) onSubmit({ displayName, loginId, password });
      }}
    >
      <div className={surfaces.invitePreview} data-testid="join-invite-preview">
        <div className={surfaces.inviteEyebrow}>邀请你加入</div>
        <div className={surfaces.inviteName}>{preview.familyName}</div>
        <div className={surfaces.inviteMeta}>
          {preview.role === "editor" ? "可编辑物品与空间" : "可查看和找物"} · 邀请人{" "}
          {preview.inviterName}
        </div>
      </div>
      {existingSession ? (
        <p className="auth-hint">你已经登录，确认后即可加入这个家庭。</p>
      ) : (
        <>
          <FormField
            label="你的称呼"
            htmlFor="auth-invite-name"
            error={fieldErrorOf(validation, "displayName")}
          >
            <input
              id="auth-invite-name"
              className="form-input"
              value={displayName}
              disabled={busy}
              onChange={(event) => setDisplayName(event.target.value)}
            />
          </FormField>
          <FormField
            label="用户名"
            htmlFor="auth-invite-login"
            error={fieldErrorOf(validation, "loginId")}
            hint="3–40 个字符；创建后不可自助修改"
          >
            <input
              id="auth-invite-login"
              className="form-input"
              value={loginId}
              autoComplete="username"
              disabled={busy}
              onChange={(event) => setLoginId(event.target.value)}
            />
          </FormField>
          <FormField
            label="密码"
            htmlFor="auth-invite-password"
            error={fieldErrorOf(validation, "password")}
            hint="至少 12 位；用于在其他手机/电脑登录，请务必记住"
          >
            <input
              id="auth-invite-password"
              className="form-input"
              type="password"
              value={password}
              autoComplete="new-password"
              disabled={busy}
              onChange={(event) => setPassword(event.target.value)}
            />
          </FormField>
        </>
      )}
      {error && <AuthErrorNotice failure={error} inline />}
      <SubmitButton
        label={existingSession ? "加入家庭" : "注册 Face ID 并加入"}
        busy={busy}
        icon={existingSession ? "users" : "faceid"}
      />
      <button type="button" className={surfaces.link} onClick={onBack} disabled={busy}>
        返回
      </button>
    </form>
  );
}

/** 恢复码一次性展示：10 组，提供复制与「我已保存」。 */
export function RecoveryCodesPanel({
  codes,
  loginId,
  onDone,
}: {
  codes: readonly string[];
  /** 注册成功时展示并提示保存用户名（创建后不可自助修改）。 */
  loginId?: string;
  onDone: () => void;
}) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="auth-form">
      <div className={surfaces.codesTitle}>把这 10 组恢复码保存在安全的地方</div>
      {loginId && (
        <p className="auth-hint" data-testid="recovery-codes-login-id">
          你的用户名是 <strong>@{loginId}</strong>；换设备登录时输入它 + 密码。用户名之后可在账号页查看。
        </p>
      )}
      <p className="auth-hint">恢复码只显示这一次；每组只能使用一次。</p>
      <div className={surfaces.codesGrid}>
        {codes.map((code, index) => (
          <span key={`${code}-${index}`} className={surfaces.code}>
            {code}
          </span>
        ))}
      </div>
      <Button
        variant="ghost"
        block
        onClick={() => {
          void navigator.clipboard?.writeText(codes.join("\n")).catch(() => undefined);
          setCopied(true);
        }}
      >
        {copied ? "已复制" : "复制全部"}
      </Button>
      <Button variant="primary" block onClick={onDone}>
        我已保存，继续
      </Button>
    </div>
  );
}

/** 邀请链接输入入口（欢迎页「加入家人的空间」）。 */
export function InviteTokenEntry({
  busy,
  onOpen,
  onBack,
}: {
  busy: boolean;
  onOpen: (token: string) => void;
  onBack: () => void;
}) {
  const [link, setLink] = useState("");
  const [error, setError] = useState<string | null>(null);
  return (
    <form
      className="auth-form"
      onSubmit={(event) => {
        event.preventDefault();
        const token = extractInviteToken(link);
        if (!token) {
          setError("请粘贴完整的邀请链接，或输入邀请码");
          return;
        }
        setError(null);
        onOpen(token);
      }}
    >
      <FormField
        label="邀请链接"
        htmlFor="auth-invite-link"
        error={error}
        hint="收到家人分享的链接后，在这里粘贴即可"
      >
        <input
          id="auth-invite-link"
          className="form-input"
          value={link}
          disabled={busy}
          placeholder="https://…/join/xxxx"
          onChange={(event) => setLink(event.target.value)}
        />
      </FormField>
      <SubmitButton label="继续加入" busy={busy} icon="users" />
      <button type="button" className={surfaces.link} onClick={onBack} disabled={busy}>
        返回
      </button>
    </form>
  );
}

/** 从粘贴的链接或邀请码中提取 token；无法识别返回 null。 */
export function extractInviteToken(input: string): string | null {
  const value = input.trim();
  if (value.length === 0) return null;
  try {
    const url = new URL(value);
    const match = url.pathname.match(/\/join\/([^/?#]+)/u);
    if (match?.[1]) return decodeURIComponent(match[1]);
    return null;
  } catch {
    // 不是完整 URL：按邀请码处理（≥16 字符，与契约 token 长度一致）。
    return /^[A-Za-z0-9_-]{16,}$/u.test(value) ? value : null;
  }
}
