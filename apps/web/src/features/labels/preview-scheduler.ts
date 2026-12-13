/**
 * 标签预览调度器（K24）：300ms 防抖 + 单在途 + 550ms 最小间隔 + 100 次/分令牌桶 + 429 暂停。
 *
 * 职责：把编辑器的连续表单变化收敛成低频 preview 请求；规格/实体变化时 Abort 旧请求，
 * 429 时暂停队列并暴露「请 N 秒后再试」状态，不弹错误 Toast。
 *
 * 边界：
 * - 不发起渲染以外的请求、不写打印记录（预览 0 写）；
 * - 不做结果缓存（缓存键 `previewKey` 由查询层/组件决定）；
 * - 计时器与时钟可注入，便于纯 Node 测试。
 *
 * 依赖方向：本模块只依赖共享 DTO 与 Web 错误模型；不依赖 React，可在 hook 外单测。
 */
import type { LabelPreviewRequest, LabelPreviewResponse } from "@guiwei/shared";

import { AppError, isAppError } from "../../data/http/app-error";

/** 预览调度状态（页面据此展示骨架/警告/限流提示）。 */
export type PreviewStatus = "idle" | "debouncing" | "loading" | "ready" | "error" | "rate-limited";

/** 预览调度对外状态。 */
export interface PreviewState {
  status: PreviewStatus;
  /** 最近一次成功结果；切换 spec 后旧结果保留到新结果返回（避免纸面闪烁）。 */
  data: LabelPreviewResponse | null;
  /** 最近一次失败（只保留可映射的 AppError）。 */
  error: AppError | null;
  /** 429 暂停截止时间（毫秒时间戳）；null 表示未限流。 */
  rateLimitedUntil: number | null;
}

/** 调度器构造参数。 */
export interface PreviewSchedulerOptions {
  /** 真正执行预览请求；必须支持 AbortSignal。 */
  request: (input: LabelPreviewRequest, signal: AbortSignal) => Promise<LabelPreviewResponse>;
  /** 状态变化回调（每次变化触发一次）。 */
  onChange: (state: PreviewState) => void;
  debounceMs?: number;
  minIntervalMs?: number;
  tokensPerMinute?: number;
  now?: () => number;
  setTimer?: (callback: () => void, delayMs: number) => unknown;
  clearTimer?: (handle: unknown) => void;
}

/** 调度器接口。 */
export interface PreviewScheduler {
  /** 更新目标请求（防抖后执行）；相同输入重复调用不重复请求。 */
  schedule(input: LabelPreviewRequest): void;
  /** 立即重试最近一次请求（错误/限流后）。 */
  retry(): void;
  /**
   * 取消在途与排队请求（离开页面/关闭 Sheet）。
   *
   * 取消后同一输入允许重新调度：离线→在线、关闭只读 Sheet 再打开等场景
   * 必须能重发，否则会停在 idle 且纸面一直显示占位。
   */
  cancel(): void;
  /** 释放全部计时器。 */
  dispose(): void;
  /** 当前状态快照。 */
  getState(): PreviewState;
}

/** 默认调度参数（设计 K24）。 */
export const PREVIEW_DEFAULTS = Object.freeze({
  debounceMs: 300,
  minIntervalMs: 550,
  tokensPerMinute: 100,
});

/** 判断错误是否限流并返回暂停毫秒数。 */
function rateLimitPauseMs(error: unknown): number | null {
  if (!isAppError(error)) return null;
  if (error.code !== "RATE_LIMITED") return null;
  const seconds = error.retryAfter ?? 30;
  return Math.max(1, seconds) * 1000;
}

/** 序列化请求输入，用于跳过等价的重复调度。 */
function fingerprint(input: LabelPreviewRequest): string {
  return JSON.stringify(input);
}

/**
 * 创建预览调度器。
 *
 * @param options 请求函数、状态回调与可注入计时器。
 * @returns 可取消/重试的调度器；页面卸载时必须 `dispose`。
 */
export function createPreviewScheduler(options: PreviewSchedulerOptions): PreviewScheduler {
  const debounceMs = options.debounceMs ?? PREVIEW_DEFAULTS.debounceMs;
  const minIntervalMs = options.minIntervalMs ?? PREVIEW_DEFAULTS.minIntervalMs;
  const tokensPerMinute = options.tokensPerMinute ?? PREVIEW_DEFAULTS.tokensPerMinute;
  const now = options.now ?? Date.now;
  const setTimer =
    options.setTimer ?? ((callback, delay) => setTimeout(callback, delay) as unknown);
  const clearTimer =
    options.clearTimer ?? ((handle) => clearTimeout(handle as ReturnType<typeof setTimeout>));

  let state: PreviewState = {
    status: "idle",
    data: null,
    error: null,
    rateLimitedUntil: null,
  };
  let pendingInput: LabelPreviewRequest | null = null;
  let pendingFingerprint: string | null = null;
  let lastStartedAt = 0;
  let lastFingerprint: string | null = null;
  let debounceTimer: unknown = null;
  let throttleTimer: unknown = null;
  let inflight: AbortController | null = null;
  let disposed = false;
  let tokens = tokensPerMinute;
  let tokenRefillAt = now();

  const emit = (next: Partial<PreviewState>): void => {
    state = { ...state, ...next };
    options.onChange(state);
  };

  const clearDebounce = (): void => {
    if (debounceTimer !== null) {
      clearTimer(debounceTimer);
      debounceTimer = null;
    }
  };

  const clearThrottle = (): void => {
    if (throttleTimer !== null) {
      clearTimer(throttleTimer);
      throttleTimer = null;
    }
  };

  /** 令牌桶：按分钟速率补充，最多补到满桶。 */
  const refillTokens = (): void => {
    const current = now();
    const elapsed = current - tokenRefillAt;
    if (elapsed <= 0) return;
    tokens = Math.min(tokensPerMinute, tokens + (elapsed / 60_000) * tokensPerMinute);
    tokenRefillAt = current;
  };

  const waitForRateLimit = (): number => {
    const until = state.rateLimitedUntil;
    if (until === null) return 0;
    return Math.max(0, until - now());
  };

  const run = (): void => {
    if (disposed || pendingInput === null) return;
    const pause = waitForRateLimit();
    if (pause > 0) {
      emit({ status: "rate-limited" });
      clearThrottle();
      throttleTimer = setTimer(() => {
        throttleTimer = null;
        run();
      }, pause);
      return;
    }
    // 最小间隔：过近的请求排队而不是丢弃（否则最后一次输入永远不会得到结果）。
    const sinceLast = now() - lastStartedAt;
    if (lastStartedAt > 0 && sinceLast < minIntervalMs) {
      clearThrottle();
      throttleTimer = setTimer(() => {
        throttleTimer = null;
        run();
      }, minIntervalMs - sinceLast);
      return;
    }
    refillTokens();
    if (tokens < 1) {
      emit({ status: "rate-limited" });
      clearThrottle();
      throttleTimer = setTimer(() => {
        throttleTimer = null;
        run();
      }, 600);
      return;
    }
    tokens -= 1;

    const input = pendingInput;
    const key = pendingFingerprint;
    pendingInput = null;
    pendingFingerprint = null;
    lastStartedAt = now();
    lastFingerprint = key;
    inflight?.abort();
    const controller = new AbortController();
    inflight = controller;
    emit({ status: "loading", error: null });
    void options
      .request(input, controller.signal)
      .then((data) => {
        if (disposed || controller.signal.aborted) return;
        emit({ status: "ready", data, error: null, rateLimitedUntil: null });
      })
      .catch((error: unknown) => {
        if (disposed || controller.signal.aborted) return;
        const pauseMs = rateLimitPauseMs(error);
        if (pauseMs !== null) {
          emit({
            status: "rate-limited",
            error: isAppError(error) ? error : null,
            rateLimitedUntil: now() + pauseMs,
          });
          return;
        }
        emit({
          status: "error",
          error: isAppError(error) ? error : null,
        });
      })
      .finally(() => {
        if (inflight === controller) inflight = null;
      });
  };

  const flush = (): void => {
    debounceTimer = null;
    run();
  };

  return {
    schedule(input) {
      if (disposed) return;
      const key = fingerprint(input);
      // 输入与最近一次已发起请求相同：不需要重复请求（编辑来回改动时省调用）。
      // idle 例外：cancel（离线/关闭）后恢复同一输入必须重发，不能停在假加载状态。
      if (
        key === lastFingerprint &&
        pendingInput === null &&
        state.status !== "error" &&
        state.status !== "idle"
      ) {
        return;
      }
      pendingInput = input;
      pendingFingerprint = key;
      emit({ status: state.status === "loading" ? "loading" : "debouncing" });
      clearDebounce();
      debounceTimer = setTimer(flush, debounceMs);
    },
    retry() {
      if (disposed) return;
      if (lastFingerprint !== null && pendingInput === null) {
        pendingInput = JSON.parse(lastFingerprint) as LabelPreviewRequest;
        pendingFingerprint = lastFingerprint;
      }
      clearThrottle();
      run();
    },
    cancel() {
      clearDebounce();
      clearThrottle();
      inflight?.abort();
      inflight = null;
      pendingInput = null;
      pendingFingerprint = null;
      // 清掉去重指纹：取消后同一输入需能重新调度（离线→在线/重开 Sheet）。
      lastFingerprint = null;
      if (state.status !== "ready") emit({ status: "idle" });
    },
    dispose() {
      disposed = true;
      clearDebounce();
      clearThrottle();
      inflight?.abort();
      inflight = null;
    },
    getState() {
      return state;
    },
  };
}
