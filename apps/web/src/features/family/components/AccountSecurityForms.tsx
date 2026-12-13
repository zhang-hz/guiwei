/**
 * 账号安全表单：修改密码与恢复码轮换的 Sheet 内容。
 *
 * 拆出原因：家庭页安全区块同时包含列表与表单，单文件会超过可维护规模；
 * 表单只负责受控输入/字段错误，网络命令在 `features/auth/security-mutations`、校验在
 * `features/family/security-model`。控件外观统一由 FormField / fields.css 提供。
 */
import { useState } from "react";

import { Icon } from "../../../lib/icons";
import { Segmented } from "../../../components/Overlays";
import { ActionBar, FormField, Sheet } from "../../../components/layout";
import {
  useChangePasswordMutation,
  useRotateRecoveryCodesMutation,
} from "../../auth/security-mutations";
import { fieldErrorOf, type ValidationResult } from "../../auth/model";
import {
  passwordChangeError,
  recoveryRotateError,
  toChangePasswordRequest,
  toRotateRecoveryCodesRequest,
  validateChangePasswordDraft,
  validateRotateRecoveryCodesDraft,
  type ChangePasswordDraft,
  type IdentityMethod,
  type RotateRecoveryCodesDraft,
} from "../security-model";
import type { SectionFeedback } from "./feedback";

/** 区块副标题（安全子组）。 */
export function SecuritySectionHead({ title, hint }: { title: string; hint?: string }) {
  return (
    <div className="family-subhead">
      <h3 className="t-headline">{title}</h3>
      {hint && <span className="t-caption t-tertiary">{hint}</span>}
    </div>
  );
}

/** 通用安全操作行：图标 + 标题/说明 + 右侧动作。 */
export function SecurityActionRow({
  icon,
  title,
  caption,
  actionLabel,
  testId,
  onClick,
}: {
  icon: Parameters<typeof Icon>[0]["name"];
  title: string;
  caption: string;
  actionLabel: string;
  testId: string;
  onClick: () => void;
}) {
  return (
    <div className="list-row">
      <span className="list-row__icon">
        <Icon name={icon} size={17} strokeWidth={1.9} />
      </span>
      <span className="list-row__body">
        <span className="list-row__title">{title}</span>
        <span className="list-row__caption u-wrap">{caption}</span>
      </span>
      <button
        type="button"
        className="btn btn--sm btn--tint"
        data-testid={testId}
        onClick={onClick}
      >
        {actionLabel}
      </button>
    </div>
  );
}

/** 内联错误条。 */
export function SecurityError({ text, testId }: { text: string | null; testId: string }) {
  if (!text) return null;
  return (
    <div className="inline-feedback inline-feedback--error" role="alert" data-testid={testId}>
      <Icon name="shield" size={14} strokeWidth={2} />
      <span>{text}</span>
    </div>
  );
}

/** 二选一验证方式（当前密码 / 恢复码）。 */
function MethodToggle({
  value,
  onChange,
  prefix,
}: {
  value: IdentityMethod;
  onChange: (value: IdentityMethod) => void;
  prefix: string;
}) {
  return (
    <Segmented
      options={[
        { value: "current", label: "当前密码" },
        { value: "recovery", label: "恢复码" },
      ]}
      value={value}
      testIdPrefix={prefix}
      onChange={onChange}
    />
  );
}

/** 修改密码表单（Sheet 内）。 */
export function PasswordSheet({
  open,
  onClose,
  onFeedback,
}: {
  open: boolean;
  onClose: () => void;
  onFeedback: SectionFeedback;
}) {
  const changePassword = useChangePasswordMutation();
  const [draft, setDraft] = useState<ChangePasswordDraft>({
    method: "current",
    currentPassword: "",
    recoveryCode: "",
    newPassword: "",
    confirmPassword: "",
  });
  const [validation, setValidation] = useState<ValidationResult>({ ok: true });
  const [serverError, setServerError] = useState<string | null>(null);

  const reset = () => {
    setDraft({
      method: "current",
      currentPassword: "",
      recoveryCode: "",
      newPassword: "",
      confirmPassword: "",
    });
    setValidation({ ok: true });
    setServerError(null);
  };

  const close = () => {
    reset();
    onClose();
  };

  const submit = () => {
    const result = validateChangePasswordDraft(draft);
    setValidation(result);
    setServerError(null);
    if (!result.ok) return;
    changePassword.mutate(toChangePasswordRequest(draft), {
      onSuccess: () => {
        onFeedback({ tone: "notice", text: "密码已更新，其他设备已登出" });
        close();
      },
      onError: (error) => setServerError(passwordChangeError(error)),
    });
  };

  const currentError = fieldErrorOf(validation, "currentPassword");
  const recoveryError = fieldErrorOf(validation, "recoveryCode");
  const newError = fieldErrorOf(validation, "newPassword");
  const confirmError = fieldErrorOf(validation, "confirmPassword");

  return (
    <Sheet
      open={open}
      onClose={close}
      title="修改密码"
      subtitle="验证当前身份后设置新密码"
      detent="large"
      footer={
        <ActionBar
          primary={{
            label: "保存新密码",
            busy: changePassword.isPending,
            busyLabel: "正在保存…",
            onClick: submit,
            testId: "family-password-submit",
          }}
          secondary={{ label: "取消", onClick: close }}
          variant="pinned"
        />
      }
    >
      <form
        className="form-stack"
        data-testid="family-password-sheet"
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        <FormField label="验证方式" width="full">
          <MethodToggle
            value={draft.method}
            prefix="family-password-method"
            onChange={(method) => {
              setDraft({ ...draft, method });
              setValidation({ ok: true });
              setServerError(null);
            }}
          />
        </FormField>
        {draft.method === "current" ? (
          <FormField
            label="当前密码"
            htmlFor="family-password-current-input"
            width="full"
            error={currentError}
          >
            <input
              id="family-password-current-input"
              className="form-input"
              type="password"
              autoComplete="current-password"
              value={draft.currentPassword}
              disabled={changePassword.isPending}
              aria-invalid={Boolean(currentError)}
              data-testid="family-password-current"
              onChange={(event) => setDraft({ ...draft, currentPassword: event.target.value })}
            />
          </FormField>
        ) : (
          <FormField
            label="恢复码"
            htmlFor="family-password-recovery-input"
            width="full"
            error={recoveryError}
          >
            <input
              id="family-password-recovery-input"
              className="form-input"
              autoComplete="one-time-code"
              value={draft.recoveryCode}
              disabled={changePassword.isPending}
              aria-invalid={Boolean(recoveryError)}
              data-testid="family-password-recovery"
              onChange={(event) => setDraft({ ...draft, recoveryCode: event.target.value })}
            />
          </FormField>
        )}
        <FormField
          label="新密码"
          htmlFor="family-password-new-input"
          width="full"
          error={newError}
          hint="至少 12 位，不要求复杂度"
        >
          <input
            id="family-password-new-input"
            className="form-input"
            type="password"
            autoComplete="new-password"
            value={draft.newPassword}
            disabled={changePassword.isPending}
            aria-invalid={Boolean(newError)}
            data-testid="family-password-new"
            onChange={(event) => setDraft({ ...draft, newPassword: event.target.value })}
          />
        </FormField>
        <FormField
          label="确认新密码"
          htmlFor="family-password-confirm-input-field"
          width="full"
          error={confirmError}
        >
          <input
            id="family-password-confirm-input-field"
            className="form-input"
            type="password"
            autoComplete="new-password"
            value={draft.confirmPassword}
            disabled={changePassword.isPending}
            aria-invalid={Boolean(confirmError)}
            data-testid="family-password-confirm-input"
            onChange={(event) => setDraft({ ...draft, confirmPassword: event.target.value })}
          />
        </FormField>
        <SecurityError text={serverError} testId="family-password-error" />
        <p className="inline-hint">修改成功后，除这台设备外的其他登录会全部退出。</p>
      </form>
    </Sheet>
  );
}

/** 恢复码轮换表单与一次性展示。 */
export function RecoveryCodesSheet({
  open,
  hasPassword = true,
  onClose,
  onFeedback,
}: {
  open: boolean;
  /** 账号是否已设置密码；无密码时只能用可用恢复码验证身份（避免给出不可完成的验证方式）。 */
  hasPassword?: boolean;
  onClose: () => void;
  onFeedback: SectionFeedback;
}) {
  const rotate = useRotateRecoveryCodesMutation();
  const [draft, setDraft] = useState<RotateRecoveryCodesDraft>({
    method: hasPassword ? "current" : "recovery",
    password: "",
    recoveryCode: "",
  });
  const [validation, setValidation] = useState<ValidationResult>({ ok: true });
  const [serverError, setServerError] = useState<string | null>(null);
  const [codes, setCodes] = useState<string[] | null>(null);
  const [copied, setCopied] = useState(false);

  const reset = () => {
    setDraft({ method: "current", password: "", recoveryCode: "" });
    setValidation({ ok: true });
    setServerError(null);
    setCopied(false);
  };

  const close = () => {
    // 已轮换出明文时先保留，避免误关 Sheet 后永远看不到这 10 组码。
    if (!codes) reset();
    onClose();
  };

  /** 无密码账号只允许恢复码验证；界面不呈现无法完成的选项。 */
  const method: IdentityMethod = hasPassword ? draft.method : "recovery";

  const submit = () => {
    const result = validateRotateRecoveryCodesDraft({ ...draft, method });
    setValidation(result);
    setServerError(null);
    if (!result.ok) return;
    rotate.mutate(toRotateRecoveryCodesRequest({ ...draft, method }), {
      onSuccess: (nextCodes) => setCodes(nextCodes),
      onError: (error) => setServerError(recoveryRotateError(error)),
    });
  };

  const finish = () => {
    onFeedback({ tone: "notice", text: "新的恢复码已生成，旧恢复码已全部失效" });
    setCodes(null);
    reset();
    onClose();
  };

  const passwordError = fieldErrorOf(validation, "password");
  const codeError = fieldErrorOf(validation, "recoveryCode");

  return (
    <Sheet
      open={open}
      onClose={close}
      title={codes ? "新的恢复码" : "生成新恢复码"}
      subtitle={codes ? "只显示这一次，请立即保存" : "现有恢复码会在成功后全部失效"}
      detent="large"
      footer={
        <ActionBar
          primary={
            codes
              ? { label: "我已保存", onClick: finish, testId: "family-recovery-saved" }
              : {
                  label: "生成新的 10 组恢复码",
                  busy: rotate.isPending,
                  busyLabel: "正在生成…",
                  onClick: submit,
                  testId: "family-recovery-submit",
                }
          }
          secondary={
            codes
              ? {
                  label: copied ? "已复制" : "复制全部",
                  onClick: () => {
                    void navigator.clipboard?.writeText(codes.join("\n")).catch(() => undefined);
                    setCopied(true);
                  },
                  testId: "family-recovery-copy",
                }
              : { label: "取消", onClick: close }
          }
          variant="pinned"
        />
      }
    >
      <div data-testid="family-recovery-sheet">
        {codes ? (
          <div className="security-codes" data-testid="family-recovery-codes">
            <div className="security-codes__title">把这 10 组恢复码保存在安全的地方</div>
            <p className="inline-hint">旧恢复码已全部失效；每组新码只能使用一次。</p>
            <div className="security-codes__grid">
              {codes.map((code, index) => (
                <code key={`${code}-${index}`} className="security-code">
                  {code}
                </code>
              ))}
            </div>
          </div>
        ) : (
          <form
            className="form-stack"
            onSubmit={(event) => {
              event.preventDefault();
              submit();
            }}
          >
            {hasPassword ? (
              <FormField label="验证方式" width="full">
                <MethodToggle
                  value={draft.method}
                  prefix="family-recovery-method"
                  onChange={(next) => {
                    setDraft({ ...draft, method: next });
                    setValidation({ ok: true });
                    setServerError(null);
                  }}
                />
              </FormField>
            ) : (
              <p className="inline-hint">当前账号没有密码，请用一组可用的恢复码验证身份。</p>
            )}
            {method === "current" ? (
              <FormField
                label="当前密码"
                htmlFor="family-recovery-password-input"
                width="full"
                error={passwordError}
              >
                <input
                  id="family-recovery-password-input"
                  className="form-input"
                  type="password"
                  autoComplete="current-password"
                  value={draft.password}
                  disabled={rotate.isPending}
                  aria-invalid={Boolean(passwordError)}
                  data-testid="family-recovery-password"
                  onChange={(event) => setDraft({ ...draft, password: event.target.value })}
                />
              </FormField>
            ) : (
              <FormField
                label="当前恢复码"
                htmlFor="family-recovery-code-input"
                width="full"
                error={codeError}
              >
                <input
                  id="family-recovery-code-input"
                  className="form-input"
                  autoComplete="one-time-code"
                  value={draft.recoveryCode}
                  disabled={rotate.isPending}
                  aria-invalid={Boolean(codeError)}
                  data-testid="family-recovery-code"
                  onChange={(event) => setDraft({ ...draft, recoveryCode: event.target.value })}
                />
              </FormField>
            )}
            <SecurityError text={serverError} testId="family-recovery-error" />
            <p className="inline-hint">
              生成新恢复码会作废旧恢复码；不会自动登出其它设备，需要时可使用「登出全部设备」。
            </p>
          </form>
        )}
      </div>
    </Sheet>
  );
}
