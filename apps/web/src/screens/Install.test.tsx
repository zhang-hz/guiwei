import { afterEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";

import {
  resolveInstalledDisplay,
  type InstalledDisplayWindow,
} from "../platform/device";
import { PlatformProvider } from "../platform/PlatformContext";
import { InstallScreen } from "./Install";

/** 构造只带安装态信号的 fake window；测试不触网、不读真实浏览器。 */
function fakeWindow(options: {
  standalone?: boolean;
  navigatorStandalone?: boolean;
  userAgent?: string;
}): InstalledDisplayWindow {
  return {
    matchMedia: (query: string) => ({
      matches: query.includes("display-mode: standalone") && options.standalone === true,
    }),
    navigator: {
      standalone: options.navigatorStandalone === true,
      userAgent: options.userAgent,
    },
  } as unknown as InstalledDisplayWindow;
}

function renderInstall(): string {
  // 返回按钮走 `usePlatformBack`（平台感知返回），因此需要平台上下文；
  // 安装页是共享页面，用手机档挂载即可（不回退设备框）。
  return renderToStaticMarkup(
    <PlatformProvider kind="iphone">
      <MemoryRouter initialEntries={["/install"]}>
        <InstallScreen />
      </MemoryRouter>
    </PlatformProvider>,
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("已安装态判定（display-mode / iOS standalone）", () => {
  it("匹配 display-mode: standalone 视为已安装", () => {
    expect(resolveInstalledDisplay(fakeWindow({ standalone: true }))).toBe("display-mode");
  });

  it("iOS navigator.standalone=true 视为已安装", () => {
    expect(resolveInstalledDisplay(fakeWindow({ navigatorStandalone: true }))).toBe(
      "navigator-standalone",
    );
  });

  it("两个信号都没有时视为未安装", () => {
    expect(resolveInstalledDisplay(fakeWindow({}))).toBe("none");
    expect(resolveInstalledDisplay(null)).toBe("none");
  });

  it("matchMedia 抛错时仍回退到 iOS 信号", () => {
    const windowLike: InstalledDisplayWindow = {
      matchMedia: () => {
        throw new Error("unsupported");
      },
      navigator: { standalone: true },
    };
    expect(resolveInstalledDisplay(windowLike)).toBe("navigator-standalone");
  });
});

describe("安装页已安装态", () => {
  it("使用 pushed 脚手架，主操作由固定操作行承载", () => {
    vi.stubGlobal("window", fakeWindow({}));
    const html = renderInstall();
    expect(html).toContain('data-scaffold="pushed"');
    expect(html).toContain('data-testid="install-screen"');
    expect(html).toContain('data-testid="install-cta"');
    expect(html).toContain('data-variant="pinned"');
    expect(html).toContain("安装到主屏幕");
    // 旧页面的 92px 顶部留白容器已移除，导航行由脚手架提供。
    expect(html).not.toContain("install-body");
  });

  it("matchMedia 命中 standalone 时显示「已添加到主屏幕」，不再展示安装步骤", () => {
    vi.stubGlobal("window", fakeWindow({ standalone: true }));
    const html = renderInstall();
    expect(html).toContain('data-testid="install-installed"');
    expect(html).toContain("已添加到主屏幕");
    expect(html).not.toContain("在 Safari 中打开本页");
    expect(html).toContain("继续使用");
  });

  it("iOS navigator.standalone=true 时同样显示已安装态", () => {
    vi.stubGlobal("window", fakeWindow({ navigatorStandalone: true }));
    const html = renderInstall();
    expect(html).toContain("已添加到主屏幕");
    expect(html).not.toContain("在 Safari 中打开本页");
  });

  it("按平台给出真实安装入口：iOS Safari / Android Chrome / 桌面浏览器", () => {
    vi.stubGlobal("window", fakeWindow({ userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Safari/604.1" }));
    let html = renderInstall();
    expect(html).toContain("用 Safari 打开本页");
    expect(html).toContain("选择「添加到主屏幕」");

    vi.stubGlobal("window", fakeWindow({ userAgent: "Mozilla/5.0 (Linux; Android 15; Pixel 9) Chrome/130 Mobile Safari/537.36" }));
    html = renderInstall();
    expect(html).toContain("用 Chrome 打开本页");
    expect(html).toContain("安装应用");

    vi.stubGlobal("window", fakeWindow({ userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/130 Safari/537.36" }));
    html = renderInstall();
    expect(html).toContain("点地址栏右侧的安装图标");
    expect(html).not.toContain("用 Safari 打开本页");
  });

  it("未安装时保留 Safari 三步安装引导", () => {
    vi.stubGlobal("window", fakeWindow({}));
    const html = renderInstall();
    expect(html).not.toContain('data-testid="install-installed"');
    expect(html).toContain("打开浏览器菜单");
    expect(html).toContain("稍后再说");
  });
});
