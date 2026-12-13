/**
 * 会话上下文与权限判定。
 *
 * 会话状态统一为 checking / unauthenticated / ready 三态：
 * - checking：启动检查中，非认证页面不渲染业务内容；
 * - unauthenticated：会话门跳转登录页并保留目标 URL；
 * - ready：注入用户、活动家庭、角色与功能开关。
 *
 * 数据来源约束：会话只允许来自 `GET /auth/session`（经 DataSource）；前端不自行拼接权限。
 * 权限判定使用共享矩阵 `roleSatisfiesPermission`（data-and-api §6.6 + ADR-139），
 * 客户端只用于禁用/解释，服务端仍是权威。
 *
 * 事件驱动：HTTP 层 401 与登出命令通过 `features/session/session-events` 广播，
 * 本 Provider 订阅后清空会话；跳转由会话门统一完成，避免各调用点重复处理。
 *
 * 非 401 失败（5xx/网络/解析）不清空离线快照：有快照时保留只读会话并按 0.4/0.8/1.6s
 * 退避重验，避免部署窗口把已登录用户踢回登录页；明确 401 才清快照。
 */
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { Navigate, useLocation } from "react-router-dom";
import type { ApiRole, PermissionTag } from "@guiwei/shared";

import {
  can,
  nextPathFromLocation,
  sanitizeNextPath,
  type SessionSnapshot,
  type SessionStatus,
} from "../../features/session/model";
import { subscribeSessionEvent } from "../../features/session/session-events";
import { PageState } from "../states/PageState";
import { matchPageRoute } from "../router/route-table";
import {
  clearSessionSnapshot,
  readSessionSnapshot,
  storeSessionSnapshot,
} from "./session-store";

/**
 * 应用会话状态：在领域三态之外增加「离线且无缓存会话」。
 *
 * `offline` 不是登录失效：它表示浏览器离线、无法完成 `GET /auth/session`，
 * 且本地没有可复用的会话快照。此时不跳登录页（离线也登录不了），
 * 由会话门展示「离线 · 只读」并提供重试；恢复网络后自动重新校验。
 */
export type AppSessionStatus = SessionStatus | "offline";

/** 浏览器是否离线；`navigator.onLine` 只能表达链路提示，作为降级判定足够。 */
function isOfflineNow(): boolean {
  return typeof navigator !== "undefined" && navigator.onLine === false;
}

/**
 * 会话检查失败（非 401）的退避重试间隔（毫秒）。
 *
 * 顺序执行、最多重试该数组长度次：部署窗口/弱网的 5xx 不应把已登录用户直接踢回登录页；
 * 有本地快照时保留只读会话，仅后台重验；没有快照时仍进入登录页，重试成功后自动恢复。
 */
export const SESSION_CHECK_RETRY_DELAYS_MS: readonly number[] = [400, 800, 1600];

/** 会话数据的注入来源；由数据层适配后传入。 */
export interface SessionSource {
  /**
   * 返回 null 表示未认证（401），异常表示检查失败。
   *
   * 实现约定：`source` 实例在应用生命周期内保持稳定（模块级/Provider 单例），
   * 不在渲染中重建，避免每次渲染重复发起会话检查。
   */
  load(signal: AbortSignal): Promise<SessionSnapshot | null>;
}

interface SessionContextValue {
  status: AppSessionStatus;
  session: SessionSnapshot | null;
  /** 登录/邀请接受成功后注入会话（同时清空上一个会话的查询缓存由调用方负责时使用）。 */
  applySession: (session: SessionSnapshot) => void;
  /** 登出/401 后清空会话状态。 */
  clearSession: () => void;
  /** 离线/检查失败后手动重试会话校验；恢复网络时也会自动触发。 */
  retry: () => void;
}

const SessionContext = createContext<SessionContextValue | null>(null);

export function SessionProvider({
  source,
  children,
}: {
  source?: SessionSource;
  children: ReactNode;
}) {
  const [state, setState] = useState<{ status: AppSessionStatus; session: SessionSnapshot | null }>(
    () => {
      if (!source) return { status: "ready", session: null };
      // 离线冷启动：有上次成功会话就直接以只读内容启动；没有才进入 offline 提示。
      if (isOfflineNow()) {
        const cached = readSessionSnapshot();
        return cached
          ? { status: "ready", session: cached }
          : { status: "offline", session: null };
      }
      return { status: "checking", session: null };
    },
  );
  // 会话校验的重试序号：恢复网络与用户点击「重试联网」都复用同一条加载路径。
  const [retryToken, setRetryToken] = useState(0);
  const retry = useCallback(() => setRetryToken((value) => value + 1), []);
  /** 非 401 失败的连续次数；成功或明确 401 后清零。 */
  const checkFailureCount = useRef(0);

  const applySession = useCallback((session: SessionSnapshot) => {
    storeSessionSnapshot(session);
    setState({ status: "ready", session });
  }, []);

  const clearSession = useCallback(() => {
    clearSessionSnapshot();
    setState({ status: "unauthenticated", session: null });
  }, []);

  useEffect(() => {
    if (!source) return;
    // 离线时不发必然失败的请求：保留缓存会话（只读）或 offline 提示，等待 online 事件重试。
    if (isOfflineNow()) return;
    const controller = new AbortController();
    let active = true;
    let retryTimer: number | null = null;
    source
      .load(controller.signal)
      .then((session) => {
        if (!active) return;
        if (session) {
          checkFailureCount.current = 0;
          storeSessionSnapshot(session);
          setState({ status: "ready", session });
          return;
        }
        // 明确 401：会话不再有效，清掉离线快照，避免下次冷启动展示已失效的家庭。
        checkFailureCount.current = 0;
        clearSessionSnapshot();
        setState({ status: "unauthenticated", session: null });
      })
      .catch((error: unknown) => {
        if (!active || controller.signal.aborted) return;
        // 网络失败且离线：保留缓存会话并继续只读，不把用户推回登录页。
        if (isOfflineNow()) {
          const cached = readSessionSnapshot();
          setState(
            cached
              ? { status: "ready", session: cached }
              : { status: "offline", session: null },
          );
          return;
        }
        /*
         * 在线但检查失败（5xx/网络/解析）不是 401：不清空本地快照，
         * 有快照时继续以只读会话渲染，并按 0.4/0.8/1.6s 退避重验；
         * 没有快照时无可展示用户，仍回登录页，重试成功后自动恢复。
         */
        const cached = readSessionSnapshot();
        setState(
          cached
            ? { status: "ready", session: cached }
            : { status: "unauthenticated", session: null },
        );
        const attempt = checkFailureCount.current;
        if (attempt < SESSION_CHECK_RETRY_DELAYS_MS.length) {
          checkFailureCount.current = attempt + 1;
          retryTimer = window.setTimeout(() => {
            if (active) setRetryToken((value) => value + 1);
          }, SESSION_CHECK_RETRY_DELAYS_MS[attempt]);
        }
        // 使用 warn 而不是 error，避免开发期无后端时污染控制台错误门禁。
        console.warn("[session] 会话检查失败，保留快照并退避重试", error);
      });
    return () => {
      active = false;
      controller.abort();
      if (retryTimer !== null) window.clearTimeout(retryTimer);
    };
  }, [source, retryToken]);

  // 恢复网络：自动重新校验会话；若服务端返回 401 则回到登录页（REQ-1372）。
  useEffect(() => {
    const onOnline = () => setRetryToken((value) => value + 1);
    window.addEventListener("online", onOnline);
    return () => window.removeEventListener("online", onOnline);
  }, []);

  // 401/登出事件：清空会话与离线快照，由会话门统一跳转登录。
  useEffect(() => {
    return subscribeSessionEvent(() => {
      clearSessionSnapshot();
      setState({ status: "unauthenticated", session: null });
    });
  }, []);

  const value = useMemo<SessionContextValue>(
    () => ({ ...state, applySession, clearSession, retry }),
    [state, applySession, clearSession, retry],
  );

  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

/** 读取会话上下文；只能在 `SessionProvider` 内使用。 */
export function useSession(): SessionContextValue {
  const value = useContext(SessionContext);
  if (!value) throw new Error("useSession 必须在 SessionProvider 内使用");
  return value;
}

/** 当前会话快照；未就绪时为 null。 */
export function useSessionSnapshot(): SessionSnapshot | null {
  return useSession().session;
}

/** 当前成员角色；会话未就绪时返回 null，壳层据此按「未知角色」渲染可见项。 */
export function useSessionRole(): ApiRole | null {
  return useSession().session?.family?.role ?? null;
}

/**
 * 权限判定入口（前端禁用/解释用）。
 *
 * 页面与壳层只声明端点权限标签（`PermissionTag`），不写角色字符串比较；
 * 会话未就绪时不做拒绝（会话门负责跳转）；会话已就绪但角色未知时拒绝受限权限。
 */
export function useCan(permission?: PermissionTag): boolean {
  const { session } = useSession();
  return can(session, permission);
}

/**
 * 会话门：非认证页面在未就绪时渲染启动骨架，未认证时跳转登录并保留目标 URL；
 * 认证页面（`/onboarding`、`/join/:token`）自身处理三态，交由页面渲染，避免重定向自环。
 */
export function SessionGate({ children }: { children: ReactNode }) {
  const { status, retry } = useSession();
  const location = useLocation();
  const isAuthRoute = matchPageRoute(location.pathname)?.kind === "auth";

  if (isAuthRoute) return <>{children}</>;

  if (status === "checking") {
    return (
      <div className="screen screen--no-tab">
        <PageState state="loading" title="正在启动" description="正在确认登录状态。" />
      </div>
    );
  }

  // 离线且没有可复用的会话快照：不能登录、也不能渲染业务内容，明确告知并允许重试。
  if (status === "offline") {
    return (
      <div className="screen screen--no-tab">
        <PageState
          state="offline-readonly"
          title="当前离线 · 只读"
          description="还没有可离线查看的内容；联网后会自动继续。"
          actionLabel="重试联网"
          onAction={retry}
        />
      </div>
    );
  }

  if (status === "unauthenticated") {
    const next = nextPathFromLocation(location.pathname, location.search);
    return <Navigate to={`/onboarding?next=${encodeURIComponent(sanitizeNextPath(next))}`} replace />;
  }

  return <>{children}</>;
}
