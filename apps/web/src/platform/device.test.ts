import { describe, expect, it } from "vitest";

import deviceSource from "./device.ts?raw";
import {
  detectDefaultDevice,
  detectTabletKind,
  deviceKindFromParam,
  profileForDevice,
  resolveInitialDevice,
  resolveInstalledDisplay,
  type DeviceDetectWindow,
} from "./device";

/** 构造设备判定所需的最小窗口；matchMedia 只区分触屏与独立应用两个查询。 */
function fakeWindow(
  width: number,
  height: number,
  options: { coarse?: boolean; standalone?: boolean } = {},
): DeviceDetectWindow {
  return {
    innerWidth: width,
    innerHeight: height,
    matchMedia: (query) => ({
      matches: query.includes("coarse")
        ? options.coarse === true
        : query.includes("standalone")
          ? options.standalone === true
          : false,
    }),
  };
}

describe("设备档判定（600/700/1099/1100 断点与指针能力）", () => {
  it.each([
    [699, 844, true, "iphone"],
    [700, 844, true, "ipad-portrait"],
    [1099, 900, false, "iphone"],
    [1100, 900, false, "desktop"],
  ] as const)("宽 %ippx（触屏=%s）→ %s", (width, height, coarse, expected) => {
    expect(detectDefaultDevice(fakeWindow(width, height, { coarse }))).toBe(expected);
  });

  it("触屏平板按宽高比区分横竖屏，边界 700 起进入平板档", () => {
    expect(detectDefaultDevice(fakeWindow(1024, 768, { coarse: true }))).toBe("ipad-landscape");
    expect(detectDefaultDevice(fakeWindow(768, 1024, { coarse: true }))).toBe("ipad-portrait");
    expect(detectDefaultDevice(fakeWindow(699, 1024, { coarse: true }))).toBe("iphone");
  });

  it("已安装主屏应用即使无粗指针也按平板判定", () => {
    expect(detectDefaultDevice(fakeWindow(834, 1112, { standalone: true }))).toBe(
      "ipad-portrait",
    );
    expect(detectTabletKind(fakeWindow(1112, 834, { standalone: true }))).toBe("ipad-landscape");
  });

  it("窄屏精细指针不误判为桌面：桌面档要求 ≥1100", () => {
    expect(detectDefaultDevice(fakeWindow(900, 1000))).toBe("iphone");
    expect(detectDefaultDevice(fakeWindow(1280, 800))).toBe("desktop");
  });

  it("matchMedia 缺失或抛错时按未匹配处理，不抛异常", () => {
    const noMedia: DeviceDetectWindow = { innerWidth: 1200, innerHeight: 800 };
    expect(detectDefaultDevice(noMedia)).toBe("desktop");
    const throwing: DeviceDetectWindow = {
      innerWidth: 800,
      innerHeight: 1000,
      matchMedia: () => {
        throw new Error("matchMedia unavailable");
      },
    };
    expect(detectDefaultDevice(throwing)).toBe("iphone");
    expect(detectTabletKind(throwing)).toBeNull();
  });

  it("无窗口环境（SSR/测试）回退手机档", () => {
    expect(detectDefaultDevice(null)).toBe("iphone");
    expect(detectTabletKind(null)).toBeNull();
  });
});

describe("?device= 参数解析", () => {
  it("四个显式设备档原样返回", () => {
    expect(deviceKindFromParam("iphone")).toBe("iphone");
    expect(deviceKindFromParam("ipad-landscape")).toBe("ipad-landscape");
    expect(deviceKindFromParam("ipad-portrait")).toBe("ipad-portrait");
    expect(deviceKindFromParam("desktop")).toBe("desktop");
  });

  it("历史链接 device=ipad 兼容为横屏，未知值不锁死壳层", () => {
    expect(deviceKindFromParam("ipad")).toBe("ipad-landscape");
    expect(deviceKindFromParam("watch")).toBeNull();
    expect(deviceKindFromParam(null)).toBeNull();
  });
});

describe("启动设备档优先级", () => {
  it("?device= 优先于会话记忆", () => {
    expect(resolveInitialDevice("?device=ipad-portrait", "desktop")).toEqual({
      kind: "ipad-portrait",
      pinned: true,
    });
  });

  it("无参数时使用会话记忆并标记为显式固定", () => {
    expect(resolveInitialDevice("", "iphone")).toEqual({ kind: "iphone", pinned: true });
  });

  it("既无参数也无记忆时回退真实设备推断（无窗口环境为手机）", () => {
    expect(resolveInitialDevice("", null)).toEqual({ kind: "iphone", pinned: false });
  });

  it("非法参数不覆盖会话记忆", () => {
    expect(resolveInitialDevice("?device=console", "ipad-landscape")).toEqual({
      kind: "ipad-landscape",
      pinned: true,
    });
  });
});

describe("平台层边界（REQ-0996）", () => {
  it("设备判定不依赖 React 或数据层：只影响壳层与布局，不改变数据契约", () => {
    expect(deviceSource).not.toMatch(/from ["']react/);
    expect(deviceSource).not.toMatch(/from ["'][^"']*\/data\//);
    expect(deviceSource).not.toMatch(/fetch\(/);
  });
});

describe("设备档 → 端形态", () => {
  it.each([
    ["iphone", "phone"],
    ["ipad-portrait", "tablet-portrait"],
    ["ipad-landscape", "tablet-landscape"],
    ["desktop", "desktop"],
  ] as const)("%s → %s", (kind, profile) => {
    expect(profileForDevice(kind)).toBe(profile);
  });
});

describe("独立应用（PWA）判定来源", () => {
  it("标准 display-mode 优先，其次 iOS navigator.standalone", () => {
    expect(
      resolveInstalledDisplay({
        matchMedia: () => ({ matches: true }),
        navigator: { standalone: false },
      }),
    ).toBe("display-mode");
    expect(
      resolveInstalledDisplay({
        matchMedia: () => ({ matches: false }),
        navigator: { standalone: true },
      }),
    ).toBe("navigator-standalone");
    expect(
      resolveInstalledDisplay({
        matchMedia: () => ({ matches: false }),
        navigator: { standalone: false },
      }),
    ).toBe("none");
  });

  it("读取抛错时按未安装处理，不阻断安装引导", () => {
    expect(
      resolveInstalledDisplay({
        matchMedia: () => {
          throw new Error("privacy mode");
        },
        navigator: {},
      }),
    ).toBe("none");
    expect(resolveInstalledDisplay(null)).toBe("none");
  });
});
