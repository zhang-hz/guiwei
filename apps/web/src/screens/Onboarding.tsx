/**
 * 欢迎与登录页 `/onboarding`。
 *
 * 流程状态机（页内态，与会话三态分层）：
 * welcome → passkey / password / recovery / bootstrap / invite-token →（成功）recovery-codes → 回跳 next。
 *
 * 首次部署感知（bootstrap）：
 * - welcome 挂载时调用一次 `register/begin` 探测部署状态，同时缓存挑战；
 * - `bootstrap=true`：只展示「创建首个家庭（注册 Face ID）」，不把用户引向尚无凭据的 Face ID 登录；
 * - `bootstrap=false`：展示常规 Passkey/密码/恢复码/邀请登录，隐藏创建入口；
 * - 探测失败：保留手动「第一次使用？创建首个家庭」入口，提交时重新 begin 兜底。
 *
 * 约束（05-system-flows §3.2–§3.5、frontend §8.2）：
 * - Passkey 优先、密码兜底、恢复码重建；失败文案内联，不弹全局 toast；
 * - `?next=` 只接受站内路径（`sanitizeNextPath`），登录成功回到目标页；
 * - 已登录且有家庭时直接跳转首页/next；
 * - 已登录但无家庭（注册 finish 后建房失败/受邀前）进入「创建或加入家庭」分支：
 *   只重试建房（复用幂等键）或改用邀请，不重新注册、不走密码分支；
 * - 注册/登录都在页面就绪时预取挑战，点击处理器内直接启动认证器；挑战过期或失败只提示
 *   「重新发起验证」，不在失败路径自动 begin；
 * - 进入认证主路径前预检 HTTPS/安全上下文/PublicKeyCredential，不满足时给出可操作文案；
 * - 不在此页读写业务数据；会话注入统一走 `useSession().applySession`。
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { Navigate, useLocation } from "react-router-dom";

import { isAppError } from "../data/http/app-error";
import { createIdempotencyKey } from "../data/http/request-id";
import { Icon } from "../lib/icons";
import { usePlatformNavigate } from "../platform/usePlatformNavigate";
import { useSession } from "../app/providers/SessionProvider";
import {
  describeAuthError,
  type AuthStep,
  type BootstrapDraft,
  type PasswordLoginDraft,
  type RecoveryDraft,
} from "../features/auth/model";
import {
  describeRegistrationFailure,
  type AuthFailure,
} from "../features/auth/bootstrap";
import {
  CHALLENGE_REUSE_WINDOW_MS,
  isAuthChallengeReusable,
} from "../features/auth/challenge";
import {
  isPasskeyVerificationError,
  useBootstrapRegistrationMutation,
  useCreateFirstFamilyMutation,
  usePasskeyLoginChallenge,
  usePasskeyLoginMutation,
  usePasswordLoginMutation,
  useRecoveryMutation,
} from "../features/auth/mutations";
import {
  isBootstrapFamilyStepError,
  type PrefetchedBootstrapRegistration,
} from "../features/auth/registration";
import {
  passkeyEnvironment,
  startPasskeyAuthentication,
  startPasskeyRegistration,
} from "../features/auth/webauthn";
import { PairLoginPanel } from "../features/auth/pair";
import { PairQrScanner } from "../features/auth/components/PairQrScanner";
import { useBootstrapProbe } from "../features/auth/useBootstrapProbe";
import { sanitizeNextPath } from "../features/session/model";
import { FormField } from "../components/layout";
import { Button } from "../components/ui";
import { LinkButton } from "../components/ui/LinkButton";
import surfaces from "../components/surfaces/auth/AuthSurfaces.module.css";
import { AuthLayout } from "../features/auth/components/AuthLayout";
import {
  BootstrapForm,
  InviteTokenEntry,
  PasswordForm,
  RecoveryCodesPanel,
  RecoveryForm,
} from "../features/auth/components/AuthForms";

/** 读取并净化 `?next=`。 */
function readNextPath(): string {
  const params = new URLSearchParams(window.location.search);
  return sanitizeNextPath(params.get("next"));
}

/** 常规登录页脚注：只用真实可用的路径，不再引用不存在的《隐私说明》链接。 */
const LOGIN_LEGAL = "用户名 + 密码可在任何设备登录；本机 Passkey 更快。";
/** 首次部署页脚注：说明该入口只在实例尚无家庭时存在。 */
const BOOTSTRAP_LEGAL = "第一次使用只需一次；创建家庭后此入口自动关闭。";

export function OnboardingScreen() {
  const navigate = usePlatformNavigate();
  const location = useLocation();
  /** 扫码页跳转登录时携带的二维码凭证：登录成功后原样带回 `/pair`（不落 storage）。 */
  const handoffState = location.state;
  const { status, session, applySession } = useSession();
  const [step, setStep] = useState<AuthStep>("welcome");
  const [failure, setFailure] = useState<AuthFailure | null>(null);
  const [busy, setBusy] = useState(false);
  const [recoveryCodes, setRecoveryCodes] = useState<string[] | null>(null);
  /** 首次部署连续失败次数：达到 2 次后停止编排层自动重发，只保留手动重试。 */
  const [bootstrapFailures, setBootstrapFailures] = useState(0);
  /** 事件回调内的立即防重入（state 更新到下次渲染前仍可能收到第二次点击）。 */
  const busyRef = useRef(false);
  /** 本次提交是否在编排层自动重新 begin 过（用于文案区分「已重新发起仍失败」）。 */
  const autoRetriedRef = useRef(false);
  /**
   * 半注册恢复：finish 成功但建房失败时保留家庭名与幂等键。
   * 页面据此进入「已登录无家庭」分支，只重试建房/改用邀请，绝不重新注册。
   */
  const [pendingFamily, setPendingFamily] = useState<{
    familyName: string;
    idempotencyKey?: string;
  } | null>(null);
  /** 家庭名输入：失败重试时沿用用户填写的名称。 */
  const [familyNameDraft, setFamilyNameDraft] = useState("");
  const next = readNextPath();

  const passkeyLogin = usePasskeyLoginMutation();
  const passwordLogin = usePasswordLoginMutation();
  const recovery = useRecoveryMutation();
  const bootstrap = useBootstrapRegistrationMutation();
  const createFirstFamily = useCreateFirstFamilyMutation();
  /** 页面级环境预检：不支持时只展示可操作说明，不进入注册/登录流程。 */
  const [passkeyEnv] = useState(() => passkeyEnvironment());
  /** 预取失败或挑战被消费后，只有用户显式重新发起才再次 begin。 */
  const [loginRetryVisible, setLoginRetryVisible] = useState(false);
  /** 触摸设备（手机/平板）在「手机扫码登录」步骤直接出示应用内相机，而不是生成二维码。 */
  const showInAppScanner = useMemo(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return false;
    return window.matchMedia("(pointer: coarse)").matches;
  }, []);

  // 会话检查结束后探测部署状态；已登录且有家庭时页面会立即重定向，不再探测。
  const probeEnabled = status !== "checking" && !session?.family;
  const probe = useBootstrapProbe(probeEnabled);
  /*
   * 常规登录页就绪时预取一张 Passkey 挑战：点击时可以直接进入认证器，
   * 不需要先 await begin（Safari 会因此丢失用户手势）。
   */
  const loginChallengeEnabled =
    passkeyEnv.ok &&
    status !== "checking" &&
    session === null &&
    step === "welcome" &&
    (probe.state === "closed" || probe.state === "failed" || probe.state === "stale");
  const loginChallenge = usePasskeyLoginChallenge(loginChallengeEnabled);

  /*
   * 表单长时间停留：在 4 分钟复用上限前静默换一张新挑战。
   * 这样用户填写很久后点提交，仍能在点击手势内直接调起认证器，而不是先 await begin。
   */
  const retryProbe = probe.retry;
  const probeState = probe.state;
  useEffect(() => {
    if (step !== "bootstrap" || probeState !== "bootstrap") return;
    const timer = window.setTimeout(
      () => retryProbe(),
      Math.max(30_000, CHALLENGE_REUSE_WINDOW_MS - 30_000),
    );
    return () => window.clearTimeout(timer);
  }, [step, probeState, retryProbe]);

  const finish = (nextSession: NonNullable<typeof session>, codes?: string[]) => {
    applySession(nextSession);
    if (codes && codes.length > 0) {
      setRecoveryCodes(codes);
      setStep("recovery-codes");
      return;
    }
    // 已登录但无家庭：留在本页进入「创建或加入家庭」分支，不跳到会 403 的业务页。
    if (!nextSession.family) return;
    navigate(next, { replace: true, state: handoffState });
  };

  const handleError = (failureValue: unknown) => {
    if (isPasskeyVerificationError(failureValue)) {
      setFailure({ message: failureValue.failure.message });
      if (failureValue.failure.recovery === "password") setStep("password");
      return;
    }
    if (isAppError(failureValue)) {
      // 错误码与请求 ID 必须保留，便于用户复制诊断。
      setFailure({
        message: describeAuthError(failureValue),
        code: failureValue.code,
        requestId: failureValue.requestId,
      });
      return;
    }
    setFailure({ message: describeAuthError(failureValue) });
  };

  /** 互斥执行：state 更新到下次渲染前也可能收到第二次点击。 */
  const runGuarded = async (work: () => Promise<void>) => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setFailure(null);
    try {
      await work();
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  /** 用户显式重新发起登录挑战（失败/消费后不自动 begin）。 */
  const retryLoginChallenge = () => {
    setLoginRetryVisible(false);
    setFailure(null);
    loginChallenge.retry();
  };

  const runPasskeyLogin = () => {
    if (busy || busyRef.current) return;
    if (!passkeyEnv.ok) {
      setFailure({ message: passkeyEnv.reason ?? "当前环境不支持 Face ID" });
      return;
    }
    const challenge = loginChallenge.takeChallenge();
    if (!challenge || !isAuthChallengeReusable(challenge)) {
      setLoginRetryVisible(true);
      setFailure({ message: "验证已失效，请点击「重新发起验证」后再试" });
      return;
    }
    // 必须在点击手势内同步启动认证器：先 await begin 会让 Safari 丢失瞬态用户激活。
    const credential = startPasskeyAuthentication(challenge.options);
    void credential.catch(() => undefined);
    void runGuarded(async () => {
      try {
        finish(await passkeyLogin.mutateAsync({ challenge, credential }));
      } catch (failureValue) {
        setLoginRetryVisible(true);
        handleError(failureValue);
      }
    });
  };

  const runPasswordLogin = (draft: PasswordLoginDraft) =>
    runGuarded(async () => {
      try {
        finish(await passwordLogin.mutateAsync(draft));
      } catch (failureValue) {
        handleError(failureValue);
      }
    });

  const runRecovery = (draft: RecoveryDraft) =>
    runGuarded(async () => {
      try {
        finish(await recovery.mutateAsync(draft));
      } catch (failureValue) {
        handleError(failureValue);
      }
    });

  const runBootstrap = async (
    draft: BootstrapDraft,
    prefetched: PrefetchedBootstrapRegistration | null,
  ) => {
    if (busyRef.current) return;
    busyRef.current = true;
    autoRetriedRef.current = false;
    setBusy(true);
    setFailure(null);
    try {
      const outcome = await bootstrap.mutateAsync({
        draft,
        prefetched,
        allowAutoRetry: bootstrapFailures < 2,
        onRetryChallenge: () => {
          autoRetriedRef.current = true;
        },
        // finish 成功即注入会话：即使建房失败，用户也保持已登录并从半注册恢复态继续。
        onSessionEstablished: applySession,
      });
      setBootstrapFailures(0);
      finish(outcome.session, outcome.recoveryCodes);
    } catch (failureValue) {
      if (isBootstrapFamilyStepError(failureValue)) {
        // finish 已提交（用户/Passkey/恢复码/会话），仅家庭创建失败：
        // 禁止重新 begin/注册；保留同一幂等键，只重试建房或改走邀请。
        setBootstrapFailures(0);
        setPendingFamily({
          familyName: failureValue.familyName,
          idempotencyKey: failureValue.idempotencyKey,
        });
        setFamilyNameDraft(failureValue.familyName);
        if (failureValue.recoveryCodes && failureValue.recoveryCodes.length > 0) {
          setRecoveryCodes(failureValue.recoveryCodes);
        }
        setFailure({
          message: "账号已创建，但家庭还没建好。请重试创建家庭，或用邀请链接加入家庭。",
        });
        return;
      }
      if (isAppError(failureValue) && failureValue.code === "BOOTSTRAP_CLOSED") {
        setBootstrapFailures(0);
        probe.markClosed();
        setStep("welcome");
        setFailure(describeRegistrationFailure(failureValue));
      } else {
        const failures = bootstrapFailures + 1;
        setBootstrapFailures(failures);
        // 不在失败后自动 re-begin：只有用户点「重新发起验证」才取新挑战，
        // 避免失败必然重演时形成无界循环。
        setFailure(
          describeRegistrationFailure(failureValue, {
            autoRetried: autoRetriedRef.current,
            failures,
          }),
        );
      }
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  /** 已登录无家庭：只重试创建家庭（复用失败时的幂等键，不触碰注册挑战）。 */
  const runCreateFirstFamily = async () => {
    if (busyRef.current) return;
    const familyName = familyNameDraft.trim();
    if (familyName.length === 0) {
      setFailure({ message: "请填写家庭名" });
      return;
    }
    busyRef.current = true;
    setBusy(true);
    setFailure(null);
    // 家庭名未变时复用首次失败时的键（服务端可能已提交）；改名则换新键，避免同键异体 409。
    const idempotencyKey =
      pendingFamily !== null && pendingFamily.familyName === familyName
        ? pendingFamily.idempotencyKey
        : createIdempotencyKey();
    setPendingFamily({ familyName, idempotencyKey });
    try {
      const nextSession = await createFirstFamily.mutateAsync({
        familyName,
        idempotencyKey,
      });
      applySession(nextSession);
      setPendingFamily(null);
      navigate(next, { replace: true });
    } catch (failureValue) {
      handleError(failureValue);
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  /** 用户显式重新发起注册挑战（只在点击事件里触发，失败路径不自动调用）。 */
  const retryChallenge = () => {
    if (busy || probe.state === "probing" || probe.state === "closed") return;
    probe.retry();
  };

  // 区分「已重新发起」与「重新发起失败」：不能把仍在探测或挑战已消费说成已就绪。
  const retryNotice =
    probe.state === "probing"
      ? bootstrapFailures > 0
        ? "正在重新发起验证…"
        : "正在准备验证…"
      : probe.state === "bootstrap"
        ? bootstrapFailures > 0
          ? "已重新发起验证，请再次点击「创建家庭并注册 Face ID」"
          : null
        : probe.state === "failed"
          ? "验证准备失败，请重新发起验证或返回登录"
          : probe.state === "stale" && bootstrapFailures > 0
            ? "验证已失效，请点击「重新发起验证」后再提交"
            : null;

  /**
   * 首次部署提交。
   *
   * 预取挑战仍可用时，在同步路径里立即调用认证器：Safari 要求 WebAuthn 调用发生在
   * 用户手势内，先 await 网络会让创建面板直接失败（用户看不到任何验证步骤）。
   */
  const submitBootstrap = (draft: BootstrapDraft) => {
    if (busy || busyRef.current) return;
    const challenge = probe.takeChallenge();
    let prefetched: PrefetchedBootstrapRegistration | null = null;
    if (challenge && isAuthChallengeReusable(challenge)) {
      const credential = startPasskeyRegistration(challenge.options);
      // 认证器结果在 mutationFn 里才被 await：先挂一个空 catch，避免取消时触发
      // 全局 unhandledrejection（错误仍会通过原 promise 交给提交逻辑）。
      void credential.catch(() => undefined);
      prefetched = { challenge, credential };
    }
    void runBootstrap(draft, prefetched);
  };

  const enterBootstrap = () => {
    // 探测失败或挑战已消费时，在进入表单的间隙显式预取一张新挑战：
    // 表单填写耗时足够，提交时就能在点击手势内直接调起 Face ID，而不是先等一次网络请求。
    if (probe.state === "failed" || probe.state === "stale") probe.retry();
    setFailure(null);
    setStep("bootstrap");
  };

  // 已登录且有家庭：直接回到目标页（认证页不重复渲染）。
  if (status === "ready" && session?.family && step !== "recovery-codes") {
    return <Navigate to={next} replace />;
  }

  if (step === "recovery-codes" && recoveryCodes) {
    return (
      <AuthLayout compact title="恢复码" subtitle="这是唯一一次展示，请妥善保存。">
        <RecoveryCodesPanel
          codes={recoveryCodes}
          loginId={session?.user.loginId}
          onDone={() => {
            // 家庭未建好时留在本页进入「创建/加入家庭」分支，不能跳到会 403 的业务页。
            if (session?.family) {
              navigate(next, { replace: true, state: handoffState });
              return;
            }
            setStep("welcome");
          }}
        />
      </AuthLayout>
    );
  }

  if (step === "invite-token") {
    return (
      <AuthLayout compact title="加入家人的空间" subtitle="粘贴家人发给你的邀请链接。">
        <InviteTokenEntry
          busy={busy}
          onOpen={(token) => navigate(`/join/${encodeURIComponent(token)}`)}
          onBack={() => {
            setFailure(null);
            setStep("welcome");
          }}
        />
      </AuthLayout>
    );
  }

  // 已登录但无家庭（半注册恢复 / 受邀前）：只提供创建家庭与接受邀请，
  // 不再回到注册（凭据已存在会 409）或密码分支（bootstrap 账号没有密码）。
  if (status === "ready" && session && !session.family) {
    const deploymentClosed = probe.state === "closed";
    return (
      <AuthLayout
        compact
        title="创建或加入家庭"
        subtitle="账号已就绪，还差一个家庭。"
        error={failure}
        notice={busy ? "正在创建家庭…" : null}
        testId="onboarding-family-setup"
      >
        {recoveryCodes && recoveryCodes.length > 0 && (
          <>
            <p className="auth-hint" role="status">
              注册已完成并生成了恢复码；请先保存，再继续创建或加入家庭。
            </p>
            <Button
              variant="ghost"
              block
              testId="family-setup-codes"
              disabled={busy}
              onClick={() => {
                setFailure(null);
                setStep("recovery-codes");
              }}
            >
              查看恢复码
            </Button>
          </>
        )}
        {deploymentClosed ? (
          <p className="auth-hint" role="status">
            这个家庭空间已初始化。请让家庭管理员发送邀请，再用下方入口加入。
          </p>
        ) : (
          <form
            className="auth-form"
            onSubmit={(event) => {
              event.preventDefault();
              void runCreateFirstFamily();
            }}
          >
            <FormField
              label="家庭名"
              htmlFor="auth-family-setup-name"
              hint="例如：林家的小窝"
            >
              <input
                id="auth-family-setup-name"
                className="form-input"
                value={familyNameDraft}
                disabled={busy}
                placeholder="例如：林家的小窝"
                onChange={(event) => setFamilyNameDraft(event.target.value)}
              />
            </FormField>
            <Button
              type="submit"
              variant="primary"
              block
              testId="family-setup-create"
              disabled={busy}
            >
              <Icon name={busy ? "clock" : "home"} size={20} strokeWidth={2} />
              {busy ? "正在创建家庭…" : "创建家庭"}
            </Button>
          </form>
        )}
        <div className="auth-links auth-links--vertical">
          <button
            type="button"
            className={surfaces.join}
            data-testid="family-setup-invite"
            disabled={busy}
            onClick={() => {
              setFailure(null);
              setStep("invite-token");
            }}
          >
            使用邀请链接加入家庭
          </button>
        </div>
      </AuthLayout>
    );
  }

  if (step === "pair") {
    if (showInAppScanner) {
      return (
        <AuthLayout
          compact
          title="扫码登录"
          subtitle="用本机相机扫描电脑屏幕上的归位登录二维码。"
        >
          <PairQrScanner
            onDetected={(pair) => navigate("/pair", { state: { pair } })}
            onCancel={() => {
              setFailure(null);
              setStep("welcome");
            }}
          />
        </AuthLayout>
      );
    }
    return (
      <AuthLayout
        compact
        title="手机扫码登录"
        subtitle="用已登录的手机确认这台电脑；电脑不需要 Face ID 或 Windows Hello。"
      >
        <PairLoginPanel
          onSession={(nextSession) => finish(nextSession)}
          onBack={() => {
            setFailure(null);
            setStep("welcome");
          }}
        />
      </AuthLayout>
    );
  }

  if (step === "password") {
    return (
      <AuthLayout compact title="使用用户名和密码登录" subtitle="密码登录不依赖这台设备的 Passkey。">
        <PasswordForm
          busy={busy}
          error={failure}
          onSubmit={(draft) => void runPasswordLogin(draft)}
          onBack={() => {
            setFailure(null);
            setStep("welcome");
          }}
          onRecovery={() => {
            setFailure(null);
            setStep("recovery");
          }}
        />
      </AuthLayout>
    );
  }

  if (step === "recovery") {
    return (
      <AuthLayout
        compact
        title="使用恢复码"
        subtitle="恢复码每组只能使用一次；恢复后其他设备需要重新登录。"
      >
        <RecoveryForm
          busy={busy}
          error={failure}
          onSubmit={(draft) => void runRecovery(draft)}
          onBack={() => {
            setFailure(null);
            setStep("welcome");
          }}
        />
      </AuthLayout>
    );
  }

  if (step === "bootstrap") {
    return (
      <AuthLayout
        compact
        title="创建首个家庭"
        subtitle="还没有初始化：创建家庭后你就是所有者。"
        notice={busy ? "正在等待 Face ID 验证…" : retryNotice}
      >
        <BootstrapForm
          busy={busy}
          disabled={probe.state !== "bootstrap"}
          error={failure}
          failures={bootstrapFailures}
          onSubmit={submitBootstrap}
          onRetryChallenge={retryChallenge}
          retryAvailable={probe.state === "stale" || probe.state === "failed" || probe.state === "probing"}
          onBack={() => {
            setFailure(null);
            setBootstrapFailures(0);
            setStep("welcome");
          }}
        />
      </AuthLayout>
    );
  }

  // welcome：先确认部署状态，避免把首次部署用户引向没有凭据的 Face ID 登录。
  if (status === "checking" || probe.state === "probing") {
    return (
      <AuthLayout
        notice={status === "checking" ? "正在确认登录状态…" : "正在确认是否首次使用…"}
        legal={LOGIN_LEGAL}
      >
        <Button variant="primary" block testId="onboarding-preparing" disabled>
          <Icon name="clock" size={22} strokeWidth={1.9} />
          正在准备…
        </Button>
      </AuthLayout>
    );
  }

  // bootstrap=true：首次部署只保留创建入口，不展示尚不可用的登录方式。
  if (probe.state === "bootstrap") {
    return (
      <AuthLayout
        subtitle="这是第一次使用：创建首个家庭并注册 Face ID，之后家人通过邀请加入。"
        error={failure}
        notice={busy ? "正在等待 Face ID 验证…" : null}
        legal={BOOTSTRAP_LEGAL}
      >
        {passkeyEnv.ok ? (
          <>
            <Button
              variant="primary"
              block
              testId="onboarding-bootstrap"
              disabled={busy}
              onClick={enterBootstrap}
            >
              <Icon name="faceid" size={22} strokeWidth={1.9} />
              创建首个家庭（注册 Face ID）
            </Button>
            <p className="auth-hint">还没有家庭：先创建家庭，再用 Face ID 进入。</p>
          </>
        ) : (
          <p className="auth-hint" role="alert" data-testid="onboarding-bootstrap-unavailable">
            {passkeyEnv.reason}
            <br />
            这个家庭空间还没初始化：请让家庭管理员改用支持 Passkey 的浏览器、通过正式网址完成首次创建。
          </p>
        )}
      </AuthLayout>
    );
  }

  // closed（已有家庭）与 failed（探测失败）：紧凑登录页；用户名/密码首屏可见，其余入口为小链接。
  const passwordForm = (
    <PasswordForm
      busy={busy}
      showBack={false}
      formTestId="onboarding-password-entry"
      recoveryTestId="onboarding-recovery-entry"
      onSubmit={(draft) => void runPasswordLogin(draft)}
      onRecovery={() => {
        setFailure(null);
        setStep("recovery");
      }}
    />
  );
  return (
    <AuthLayout
      compact
      title="登录归位"
      subtitle="输入用户名和密码"
      error={failure}
      notice={busy ? "正在登录…" : null}
      legal={<LoginLegal />}
    >
      {passwordForm}

      {passkeyEnv.ok ? (
        <>
          <LinkButton
            tone="neutral"
            testId="onboarding-passkey"
            disabled={busy}
            onClick={runPasskeyLogin}
          >
            使用本设备的 Passkey 登录
          </LinkButton>
          {loginChallenge.state === "failed" && (
            <p className="auth-hint" role="status">
              验证准备失败，请点击「重新发起验证」。
            </p>
          )}
          {(loginRetryVisible || loginChallenge.state === "failed") && (
            <LinkButton
              tone="neutral"
              testId="onboarding-retry-challenge"
              disabled={busy || loginChallenge.state === "fetching"}
              onClick={retryLoginChallenge}
            >
              重新发起验证
            </LinkButton>
          )}
        </>
      ) : (
        <p className="auth-hint" role="alert" data-testid="onboarding-passkey-unavailable">
          {passkeyEnv.reason}
        </p>
      )}

      <div className="auth-links auth-links--vertical">
        <LinkButton
          tone="neutral"
          testId="onboarding-pair-entry"
          disabled={busy}
          onClick={() => {
            setFailure(null);
            setStep("pair");
          }}
        >
          手机扫码登录
        </LinkButton>
        <LinkButton
          tone="neutral"
          testId="onboarding-invite-entry"
          disabled={busy}
          onClick={() => setStep("invite-token")}
        >
          加入家人的空间
        </LinkButton>
        {(probe.state === "failed" || probe.state === "stale") && (
          <LinkButton tone="neutral" disabled={busy} onClick={enterBootstrap}>
            第一次使用？创建首个家庭
          </LinkButton>
        )}
      </div>
    </AuthLayout>
  );
}

/** 登录页隐私说明：展开后给事实说明，不伪造外部链接。 */
function LoginLegal() {
  return (
    <div data-testid="onboarding-legal">
      <details>
        <summary>隐私与数据说明</summary>
        <p>{LOGIN_LEGAL}</p>
        <p>
          账号、家庭、物品与照片保存在你部署的归位实例中；登录使用本机 Passkey 或用户名密码。
          管理员的安全审计记录只用于排查登录与操作问题，不用于广告或对外共享。
        </p>
      </details>
    </div>
  );
}
