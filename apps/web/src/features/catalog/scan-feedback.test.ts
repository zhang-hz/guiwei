import { afterEach, describe, expect, it, vi } from "vitest";

import { notifyBarcodeRecognized } from "./scan-feedback";

const originalVibrate = Object.getOwnPropertyDescriptor(navigator, "vibrate");

afterEach(() => {
  if (originalVibrate) Object.defineProperty(navigator, "vibrate", originalVibrate);
  else Reflect.deleteProperty(navigator, "vibrate");
});

describe("扫码成功反馈", () => {
  it("支持震动时震动 35ms；没有 AudioContext 时静默跳过提示音", () => {
    const vibrate = vi.fn(() => true);
    Object.defineProperty(navigator, "vibrate", { value: vibrate, configurable: true });
    expect(() => notifyBarcodeRecognized()).not.toThrow();
    expect(vibrate).toHaveBeenCalledWith(35);
  });

  it("设备不暴露震动时不抛错（iOS Safari 路径）", () => {
    Reflect.deleteProperty(navigator, "vibrate");
    expect(() => notifyBarcodeRecognized()).not.toThrow();
  });
});
