/**
 * 手机扫码登录 UI：PC 二维码面板与手机 `/pair` 批准页。
 *
 * 职责：
 * - {@link PairLoginPanel}：PC 发起配对、显示服务端生成的二维码/用户码、按建议间隔轮询；
 *   批准后把会话交给页面（Cookie 已由服务端设置）。PC 不调用任何 WebAuthn。
 * - {@link PairScreen}：手机读取 URL fragment（或登录跳转携带的路由 state）、校验二维码，
 *   或在相机被拒/不可用时输入电脑上的用户码领取同一笔待批准请求；展示 PC 上下文与
 *   用户码，在用户手势内完成 Passkey UV step-up 后批准/拒绝。
 *
 * 边界：不生成二维码图片；secret 只在 fragment 或内存/路由 state 中，不写 localStorage，
 * 页面挂载后立即用 `history.replaceState` 清除地址栏 fragment。用户码不是凭据，
 * 不落任何本地存储；领取仍需已登录会话与 Passkey 批准。
 *
 * 依赖方向：`features/auth` → DataSource/webauthn；禁止页面直接 fetch 或读取后端字段。
 *
 * 关键不变量：
 * - 每条被承诺的路径都必须存在：PC 文案里的「输入用户码」在本页有可聚焦入口；
 * - 批准是主操作、拒绝是次操作（否定动作不得成为视觉主按钮）；
 * - 相机不可用、用户码错误、票据过期、限流与离线分别给出可操作原因。
 */
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { useLocation } from "react-router-dom";
import type {
  PairClaimResponse,
  PairInspectResponse,
  PairPcContext,
  PairStartResponse,
  SessionResponse,
} from "@guiwei/shared";

import { useSession } from "../../app/providers/SessionProvider";
import { useDataSource } from "../../data/datasource/context";
import { isAppError } from "../../data/http/app-error";
import { useOnlineStatus } from "../../data/query/use-online-status";
import { FormField } from "../../components/layout/FormField";
import { Button } from "../../components/ui";
import { LinkButton } from "../../components/ui/LinkButton";
import { Icon } from "../../lib/icons";
import { formatDateTime } from "../../lib/datetime";
import { usePlatformNavigate } from "../../platform/usePlatformNavigate";
import surfaces from "../../components/surfaces/auth/AuthSurfaces.module.css";
import { AuthLayout } from "./components/AuthLayout";
import { PairQrScanner } from "./components/PairQrScanner";
import { parsePairFragment, readPairHandoff, type PairSecret } from "./pair-credentials";
import {
  describeUserCodeInputError,
  isCompleteUserCode,
  normalizeUserCodeInput,
} from "./pair-user-code";
import { isPasskeyVerificationError, startPasskeyAuthentication } from "./webauthn";

/** 用户码兜底路径的领取来源；决定错误文案与批准时是否携带二维码 secret。 */
type PairRequestSource = "scan" | "code";

/** 手机端待批准请求：扫码 inspect 与用户码 claim 的公共形状。 */
interface PairRequest {
  pairId: string;
  userCode: string;
  pcContext: PairPcContext;
  expiresAt: string;
  challengeId: string;
  options: PairInspectResponse["options"];
  challengeExpiresAt: string;
  source: PairRequestSource;
}

/** 把 inspect/claim 响应折叠成手机端统一请求（两者字段同构，来源只影响文案与提交字段）。 */
function toPairRequest(
  response: PairInspectResponse | PairClaimResponse,
  source: PairRequestSource,
): PairRequest {
  return {
    pairId: response.pairId,
    userCode: response.userCode,
    pcContext: response.pcContext,
    expiresAt: response.expiresAt,
    challengeId: response.challengeId,
    options: response.options,
    challengeExpiresAt: response.challengeExpiresAt,
    source,
  };
}

/** 把错误映射为可操作文案（不解析服务端 detail）。 */
function describePairError(error: unknown, source: PairRequestSource): string {
  if (isPasskeyVerificationError(error)) return error.failure.message;
  if (isAppError(error)) {
    switch (error.code) {
      case "PAIR_INVALID":
        return source === "code"
          ? "没有找到这组用户码对应的登录请求。请核对电脑屏幕上的 8 位用户码，或让电脑重新生成。"
          : "二维码无效或已失效，请在电脑上重新生成后再扫。";
      case "PAIR_EXPIRED":
        return "这次登录请求已过期，请在电脑上重新生成二维码或用户码。";
      case "PAIR_DENIED":
        return "本次登录已被拒绝。如仍需登录，请在电脑上重新生成。";
      case "PAIR_CONSUMED":
        return "这个登录请求已经被使用过，请重新生成。";
      case "PAIR_STEPUP_REQUIRED":
        return "当前账号还没有可用的 Passkey。请先在手机上设置 Passkey，或改用恢复码登录电脑。";
      case "AUTH_CHALLENGE_INVALID":
        return "身份验证已失效，请刷新验证后再批准。";
      case "RATE_LIMITED":
        return "尝试过于频繁：用户码每分钟最多尝试 10 次，请稍等片刻再试。";
      case "UNAUTHENTICATED":
        return "需要先在这台手机上登录，再输入电脑上的用户码。";
      default:
        return "操作未完成，请重试。";
    }
  }
  return "操作未完成，请重试。";
}

/**
 * PC 扫码登录面板（放在 `/onboarding` 的扫码步骤中）。
 *
 * @param props onSession：轮询命中批准后的会话；onBack：返回其他登录方式。
 */
export function PairLoginPanel({
  onSession,
  onBack,
}: {
  onSession: (session: SessionResponse) => void;
  onBack: () => void;
}) {
  const dataSource = useDataSource();
  const [ticket, setTicket] = useState<PairStartResponse | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [starting, setStarting] = useState(true);
  const [remainingSeconds, setRemainingSeconds] = useState(0);
  const generationRef = useRef(0);
  const settledRef = useRef(false);

  const start = useCallback(async () => {
    const generation = generationRef.current + 1;
    generationRef.current = generation;
    settledRef.current = false;
    setStarting(true);
    setFailure(null);
    setTicket(null);
    try {
      const result = await dataSource.auth.startPairLogin({});
      if (generationRef.current !== generation) return;
      setTicket(result.data);
    } catch (error) {
      if (generationRef.current !== generation) return;
      setFailure(describePairError(error, "scan"));
    } finally {
      if (generationRef.current === generation) setStarting(false);
    }
  }, [dataSource]);

  useEffect(() => {
    void start();
    return () => {
      generationRef.current += 1;
    };
  }, [start]);

  // 倒计时只用于文案；真正的过期判定由服务端轮询返回 PAIR_EXPIRED。
  useEffect(() => {
    if (ticket === null) return;
    const update = () => {
      setRemainingSeconds(
        Math.max(0, Math.floor((Date.parse(ticket.expiresAt) - Date.now()) / 1000)),
      );
    };
    update();
    const timer = window.setInterval(update, 1_000);
    return () => window.clearInterval(timer);
  }, [ticket]);

  useEffect(() => {
    if (ticket === null) return;
    let cancelled = false;
    const controller = new AbortController();
    const poll = async () => {
      if (settledRef.current) return;
      try {
        const result = await dataSource.auth.pollPairLogin(ticket.pairId, ticket.pollToken, {
          signal: controller.signal,
        });
        if (cancelled || settledRef.current) return;
        const data = result.data;
        if (data !== null && "session" in data) {
          settledRef.current = true;
          onSession(data as SessionResponse);
        }
      } catch (error) {
        if (cancelled || settledRef.current) return;
        if (
          isAppError(error) &&
          (error.code === "PAIR_INVALID" ||
            error.code === "PAIR_DENIED" ||
            error.code === "PAIR_EXPIRED" ||
            error.code === "PAIR_CONSUMED")
        ) {
          settledRef.current = true;
          setFailure(describePairError(error, "scan"));
          return;
        }
        // 网络抖动/限流保持轮询，不把临时失败当成票据终态。
        if (isAppError(error) && error.code === "RATE_LIMITED") return;
      }
    };
    void poll();
    const timer = window.setInterval(() => void poll(), ticket.intervalSeconds * 1_000);
    return () => {
      cancelled = true;
      controller.abort();
      window.clearInterval(timer);
    };
  }, [ticket, dataSource, onSession]);

  if (starting) {
    return (
      <>
        <p className="auth-hint" role="status">
          正在生成二维码…
        </p>
        <Button variant="ghost" block onClick={onBack}>
          返回其他登录方式
        </Button>
      </>
    );
  }

  return (
    <div className={surfaces.pairLogin} data-testid="pair-login-panel">
      {failure !== null ? (
        <p className={surfaces.error} role="alert">
          {failure}
        </p>
      ) : null}
      {ticket !== null ? (
        <>
          <div className={surfaces.pairQr}>
            <img
              src={ticket.qrDataUrl}
              alt="手机扫码登录二维码"
              width={232}
              height={232}
              data-testid="pair-login-qr"
            />
          </div>
          <p className={surfaces.pairInstruction}>
            用手机相机扫码；也可以在手机打开归位后输入下面的用户码。
          </p>
          <div className={surfaces.pairCode} data-testid="pair-login-user-code">
            {ticket.userCode}
          </div>
          <p className="auth-hint" role="status">
            {remainingSeconds > 0
              ? `二维码 ${Math.floor(remainingSeconds / 60)}:${String(remainingSeconds % 60).padStart(2, "0")} 后过期`
              : "二维码已过期，请重新生成"}
          </p>
          <Button variant="ghost" block testId="pair-login-refresh" onClick={() => void start()}>
            重新生成二维码
          </Button>
        </>
      ) : null}
      <p className={`auth-hint ${surfaces.pairWarning}`}>
        只在你本人正在这台电脑上登录时才扫码。不要把二维码或用户码发给任何人。
      </p>
      <LinkButton tone="neutral" onClick={onBack} testId="pair-login-other-methods">
        没有手机？返回使用恢复码或密码
      </LinkButton>
    </div>
  );
}

/** 手机端 PC 上下文核对卡（扫码与用户码两条路径共用）。 */
function PairContextCard({
  request,
  sessionLoginId,
}: {
  request: PairRequest;
  sessionLoginId: string;
}) {
  return (
    <div className={surfaces.pairContext} data-testid="pair-context">
      <div className={surfaces.pairContextRow}>
        <span className={surfaces.pairContextLabel}>将以账号</span>
        <strong data-testid="pair-account">@{sessionLoginId}</strong>
      </div>
      <div className={surfaces.pairContextRow}>
        <span className={surfaces.pairContextLabel}>用户码</span>
        <strong className={surfaces.pairContextCode} data-testid="pair-user-code">
          {request.userCode}
        </strong>
      </div>
      <div className={surfaces.pairContextRow}>
        <span className={surfaces.pairContextLabel}>电脑</span>
        <span>{request.pcContext.label}</span>
      </div>
      <div className={surfaces.pairContextRow}>
        <span className={surfaces.pairContextLabel}>浏览器</span>
        <span>{request.pcContext.userAgentSummary}</span>
      </div>
      {request.pcContext.ipSummary !== null ? (
        <div className={surfaces.pairContextRow}>
          <span className={surfaces.pairContextLabel}>网络</span>
          <span>{request.pcContext.ipSummary}</span>
        </div>
      ) : null}
      <div className={surfaces.pairContextRow}>
        <span className={surfaces.pairContextLabel}>发起</span>
        <span>{formatDateTime(request.pcContext.requestedAt)}</span>
      </div>
    </div>
  );
}

/** 用户码输入表单：相机不可用时的唯一入口。 */
function UserCodeEntry({
  online,
  busy,
  failure,
  onSubmit,
  onUseCamera,
  onBack,
}: {
  online: boolean;
  busy: boolean;
  failure: string | null;
  onSubmit: (code: string) => void;
  onUseCamera: () => void;
  onBack: () => void;
}) {
  const [value, setValue] = useState("");
  const inputError = describeUserCodeInputError(value);
  const complete = isCompleteUserCode(value);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!complete || busy) return;
    onSubmit(normalizeUserCodeInput(value));
  };

  return (
    <form className={surfaces.pairCodeForm} onSubmit={submit} data-testid="pair-code-form">
      <FormField
        label="电脑上的用户码"
        htmlFor="pair-user-code-input"
        hint="电脑上「扫码登录」页会显示 8 位用户码，例如 ABCD-EFGH。"
        error={inputError}
      >
        <input
          id="pair-user-code-input"
          className={`form-input ${surfaces.userCodeInput}`}
          value={value}
          inputMode="text"
          autoCapitalize="characters"
          autoComplete="one-time-code"
          spellCheck={false}
          maxLength={9}
          autoFocus
          data-testid="pair-user-code-input"
          aria-describedby={inputError ? "pair-user-code-input-error" : undefined}
          placeholder="ABCD-EFGH"
          onChange={(event) => setValue(normalizeUserCodeInput(event.target.value))}
        />
      </FormField>
      {failure !== null ? (
        <p className={surfaces.error} role="alert" data-testid="pair-code-error">
          {failure}
        </p>
      ) : null}
      {!online ? (
        <p className="auth-hint" role="status" data-testid="pair-code-offline">
          当前离线：读取电脑上的登录请求需要联网，恢复网络后再试。
        </p>
      ) : null}
      <Button
        variant="primary"
        block
        testId="pair-code-submit"
        disabled={!complete || busy || !online}
        loading={busy}
        loadingLabel="正在查找…"
        type="submit"
      >
        查找电脑上的登录请求
      </Button>
      <LinkButton tone="neutral" onClick={onUseCamera} testId="pair-code-use-camera">
        改用相机扫描二维码
      </LinkButton>
      <LinkButton tone="neutral" onClick={onBack} testId="pair-code-back">
        返回登录
      </LinkButton>
    </form>
  );
}

/**
 * 手机 `/pair` 页：扫码或输入用户码定位待批准请求，再用 UV step-up 批准/拒绝。
 */
export function PairScreen() {
  const location = useLocation();
  const navigate = usePlatformNavigate();
  const dataSource = useDataSource();
  const { status, session } = useSession();
  const online = useOnlineStatus();
  const [pair, setPair] = useState<PairSecret | null>(() => {
    const handoff = readPairHandoff(location.state);
    return handoff ?? parsePairFragment(window.location.hash);
  });
  const [request, setRequest] = useState<PairRequest | null>(null);
  const [phase, setPhase] = useState<"idle" | "loading" | "ready" | "approved" | "denied" | "error">(
    pair === null ? "idle" : "loading",
  );
  const [failure, setFailure] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  /** 相机与用户码两条路径互斥；默认有二维码走扫码，否则展示扫码入口 + 用户码兜底。 */
  const [codeEntryOpen, setCodeEntryOpen] = useState(false);

  // fragment 只在内存中使用：挂载后立即从地址栏移除，避免截图/历史记录/Referer 泄露。
  useEffect(() => {
    if (window.location.hash !== "") {
      window.history.replaceState(
        window.history.state,
        "",
        `${window.location.pathname}${window.location.search}`,
      );
    }
  }, []);

  const inspectNow = useCallback(async () => {
    if (pair === null) return;
    setPhase("loading");
    setFailure(null);
    setRequest(null);
    try {
      const result = await dataSource.auth.inspectPairLogin({
        qrSecret: pair.qrSecret,
        userCode: pair.userCode,
      });
      setRequest(toPairRequest(result.data, "scan"));
      setPhase("ready");
    } catch (error) {
      setFailure(describePairError(error, "scan"));
      setPhase("error");
    }
  }, [dataSource, pair]);

  // 扫码路径：会话就绪后自动校验一次；用户码路径保持手动提交（输入前不请求）。
  useEffect(() => {
    if (status !== "ready" || session === null || pair === null) return;
    void inspectNow();
  }, [status, session, pair, inspectNow]);

  const claim = useCallback(
    async (userCode: string) => {
      setPhase("loading");
      setFailure(null);
      setRequest(null);
      try {
        const result = await dataSource.auth.claimPairLogin({ userCode });
        setRequest(toPairRequest(result.data, "code"));
        setPhase("ready");
      } catch (error) {
        setFailure(describePairError(error, "code"));
        setPhase("error");
      }
    },
    [dataSource],
  );

  /** 刷新挑战：扫码重取 inspect；用户码路径重新 claim（票据未过期前有效）。 */
  const refreshRequest = () => {
    if (pair !== null) {
      void inspectNow();
      return;
    }
    const code = request?.userCode;
    if (code) void claim(code);
  };

  const approve = () => {
    if (!request || busy || !online) return;
    // 必须在点击手势内同步进入 WebAuthn；inspect/claim 已预取挑战/allowCredentials。
    const credential = startPasskeyAuthentication(request.options);
    void credential.catch(() => undefined);
    setBusy(true);
    setFailure(null);
    void (async () => {
      try {
        await dataSource.auth.approvePairLogin({
          pairId: request.pairId,
          // 扫码路径继续携带 secret；用户码兜底路径省略，凭据是 claim 返回的一次性挑战。
          ...(pair !== null ? { qrSecret: pair.qrSecret } : {}),
          userCode: request.userCode,
          challengeId: request.challengeId,
          credential: await credential,
        });
        setPhase("approved");
      } catch (error) {
        setFailure(describePairError(error, request.source));
      } finally {
        setBusy(false);
      }
    })();
  };

  const deny = () => {
    if (!request || busy || !online) return;
    setBusy(true);
    setFailure(null);
    void (async () => {
      try {
        await dataSource.auth.denyPairLogin({
          pairId: request.pairId,
          ...(pair !== null ? { qrSecret: pair.qrSecret } : {}),
          userCode: request.userCode,
        });
        setPhase("denied");
      } catch (error) {
        setFailure(describePairError(error, request.source));
      } finally {
        setBusy(false);
      }
    })();
  };

  if (status === "checking") {
    return (
      <AuthLayout compact title="扫码登录" subtitle="正在确认登录状态…" testId="pair-screen">
        <p className="auth-hint" role="status">
          正在确认登录状态…
        </p>
      </AuthLayout>
    );
  }

  // 未登录：两条路径都先登录（user code 也要求已登录会话，避免泄露他人票据）。
  if (session === null) {
    return (
      <AuthLayout
        compact
        title="先在这台手机登录"
        subtitle="登录后回到本页，再批准电脑登录。"
        testId="pair-screen"
      >
        <p className="auth-hint" role="status" data-testid="pair-login-required">
          当前浏览器未登录。批准电脑登录需要先登录你的账号；如果你是从主屏应用打开的，请改用
          Safari 打开同一链接（主屏应用与 Safari 的 Cookie 相互隔离）。
        </p>
        <Button
          variant="primary"
          block
          testId="pair-login-first"
          onClick={() =>
            navigate("/onboarding?next=%2Fpair", {
              state: pair ? { pair } : null,
              replace: false,
            })
          }
        >
          先登录，再继续批准
        </Button>
        <LinkButton tone="neutral" onClick={() => navigate("/onboarding", { replace: true })}>
          返回登录
        </LinkButton>
      </AuthLayout>
    );
  }

  if (phase === "approved" && request !== null) {
    return (
      <AuthLayout compact title="已批准" subtitle="请回到电脑继续。" testId="pair-screen">
        <p className="auth-hint" role="status" data-testid="pair-approved">
          电脑会在几秒内完成登录。如果不是你本人操作，请立即在「账号与安全 →
          登录设备」中登出该会话。
        </p>
      </AuthLayout>
    );
  }

  if (phase === "denied") {
    return (
      <AuthLayout compact title="已拒绝" subtitle="这台电脑不会获得登录状态。" testId="pair-screen">
        <p className="auth-hint" role="status" data-testid="pair-denied">
          已拒绝本次登录。如误操作，请在电脑上重新生成二维码或用户码。
        </p>
      </AuthLayout>
    );
  }

  if (request !== null) {
    const challengeExpired = Date.parse(request.challengeExpiresAt) <= Date.now();
    const ticketExpired = Date.parse(request.expiresAt) <= Date.now();
    return (
      <AuthLayout
        compact
        title="允许这台电脑登录？"
        subtitle="请核对电脑屏幕上的用户码与下方一致。"
        error={failure}
        testId="pair-screen"
      >
        <PairContextCard request={request} sessionLoginId={session.user.loginId} />
        {request.source === "code" ? (
          <p className="auth-hint" role="status" data-testid="pair-code-source-note">
            你是通过用户码找到这次请求的；PC 端的二维码仍然有效，但不需要再扫。
          </p>
        ) : null}
        <p className={`auth-hint ${surfaces.pairWarning}`}>
          只有当你本人正在这台电脑上登录时才批准。如果电脑不是你的，请拒绝。
        </p>
        {!online ? (
          <p className="auth-hint" role="alert" data-testid="pair-offline">
            当前离线：批准或拒绝需要联网，恢复网络后再试。
          </p>
        ) : null}
        <Button
          variant="primary"
          block
          testId="pair-approve"
          disabled={busy || challengeExpired || ticketExpired || !online}
          onClick={approve}
        >
          <Icon name="faceid" size={20} strokeWidth={2} />
          {busy ? "正在验证…" : "使用 Passkey 批准"}
        </Button>
        <Button
          variant="ghost"
          block
          testId="pair-deny"
          disabled={busy || ticketExpired || !online}
          onClick={deny}
        >
          <Icon name="close" size={20} strokeWidth={2} />
          拒绝（这不是我）
        </Button>
        {challengeExpired || ticketExpired ? (
          <LinkButton
            tone="accent"
            testId="pair-refresh-challenge"
            onClick={refreshRequest}
            disabled={!online}
          >
            {ticketExpired ? "登录请求已过期，点此重新核对" : "验证已过期，点此刷新"}
          </LinkButton>
        ) : null}
        <p className="auth-hint">
          如果从主屏应用打开且未登录，请改用 Safari 打开同一链接；主屏应用与 Safari 的 Cookie
          相互隔离。
        </p>
      </AuthLayout>
    );
  }

  // 从未持有二维码时的错误态（用户码输入路径已有自己的错误提示与重试入口）。
  if (pair !== null && phase === "error" && failure !== null) {
    return (
      <AuthLayout
        compact
        title="允许这台电脑登录？"
        subtitle="正在读取电脑上的登录请求…"
        error={failure}
        testId="pair-screen"
      >
        <Button
          variant="primary"
          block
          testId="pair-retry-inspect"
          onClick={() => void inspectNow()}
        >
          重新读取
        </Button>
        <LinkButton tone="neutral" onClick={() => setPair(null)}>
          改用其他方式
        </LinkButton>
      </AuthLayout>
    );
  }

  if (pair !== null && (phase === "loading" || phase === "idle")) {
    return (
      <AuthLayout
        compact
        title="允许这台电脑登录？"
        subtitle="正在读取电脑上的登录请求…"
        testId="pair-screen"
      >
        <p className="auth-hint" role="status">
          正在读取登录请求…
        </p>
      </AuthLayout>
    );
  }

  // 无二维码：扫码入口 + 用户码兜底（相机被拒/不可用时仍能完成登录）。
  if (codeEntryOpen) {
    return (
      <AuthLayout
        compact
        title="输入电脑上的用户码"
        subtitle="相机用不了时，用 8 位用户码也能批准这台电脑登录。"
        testId="pair-screen"
      >
        <UserCodeEntry
          online={online}
          busy={phase === "loading"}
          failure={failure}
          onSubmit={(code) => void claim(code)}
          onUseCamera={() => {
            setCodeEntryOpen(false);
            setFailure(null);
          }}
          onBack={() => navigate("/onboarding", { replace: true })}
        />
        <p className={`auth-hint ${surfaces.pairWarning}`}>
          只在你本人正在这台电脑上登录时输入。用户码 5 分钟内有效，过期后在电脑上重新生成。
        </p>
      </AuthLayout>
    );
  }

  return (
    <AuthLayout
      compact
      title="扫码登录"
      subtitle="用本机相机扫描电脑屏幕上的归位登录二维码。"
      testId="pair-screen"
    >
      <PairQrScanner onDetected={setPair} />
      <p className="auth-hint" role="status">
        二维码只在 5 分钟内有效；扫码后请核对电脑上的用户码再批准。
      </p>
      <Button
        variant="ghost"
        block
        testId="pair-use-code"
        onClick={() => {
          setFailure(null);
          setCodeEntryOpen(true);
        }}
      >
        <Icon name="pencil" size={18} strokeWidth={2} />
        相机用不了？输入电脑上的用户码
      </Button>
      <LinkButton tone="neutral" onClick={() => navigate("/onboarding", { replace: true })}>
        返回登录
      </LinkButton>
    </AuthLayout>
  );
}
