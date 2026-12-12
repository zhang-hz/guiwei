import { afterEach, describe, expect, it, vi } from "vitest";

import {
  createBarcodeDedupe,
  createScanLoop,
  shouldAcceptBarcode,
} from "./scan-loop";

afterEach(() => {
  vi.useRealTimers();
});

describe("扫码循环", () => {
  it("按间隔节流；上一帧未完成时跳过本轮", async () => {
    vi.useFakeTimers();
    let resolveScan!: (value: string | null) => void;
    const scanOnce = vi.fn(
      () =>
        new Promise<string | null>((resolve) => {
          resolveScan = resolve;
        }),
    );
    const loop = createScanLoop({ scanOnce, onDetected: vi.fn(), intervalMs: 200 });
    loop.start();
    expect(scanOnce).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(200);
    expect(scanOnce).toHaveBeenCalledTimes(1);

    // 解码未结束时继续触发定时器：不能堆积第二帧。
    await vi.advanceTimersByTimeAsync(600);
    expect(scanOnce).toHaveBeenCalledTimes(1);

    resolveScan(null);
    await Promise.resolve();
    await vi.advanceTimersByTimeAsync(200);
    expect(scanOnce).toHaveBeenCalledTimes(2);
    loop.stop();
  });

  it("识别成功只回调一次并立即停止循环", async () => {
    vi.useFakeTimers();
    const scanOnce = vi.fn(async () => "6901028089296");
    const onDetected = vi.fn();
    const loop = createScanLoop({ scanOnce, onDetected, intervalMs: 220 });
    loop.start();

    await vi.advanceTimersByTimeAsync(220);
    await Promise.resolve();
    await Promise.resolve();
    expect(onDetected).toHaveBeenCalledTimes(1);
    expect(onDetected).toHaveBeenCalledWith("6901028089296");
    expect(loop.running).toBe(false);

    await vi.advanceTimersByTimeAsync(2000);
    expect(scanOnce).toHaveBeenCalledTimes(1);
  });

  it("单帧解码失败不终止循环，下一帧仍可成功", async () => {
    vi.useFakeTimers();
    const scanOnce = vi
      .fn()
      .mockRejectedValueOnce(new Error("blur"))
      .mockResolvedValueOnce("6901028089296");
    const onDetected = vi.fn();
    const loop = createScanLoop({ scanOnce, onDetected, intervalMs: 100 });
    loop.start();

    await vi.advanceTimersByTimeAsync(100);
    await Promise.resolve();
    await Promise.resolve();
    expect(onDetected).not.toHaveBeenCalled();
    expect(loop.running).toBe(true);

    await vi.advanceTimersByTimeAsync(100);
    await Promise.resolve();
    await Promise.resolve();
    expect(onDetected).toHaveBeenCalledTimes(1);
    expect(loop.running).toBe(false);
  });

  it("停止后即使在途扫描返回也不再回调", async () => {
    vi.useFakeTimers();
    let resolveScan!: (value: string | null) => void;
    const scanOnce = vi.fn(
      () =>
        new Promise<string | null>((resolve) => {
          resolveScan = resolve;
        }),
    );
    const onDetected = vi.fn();
    const loop = createScanLoop({ scanOnce, onDetected, intervalMs: 100 });
    loop.start();
    await vi.advanceTimersByTimeAsync(100);
    loop.stop();
    resolveScan("6901028089296");
    await Promise.resolve();
    await Promise.resolve();
    expect(onDetected).not.toHaveBeenCalled();
  });
});

describe("扫码去重", () => {
  it("同一码在窗口内只接受一次，窗口外/不同码可再次接受", () => {
    expect(shouldAcceptBarcode(null, "6901028089296", 0, 1500)).toBe(true);
    expect(
      shouldAcceptBarcode({ code: "6901028089296", at: 0 }, "6901028089296", 1499, 1500),
    ).toBe(false);
    expect(
      shouldAcceptBarcode({ code: "6901028089296", at: 0 }, "6901028089296", 1500, 1500),
    ).toBe(true);
    expect(shouldAcceptBarcode({ code: "6901028089296", at: 0 }, "12345678", 10, 1500)).toBe(
      true,
    );
  });

  it("去重器按内容与时钟工作，reset 后重新接受", () => {
    let now = 1000;
    const dedupe = createBarcodeDedupe(500, () => now);
    expect(dedupe.accept("code-a")).toBe(true);
    expect(dedupe.accept("code-a")).toBe(false);
    expect(dedupe.accept("code-b")).toBe(true);
    now = 1600;
    expect(dedupe.accept("code-a")).toBe(true);
    dedupe.reset();
    expect(dedupe.accept("code-a")).toBe(true);
  });
});
