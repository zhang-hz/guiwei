import type { ReactNode } from "react";
import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";

import { PlatformProvider } from "../../platform/PlatformContext";
import { SessionProvider } from "../providers/SessionProvider";
import { DeviceShell } from "./DeviceShell";
import {
  resolveChromeContent,
  resolveChromeSurface,
  resolveRouteSurface,
  resolveScreenSurface,
  resolveShellSurfaces,
  usesScaffoldLayout,
} from "./shell-surface";

function renderShell(node: ReactNode, kind: "iphone" | "ipad-portrait" | "desktop") {
  return renderToStaticMarkup(
    <MemoryRouter>
      <PlatformProvider kind={kind}>
        <SessionProvider>{node}</SessionProvider>
      </PlatformProvider>
    </MemoryRouter>,
  );
}

describe("壳层导航表面决策", () => {
  it("手机 Tab 页：底部 TabBar；推入页与认证页无导航表面", () => {
    const base = { device: "iphone" as const, showAddFab: false, canAdd: true };
    expect(resolveShellSurfaces({ ...base, isTab: true, isAuth: false })).toMatchObject({
      phoneTabBar: true,
      sidebar: false,
      addFab: false,
    });
    expect(resolveShellSurfaces({ ...base, isTab: false, isAuth: false })).toMatchObject({
      phoneTabBar: false,
      tabletTopBar: false,
      sidebar: false,
    });
    expect(
      resolveShellSurfaces({ ...base, isTab: false, isAuth: true, showAddFab: true }),
    ).toMatchObject({ phoneTabBar: false, sidebar: false, addFab: false });
  });

  it("iPad 竖屏：顶部标签栏；iPad 横屏/PC：持久侧栏", () => {
    expect(
      resolveShellSurfaces({
        device: "ipad-portrait",
        isTab: true,
        isAuth: false,
        showAddFab: false,
        canAdd: true,
      }),
    ).toMatchObject({ tabletTopBar: true, sidebar: false });
    for (const device of ["ipad-landscape", "desktop"] as const) {
      const plan = resolveShellSurfaces({
        device,
        isTab: true,
        isAuth: false,
        showAddFab: false,
        canAdd: true,
      });
      expect(plan.sidebar).toBe(true);
      expect(plan.tabletTopBar).toBe(false);
      expect(plan.phoneTabBar).toBe(false);
    }
  });

  it("添加入口只在手机首页且角色可写时出现", () => {
    const base = {
      device: "iphone" as const,
      isTab: true,
      isAuth: false,
      canAdd: true,
    };
    expect(resolveShellSurfaces({ ...base, showAddFab: true }).addFab).toBe(true);
    expect(resolveShellSurfaces({ ...base, showAddFab: false }).addFab).toBe(false);
    expect(resolveShellSurfaces({ ...base, showAddFab: true, canAdd: false }).addFab).toBe(
      false,
    );
  });
});

describe("DeviceShell 结构", () => {
  it("背景只有一层 .app-bg，不渲染独立氛围/模糊层", () => {
    const html = renderShell(
      <DeviceShell
        device="iphone"
        onPreviewDeviceChange={() => undefined}
        isTab
        isAuth={false}
        showAddFab={false}
      >
        <div>内容</div>
      </DeviceShell>,
      "iphone",
    );
    // 顶部“额外一层模糊”的老载体是 .app-glow（filter: blur(10px) 的氛围层）；
    // 壳层只允许一个背景层，避免同一渐变/氛围被重复绘制或在页面切换时忽隐忽现。
    expect(html).not.toContain("app-glow");
    expect(html.match(/class="app-bg"/gu) ?? []).toHaveLength(1);
  });

  it("手机 Tab 页渲染底部主导航，且不渲染侧栏", () => {
    const html = renderShell(
      <DeviceShell
        device="iphone"
        onPreviewDeviceChange={() => undefined}
        isTab
        isAuth={false}
        showAddFab={false}
      >
        <div>内容</div>
      </DeviceShell>,
      "iphone",
    );
    expect(html).toContain('aria-label="主导航"');
    expect(html).toContain("tabbar");
    expect(html).not.toContain("app-sidebar");
  });

  it("推入页隐藏底部 TabBar（显式返回由页面 NavBar 提供）", () => {
    const html = renderShell(
      <DeviceShell
        device="iphone"
        onPreviewDeviceChange={() => undefined}
        isTab={false}
        isAuth={false}
        showAddFab={false}
      >
        <div>内容</div>
      </DeviceShell>,
      "iphone",
    );
    expect(html).not.toContain("tabbar");
  });

  it("手机首页壳层输出浮动 chrome 策略与内容形态（角色未知时隐藏写入口）", () => {
    const html = renderShell(
      <DeviceShell
        device="iphone"
        onPreviewDeviceChange={() => undefined}
        isTab
        isAuth={false}
        showAddFab
      >
        <div>内容</div>
      </DeviceShell>,
      "iphone",
    );
    expect(html).toContain('data-chrome="float"');
    // 静态渲染没有会话角色：按「角色未知」隐藏写入口，只保留 TabBar。
    expect(html).toContain('data-chrome-content="tabbar"');
    expect(html).not.toContain("shell-fab");
    expect(html).toContain("app-chrome");
    // 壳层状态属性始终显式输出，框架 CSS 只读这些属性，不再用 :has() 反推。
    expect(html).toContain('data-surface="paper"');
    expect(html).toContain('data-sheet-open="0"');
    expect(html).toContain('data-chrome-state="visible"');
    expect(html).toContain('data-fab-state="visible"');
  });

  it("认证页不渲染 Tab/侧栏（REQ-0964）", () => {
    const html = renderShell(
      <DeviceShell
        device="desktop"
        onPreviewDeviceChange={() => undefined}
        isTab={false}
        isAuth
        showAddFab
      >
        <div>登录</div>
      </DeviceShell>,
      "desktop",
    );
    expect(html).not.toContain("app-sidebar");
    expect(html).not.toContain("tabbar");
    expect(html).not.toContain("shell-fab");
  });

  it("PC 应用渲染侧栏与宽屏类，壳层暴露 data-device", () => {
    const html = renderShell(
      <DeviceShell
        device="desktop"
        onPreviewDeviceChange={() => undefined}
        isTab
        isAuth={false}
        showAddFab={false}
      >
        <div>内容</div>
      </DeviceShell>,
      "desktop",
    );
    expect(html).not.toContain("app--wide");
    expect(html).not.toContain("data-wide");
    expect(html).toContain("app--desktop");
    expect(html).toContain('data-device="desktop"');
    expect(html).toContain("app-sidebar");
    expect(html).toContain('data-sidebar="1"');
  });
});

describe("新壳层迁移边界", () => {
  it("只有登记的试点路由使用脚手架壳层", () => {
    for (const path of [
      "/",
      "/spaces",
      "/find",
      "/family",
      "/family/settings",
      "/onboarding",
      "/join/token-123",
      "/rooms",
      "/new-cabinet",
      "/import",
      "/add",
      "/items/item-1",
      "/cabinets/cab-1",
      "/notifications",
      "/inbox",
      "/trash",
      "/scan",
      "/install",
    ]) {
      expect(usesScaffoldLayout(path)).toBe(true);
    }
    // 管理台是同一 SPA 内设备壳之外的独立入口路由，不参与设备壳脚手架登记。
    for (const path of ["/unknown", "/admin", "/manage"]) {
      expect(usesScaffoldLayout(path)).toBe(false);
    }
  });

  it("底部 chrome 只在手机 Tab 页浮动出现，认证/推入页为 none", () => {
    const phoneTab = resolveShellSurfaces({
      device: "iphone",
      isTab: true,
      isAuth: false,
      showAddFab: false,
      canAdd: true,
    });
    expect(resolveChromeSurface(phoneTab, true)).toBe("float");
    expect(resolveChromeContent(phoneTab, true)).toBe("tabbar");
    expect(resolveChromeSurface(phoneTab, false)).toBe("none");
    expect(resolveChromeContent(phoneTab, false)).toBe("none");

    const home = resolveShellSurfaces({
      device: "iphone",
      isTab: true,
      isAuth: false,
      showAddFab: true,
      canAdd: true,
    });
    expect(resolveChromeSurface(home, true)).toBe("float");
    expect(resolveChromeContent(home, true)).toBe("tabbar-fab");

    const auth = resolveShellSurfaces({
      device: "iphone",
      isTab: false,
      isAuth: true,
      showAddFab: false,
      canAdd: true,
    });
    expect(resolveChromeSurface(auth, true)).toBe("none");
    expect(resolveChromeContent(auth, true)).toBe("none");
  });

  it("PC 认证页没有侧栏时，主体网格只保留内容列", () => {
    const html = renderShell(
      <DeviceShell
        device="desktop"
        onPreviewDeviceChange={() => undefined}
        isTab={false}
        isAuth
        showAddFab={false}
      >
        <div>登录</div>
      </DeviceShell>,
      "desktop",
    );
    expect(html).toContain('data-sidebar="0"');
  });
});


describe("屏幕表面基调解析", () => {
  it("深色取景路由在页面渲染前就登记为 scan，其余路由是纸面", () => {
    expect(resolveRouteSurface("/scan")).toBe("scan");
    // /scan/code 是纸面页 + 深色取景卡，不能整壳切深色。
    expect(resolveRouteSurface("/scan/code")).toBe("paper");
    expect(resolveRouteSurface("/")).toBe("paper");
    expect(resolveRouteSurface("/find")).toBe("paper");
  });

  it("页面声明优先于路由登记；未声明时回落到路由登记", () => {
    expect(resolveScreenSurface("/scan", "paper")).toBe("scan");
    expect(resolveScreenSurface("/add", "camera")).toBe("camera");
    // 路由登记是深色表面时，页面若主动声明相机表面仍以页面为准（两处都是深色取景）。
    expect(resolveScreenSurface("/scan", "camera")).toBe("camera");
  });

  it("扫描路由在服务端渲染时即输出 data-surface=scan，不依赖页面挂载", () => {
    const html = renderToStaticMarkup(
      <MemoryRouter initialEntries={["/scan"]}>
        <PlatformProvider kind="iphone">
          <SessionProvider>
            <DeviceShell
              device="iphone"
              onPreviewDeviceChange={() => undefined}
              isTab={false}
              isAuth={false}
              showAddFab={false}
            >
              <div>取景</div>
            </DeviceShell>
          </SessionProvider>
        </PlatformProvider>
      </MemoryRouter>,
    );
    expect(html).toContain('data-surface="scan"');
  });
});
