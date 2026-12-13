/**
 * 标签预览调度器测试：防抖、单在途、最小间隔、限流暂停与取消。
 *
 * 使用注入的时钟/计时器，不依赖真实时间与网络。
 */
import { describe, expect, it, vi } from "vitest";

import type { LabelPreviewResponse } from "@guiwei/shared";

import { AppError } from "../../data/http/app-error";
import { createPreviewScheduler, type PreviewState } from "./preview-scheduler";

/** 可手动推进的假时钟与计时器队列。 */
function createFakeClock() {
  let time = 0;
  let nextId = 1;
  const timers = new Map<number, { at: number; callback: () => void }>();
  return {
    now: () => time,
    setTimer: (callback: () => void, delayMs: number) => {
      const id = nextId++;
      timers.set(id, { at: time + delayMs, callback });
      return id;
    },
    clearTimer: (handle: unknown) => {
      timers.delete(handle as number);
    },
    /** 推进时间并执行到期计时器。 */
    advance(ms: number) {
      time += ms;
      for (const [id, timer] of [...timers.entries()]) {
        if (timer.at <= time) {
          timers.delete(id);
          timer.callback();
        }
      }
    },
    pending: () => timers.size,
  };
}

/** 预览响应夹具。 */
function previewFixture(key: string): LabelPreviewResponse {
  return {
    previewDataUrl: `data:image/png;base64,${key}`,
    warnings: [],
    widthDots: 320,
    heightDots: 240,
    qrBoxDots: 180,
    previewKey: key,
  };
}

describe("预览调度器", () => {
  it("连续输入只发起最后一次请求（300ms 防抖）", async () => {
    const clock = createFakeClock();
    const request = vi.fn(async (input: { templateId?: string }) =>
      previewFixture(input.templateId ?? "default"),
    );
    const states: PreviewState[] = [];
    const scheduler = createPreviewScheduler({
      request,
      onChange: (state) => states.push(state),
      now: clock.now,
      setTimer: clock.setTimer,
      clearTimer: clock.clearTimer,
    });
    scheduler.schedule({ templateId: "a" });
    clock.advance(100);
    scheduler.schedule({ templateId: "b" });
    clock.advance(299);
    expect(request).not.toHaveBeenCalled();
    clock.advance(1);
    await Promise.resolve();
    expect(request).toHaveBeenCalledTimes(1);
    expect(request.mock.calls[0]?.[0]).toEqual({ templateId: "b" });
    expect(states.at(-1)?.status).toBe("ready");
  });

  it("最小间隔内到达的请求排队执行，在途请求被中止", async () => {
    const clock = createFakeClock();
    const pending: { resolve?: (value: LabelPreviewResponse) => void } = {};
    const signals: AbortSignal[] = [];
    const request = vi.fn(
      (input: { templateId?: string }, signal: AbortSignal) =>
        new Promise<LabelPreviewResponse>((resolve) => {
          signals.push(signal);
          if (input.templateId === "first") pending.resolve = resolve;
          else resolve(previewFixture("second"));
        }),
    );
    const scheduler = createPreviewScheduler({
      request,
      onChange: () => undefined,
      now: clock.now,
      setTimer: clock.setTimer,
      clearTimer: clock.clearTimer,
    });
    scheduler.schedule({ templateId: "first" });
    clock.advance(300);
    expect(request).toHaveBeenCalledTimes(1);
    scheduler.schedule({ templateId: "second" });
    clock.advance(300);
    // 距上次发起不足 550ms：排队；不再满足防抖后由 throttle 计时器补发。
    expect(request).toHaveBeenCalledTimes(1);
    clock.advance(260);
    await Promise.resolve();
    expect(request).toHaveBeenCalledTimes(2);
    expect(signals[0]?.aborted).toBe(true);
    pending.resolve?.(previewFixture("first"));
  });

  it("429 时暂停并按 Retry-After 重试，状态为 rate-limited", async () => {
    const clock = createFakeClock();
    let calls = 0;
    const request = vi.fn(async () => {
      calls += 1;
      if (calls === 1) {
        throw new AppError({ code: "RATE_LIMITED", status: 429, title: "too many", retryAfter: 2 });
      }
      return previewFixture("ok");
    });
    const states: PreviewState[] = [];
    const scheduler = createPreviewScheduler({
      request,
      onChange: (state) => states.push(state),
      now: clock.now,
      setTimer: clock.setTimer,
      clearTimer: clock.clearTimer,
    });
    scheduler.schedule({ templateId: "a" });
    clock.advance(300);
    await Promise.resolve();
    await Promise.resolve();
    expect(states.at(-1)?.status).toBe("rate-limited");
    // 暂停截止 = 收到 429 的时刻（防抖 300ms 后）+ Retry-After 2s，而不是排程时刻。
    expect(states.at(-1)?.rateLimitedUntil).toBe(2300);

    scheduler.retry();
    clock.advance(2000);
    await Promise.resolve();
    await Promise.resolve();
    expect(states.at(-1)?.status).toBe("ready");
  });

  it("cancel 中止在途请求且 dispose 后不再回调", () => {
    const clock = createFakeClock();
    const signals: AbortSignal[] = [];
    const onChange = vi.fn();
    const scheduler = createPreviewScheduler({
      request: (_input, signal) => {
        signals.push(signal);
        return new Promise<LabelPreviewResponse>(() => undefined);
      },
      onChange,
      now: clock.now,
      setTimer: clock.setTimer,
      clearTimer: clock.clearTimer,
    });
    scheduler.schedule({ templateId: "a" });
    clock.advance(300);
    expect(signals).toHaveLength(1);
    scheduler.cancel();
    expect(signals[0]?.aborted).toBe(true);
    scheduler.schedule({ templateId: "b" });
    scheduler.dispose();
    clock.advance(300);
    expect(signals).toHaveLength(1);
  });

  it("cancel 后同一输入可重新调度（离线→在线/重开不假加载）", async () => {
    const clock = createFakeClock();
    let resolveFirst: ((value: LabelPreviewResponse) => void) | undefined;
    let calls = 0;
    const request = vi.fn((input: { templateId?: string }) => {
      void input;
      calls += 1;
      if (calls === 1) {
        return new Promise<LabelPreviewResponse>((resolve) => {
          resolveFirst = resolve;
        });
      }
      return Promise.resolve(previewFixture("recovered"));
    });
    const states: PreviewState[] = [];
    const scheduler = createPreviewScheduler({
      request,
      onChange: (state) => states.push(state),
      now: clock.now,
      setTimer: clock.setTimer,
      clearTimer: clock.clearTimer,
    });

    // 首轮在途 → cancel（离线/关闭）→ 回到在线后同一输入可重新发起。
    scheduler.schedule({ templateId: "a" });
    clock.advance(300);
    expect(request).toHaveBeenCalledTimes(1);
    scheduler.cancel();
    resolveFirst?.(previewFixture("first"));
    await Promise.resolve();
    await Promise.resolve();
    expect(request).toHaveBeenCalledTimes(1);

    scheduler.schedule({ templateId: "a" });
    // 防抖 300ms 后进入调度；距上次发起不足 550ms 最小间隔，需再等 250ms 才真正重发。
    clock.advance(300);
    clock.advance(250);
    await Promise.resolve();
    await Promise.resolve();
    expect(request).toHaveBeenCalledTimes(2);
    expect(request.mock.calls[1]?.[0]).toEqual({ templateId: "a" });
    expect(states.at(-1)?.status).toBe("ready");
  });
});
