/**
 * 邀请落地页 `/join/:token`。
 *
 * 流程（05-system-flows §3.6）：
 * 预校验（家庭名/角色/有效期）→ 失效原因页（过期/用尽/撤销/无效/限流）→
 * 有效时填写显示名（+可选密码）→ 注册 Passkey → 接受邀请 →（首次）展示恢复码 → 进入首页。
 * 已有会话成员：确认后直接接受邀请（幂等），不重复注册凭证。
 * 新用户路径在邀请预览有效时预取注册挑战，提交时在点击手势内直接调用认证器；
 * 环境不支持 Passkey 时不渲染注册表单，改为可操作的换浏览器/返回登录说明。
 */
import { useEffect, useRef, useState } from "react";

import { Button } from "../components/ui";
import { Icon } from "../lib/icons";
import { usePlatformNavigate } from "../platform/usePlatformNavigate";
import surfaces from "../components/surfaces/auth/AuthSurfaces.module.css";
import { useSession } from "../app/providers/SessionProvider";
import { PageState } from "../app/states/PageState";
import { isAppError } from "../data/http/app-error";
import type { InvitePreviewResponse } from "@guiwei/shared";

import { AuthLayout } from "../features/auth/components/AuthLayout";
import {
  InviteForm,
  RecoveryCodesPanel,
} from "../features/auth/components/AuthForms";
import {
  describeAuthError,
  type InviteDraft,
} from "../features/auth/model";
import {
  CHALLENGE_REUSE_WINDOW_MS,
  isAuthChallengeReusable,
  type AuthChallenge,
} from "../features/auth/challenge";
import {
  isPasskeyVerificationError,
  useInviteAcceptMutation,
  useInvitePreviewQuery,
  useInviteRegistrationChallenge,
} from "../features/auth/mutations";
import { passkeyEnvironment, startPasskeyRegistration } from "../features/auth/webauthn";
import { useParams } from "react-router-dom";

/** 失效原因文案（§3.6 预校验结果表）。 */
function invalidCopy(preview: InvitePreviewResponse): string {
  switch (preview.reason) {
    case "expired":
      return "这个邀请已过期，请联系家庭管理员重新生成邀请";
    case "exhausted":
      return "这个邀请的使用次数已用完";
    case "revoked":
      return "邀请已被家庭管理员撤销";
    default:
      return "邀请链接无效";
  }
}

export function JoinScreen() {
  const { token } = useParams<{ token: string }>();
  const navigate = usePlatformNavigate();
  const { status, session, applySession } = useSession();
  const preview = useInvitePreviewQuery(token);
  const accept = useInviteAcceptMutation();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [recoveryCodes, setRecoveryCodes] = useState<string[] | null>(null);
  /** 页面级环境预检：不支持时不渲染需要 Passkey 的新用户注册表单。 */
  const [passkeyEnv] = useState(() => passkeyEnvironment());
  /** 挑战被消费/失败后，只有用户显式重新发起才再次 begin。 */
  const [retryVisible, setRetryVisible] = useState(false);
  const busyRef = useRef(false);

  const existingSession = status === "ready" && Boolean(session);
  const alreadyInFamily = Boolean(session?.family);
  /*
   * 邀请预览有效且需要新用户注册时预取注册挑战；提交时在点击手势内直接
   * 调用认证器，避免 Safari 因先 await begin 而丢失用户手势。
   */
  const inviteChallengeEnabled =
    Boolean(preview.data?.valid) && !existingSession && !alreadyInFamily && passkeyEnv.ok;
  const inviteChallenge = useInviteRegistrationChallenge(token, inviteChallengeEnabled);

  // 表单填写可能超过挑战复用窗口：提前换一张新挑战，提交时仍能直接调起认证器。
  const inviteChallengeState = inviteChallenge.state;
  const retryInviteChallenge = inviteChallenge.retry;
  useEffect(() => {
    if (!inviteChallengeEnabled || inviteChallengeState !== "ready") return;
    const timer = window.setTimeout(
      retryInviteChallenge,
      Math.max(30_000, CHALLENGE_REUSE_WINDOW_MS - 30_000),
    );
    return () => window.clearTimeout(timer);
  }, [inviteChallengeEnabled, inviteChallengeState, retryInviteChallenge]);

  /** 预校验失败/无效时的整页说明；有效返回 null。 */
  const invalidView = (() => {
    if (preview.isError) {
      const failure = preview.error;
      // 410 INVITE_INVALID：展示服务端可读原因（过期/用尽/撤销/无效），不泄露家庭信息。
      const reason =
        isAppError(failure) && failure.status === 410
          ? failure.title
          : isAppError(failure) && failure.status === 429
            ? "尝试过于频繁，请稍后再试"
            : "请稍后重试，或联系家庭管理员确认";
      return (
        <AuthLayout
          compact
          title="邀请链接不可用"
          subtitle={reason}
          testId="join-screen"
        >
          <Button
            variant="primary"
            block
            testId="join-invalid"
            onClick={() => navigate("/onboarding", { replace: true })}
          >
            返回登录
          </Button>
          <p className="auth-hint" data-testid="join-invalid-hint">
            邀请可能已过期、已被撤销或用完；如果仍然有效，让家人重新发一条邀请链接。
            已有账号时，登录后重新打开这条链接即可加入。
          </p>
        </AuthLayout>
      );
    }
    const previewData = preview.data;
    if (!previewData || !previewData.valid) {
      const reason = previewData ? invalidCopy(previewData) : "邀请链接无效";
      return (
        <AuthLayout
          compact
          title="邀请链接不可用"
          subtitle={reason}
          testId="join-screen"
        >
          <Button
            variant="primary"
            block
            testId="join-invalid"
            onClick={() => navigate("/onboarding", { replace: true })}
          >
            返回登录
          </Button>
          <p className="auth-hint" data-testid="join-invalid-hint">
            邀请可能已过期、已被撤销或用完；如果仍然有效，让家人重新发一条邀请链接。
            已有账号时，登录后重新打开这条链接即可加入。
          </p>
        </AuthLayout>
      );
    }
    return null;
  })();

  if (recoveryCodes) {
    return (
      <AuthLayout compact title="恢复码" subtitle="这是唯一一次展示，请妥善保存。" testId="join-screen">
        <RecoveryCodesPanel
          codes={recoveryCodes}
          loginId={session?.user.loginId}
          onDone={() => navigate("/", { replace: true })}
        />
      </AuthLayout>
    );
  }

  if (preview.isPending || status === "checking") {
    return (
      <AuthLayout compact title="正在确认邀请" subtitle="正在读取家庭信息…" testId="join-screen">
        <PageState state="loading" silent />
      </AuthLayout>
    );
  }

  if (invalidView) return invalidView;

  const invitePreview = preview.data;
  if (!invitePreview) {
    return (
      <AuthLayout compact title="邀请链接不可用" subtitle="请联系家庭管理员确认。" testId="join-screen">
        <Button variant="primary" block testId="join-invalid" onClick={() => navigate("/onboarding", { replace: true })}>
          返回登录
        </Button>
        <p className="auth-hint" data-testid="join-invalid-hint">
          邀请可能已过期或已被撤销；让家人在家庭页重新生成邀请链接后再打开。
        </p>
      </AuthLayout>
    );
  }

  // 已在家庭内：幂等直接回到首页（设计：显示「你已经在这个家庭里了」）。
  if (alreadyInFamily) {
    return (
      <AuthLayout
        compact
        title="你已经在这个家庭里了"
        subtitle={`当前家庭：${session?.family?.name ?? "家庭"}`}
        testId="join-screen"
      >
        <Button variant="primary" block testId="join-existing" onClick={() => navigate("/")}>
          回到首页
        </Button>
      </AuthLayout>
    );
  }

  if (!existingSession && !passkeyEnv.ok) {
    return (
      <AuthLayout
        compact
        title="当前设备无法注册 Face ID"
        subtitle={passkeyEnv.reason ?? "当前环境不支持 Passkey"}
        testId="join-screen"
      >
        <p className="auth-hint">
          请用支持 Passkey 的浏览器、通过正式网址重新打开邀请链接；如果已有账号，先登录，
          再重新打开这条邀请链接即可接受。
        </p>
        <Button
          variant="ghost"
          block
          testId="join-passkey-unavailable"
          onClick={() => navigate("/onboarding")}
        >
          返回登录
        </Button>
      </AuthLayout>
    );
  }

  const submit = (draft: InviteDraft) => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setError(null);
    let prefetched: { challenge: AuthChallenge; credential: Promise<Record<string, unknown>> } | null =
      null;
    if (!existingSession) {
      const challenge = inviteChallenge.takeChallenge();
      if (!challenge || !isAuthChallengeReusable(challenge)) {
        busyRef.current = false;
        setBusy(false);
        setRetryVisible(true);
        setError("验证已失效，请点击「重新发起验证」后再试");
        return;
      }
      // 点击处理器内同步启动认证器：注册凭据在这里创建，mutation 只等待结果。
      const credential = startPasskeyRegistration(challenge.options);
      void credential.catch(() => undefined);
      prefetched = { challenge, credential };
    }
    void (async () => {
      try {
        const outcome = await accept.mutateAsync({
          token: token ?? "",
          draft,
          existingSession,
          prefetched,
        });
        applySession(outcome.session);
        if (outcome.recoveryCodes && outcome.recoveryCodes.length > 0) {
          setRecoveryCodes(outcome.recoveryCodes);
          return;
        }
        navigate("/", { replace: true });
      } catch (failure) {
        if (!existingSession) setRetryVisible(true);
        setError(
          isPasskeyVerificationError(failure)
            ? failure.failure.message
            : describeAuthError(failure),
        );
      } finally {
        busyRef.current = false;
        setBusy(false);
      }
    })();
  };

  return (
    <AuthLayout
      compact
      title="加入家庭"
      subtitle="确认家庭信息后注册 Face ID 即可加入。"
      testId="join-screen"
    >
      <InviteForm
        preview={invitePreview}
        busy={busy}
        error={error}
        existingSession={existingSession}
        onSubmit={submit}
        onBack={() => navigate("/")}
      />
      {!existingSession && (retryVisible || inviteChallenge.state === "failed") && (
        <button
          type="button"
          className={surfaces.linkSubtle}
          data-testid="join-retry-challenge"
          disabled={busy || inviteChallenge.state === "fetching"}
          onClick={() => {
            setRetryVisible(false);
            setError(null);
            inviteChallenge.retry();
          }}
        >
          重新发起验证
        </button>
      )}
      <div className="auth-meta">
        <Icon name="shield" size={13} strokeWidth={1.9} />
        邀请由 {invitePreview.inviterName} 创建 · {invitePreview.familyName}
      </div>
    </AuthLayout>
  );
}
