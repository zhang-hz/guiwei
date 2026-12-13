/**
 * 认证挑战预取（React 状态封装）。
 *
 * 职责：页面就绪时取一张一次性挑战并缓存，点击处理器通过 {@link ChallengePrefetch.takeChallenge}
 * 同步取出，直接进入 `navigator.credentials.*`，避免 Safari 因先 `await` 网络而丢失用户手势。
 *
 * 边界：不调用认证器、不消费挑战、不决定失败文案；挑战过期/失败由页面提示用户显式重新发起。
 * 不自动重发：失败后状态停在 `failed`，只有 `retry()`（用户点击）才会重新 `begin`，
 * 防止确定性失败形成无界循环。
 *
 * 依赖方向：只依赖 React 与 `challenge.ts` 的纯逻辑；被认证命令 hook 复用。
 *
 * 关键不变量：
 * - 一个实例同时只持有一个挑战；`takeChallenge()` 后缓存清空，禁止同一挑战提交两次；
 * - React StrictMode 的「挂载→清理→重挂载」复用同一 attempt 的在途请求，不重复 `begin`；
 * - 卸载或 `enabled` 变为 false 后，迟到响应必须被忽略。
 */
import { useCallback, useEffect, useRef, useState } from "react";

import {
  toAuthChallenge,
  type AuthChallenge,
  type AuthChallengeBegin,
} from "./challenge";

/** 预取状态：未启用/请求中/挑战就绪/请求失败。 */
export type ChallengePrefetchState = "idle" | "fetching" | "ready" | "failed";

/** 页面消费的预取句柄。 */
export interface ChallengePrefetch {
  state: ChallengePrefetchState;
  /** 取走预取挑战；调用后缓存清空，页面必须显式 `retry()` 才能再次提交。 */
  takeChallenge(): AuthChallenge | null;
  /** 用户显式重新发起：重新 `begin` 一张挑战。 */
  retry(): void;
}

/**
 * 预取并在内存中缓存一张认证挑战。
 *
 * @param enabled 是否应保持一张可用挑战（通常为「页面已就绪且未登录」）。
 * @param begin 发起 `begin` 请求的回调；必须稳定（`useCallback`），变化会触发重新预取。
 * @returns 预取状态与取用/重试动作。
 */
export function useChallengePrefetch(
  enabled: boolean,
  begin: () => Promise<AuthChallengeBegin>,
): ChallengePrefetch {
  const [state, setState] = useState<ChallengePrefetchState>(enabled ? "fetching" : "idle");
  const [attempt, setAttempt] = useState(0);
  const challengeRef = useRef<AuthChallenge | null>(null);
  const requestSeq = useRef(0);
  /** 同一 attempt 的共享 begin 请求：StrictMode 重挂载直接复用，不再发第二次。 */
  const inFlightRef = useRef<{
    attempt: number;
    begin: () => Promise<AuthChallengeBegin>;
    promise: Promise<AuthChallengeBegin>;
  } | null>(null);

  useEffect(() => {
    if (!enabled) {
      requestSeq.current += 1;
      challengeRef.current = null;
      setState("idle");
      return;
    }

    const seq = requestSeq.current + 1;
    requestSeq.current = seq;
    challengeRef.current = null;
    setState("fetching");

    let entry = inFlightRef.current;
    if (entry === null || entry.attempt !== attempt || entry.begin !== begin) {
      let promise: Promise<AuthChallengeBegin>;
      try {
        promise = begin();
      } catch {
        setState("failed");
        return;
      }
      entry = { attempt, begin, promise };
      inFlightRef.current = entry;
    }
    const current = entry;

    current.promise
      .then((response) => {
        if (seq !== requestSeq.current) return;
        challengeRef.current = toAuthChallenge(response);
        setState("ready");
      })
      .catch(() => {
        if (seq !== requestSeq.current) return;
        challengeRef.current = null;
        setState("failed");
      })
      .finally(() => {
        if (inFlightRef.current === current) inFlightRef.current = null;
      })
      .catch(() => undefined);

    return () => {
      // 卸载或依赖变化后忽略迟到响应；在途请求保留给 StrictMode 的同一 attempt 复用。
      if (seq === requestSeq.current) requestSeq.current += 1;
    };
  }, [attempt, begin, enabled]);

  const takeChallenge = useCallback((): AuthChallenge | null => {
    const challenge = challengeRef.current;
    challengeRef.current = null;
    if (challenge !== null) setState("idle");
    return challenge;
  }, []);

  const retry = useCallback((): void => {
    challengeRef.current = null;
    setState("fetching");
    setAttempt((current) => current + 1);
  }, []);

  return { state, takeChallenge, retry };
}
