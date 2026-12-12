/**
 * welcome 挂载时探测部署状态（首次部署 / 已初始化）。
 *
 * 约束：
 * - 只在未登录且会话检查结束后触发一次；探测即创建一条服务端 challenge，
 *   既用于 `bootstrap` 判定，也作为注册提交的预取挑战缓存；
 * - 探测失败（网络/限流/未知）不阻塞登录：状态降级为 `failed`，由页面保留
 *   「首次部署？创建首个家庭」手动入口；
 * - 挑战被页面消费后立即作废，同一挑战不会用于两次提交；
 * - React StrictMode 的「挂载→清理→重挂载」不得把同一个 attempt 发成两次 begin：
 *   同一 attempt 复用 in-flight 请求，abort 延迟到微任务并在重跑时取消。
 */
import { useCallback, useEffect, useRef, useState } from "react";

import { isAppError } from "../../data/http/app-error";
import { useDataSource } from "../../data/datasource/context";
import { toAuthChallenge, type AuthChallenge } from "./challenge";

/** 部署状态：探测中 / 首次部署（挑战就绪）/ 已初始化 / 探测失败 / 挑战已被消费。 */
export type BootstrapProbeState = "probing" | "bootstrap" | "closed" | "failed" | "stale";

export interface BootstrapProbe {
  state: BootstrapProbeState;
  /** 取走预取挑战：调用后缓存清空，避免同一 challenge 被重复提交。 */
  takeChallenge(): AuthChallenge | null;
  /** 提交阶段发现实例已初始化：切回普通登录分支并丢弃挑战。 */
  markClosed(): void;
  /** 重新探测（手动入口/探测失败后重试）。 */
  retry(): void;
}

export function useBootstrapProbe(enabled: boolean): BootstrapProbe {
  const dataSource = useDataSource();
  const [state, setState] = useState<BootstrapProbeState>("probing");
  const [attempt, setAttempt] = useState(0);
  const challengeRef = useRef<AuthChallenge | null>(null);
  const requestSeq = useRef(0);
  /** 同一 attempt 的共享 begin 请求：StrictMode 重挂载直接复用，不再发第二次。 */
  const inFlightRef = useRef<{
    attempt: number;
    controller: AbortController;
    promise: ReturnType<typeof dataSource.auth.beginRegistration>;
  } | null>(null);
  /** 延迟到微任务的 abort：重跑 effect 时按同一 attempt 取消清理。 */
  const pendingAbortRef = useRef<{
    attempt: number;
    cancelled: boolean;
    abort: () => void;
  } | null>(null);

  useEffect(() => {
    if (!enabled) return;
    const seq = requestSeq.current + 1;
    requestSeq.current = seq;
    challengeRef.current = null;

    // StrictMode 在同一 attempt 上立即重跑：取消上一轮清理安排的 abort 并复用在途请求。
    const pending = pendingAbortRef.current;
    if (pending !== null) {
      if (pending.attempt === attempt) pending.cancelled = true;
      pendingAbortRef.current = null;
    }

    let entry = inFlightRef.current;
    if (entry === null || entry.attempt !== attempt) {
      const controller = new AbortController();
      entry = {
        attempt,
        controller,
        promise: dataSource.auth.beginRegistration({}, { signal: controller.signal }),
      };
      inFlightRef.current = entry;
    }
    const current = entry;

    current.promise
      .then((result) => {
        if (seq !== requestSeq.current) return;
        if (!result.data.bootstrap) {
          // 契约上已初始化实例返回 403；这里兼容未来可能出现的 200 + bootstrap=false。
          setState("closed");
          return;
        }
        challengeRef.current = toAuthChallenge(result.data);
        setState("bootstrap");
      })
      .catch((error: unknown) => {
        if (seq !== requestSeq.current || current.controller.signal.aborted) return;
        challengeRef.current = null;
        setState(isAppError(error) && error.code === "BOOTSTRAP_CLOSED" ? "closed" : "failed");
      })
      .finally(() => {
        if (inFlightRef.current === current) inFlightRef.current = null;
      })
      .catch(() => undefined);

    return () => {
      const cleanup = {
        attempt,
        cancelled: false,
        abort: () => current.controller.abort(),
      };
      pendingAbortRef.current = cleanup;
      // 清理→重跑发生在同一提交内；微任务里 abort 可被重跑的 effect 取消，
      // 真正卸载或换 attempt 时才中止请求。
      void Promise.resolve().then(() => {
        if (cleanup.cancelled) return;
        if (pendingAbortRef.current === cleanup) pendingAbortRef.current = null;
        cleanup.abort();
      });
    };
  }, [dataSource, enabled, attempt]);

  const takeChallenge = useCallback((): AuthChallenge | null => {
    const challenge = challengeRef.current;
    challengeRef.current = null;
    // 挑战被提交消费后立即失效：页面必须显式「重新发起验证」才能再提交，
    // 不能在无预取挑战时静默走 begin（Safari 会丢失用户手势）。
    if (challenge !== null) setState("stale");
    return challenge;
  }, []);

  const markClosed = useCallback((): void => {
    challengeRef.current = null;
    setState("closed");
  }, []);

  const retry = useCallback((): void => {
    // 事件回调里立刻回到「探测中」，effect 只负责发起请求，避免在 effect 内同步 setState。
    setState("probing");
    setAttempt((current) => current + 1);
  }, []);

  return { state, takeChallenge, markClosed, retry };
}
