/// <reference types="node" />
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { describe, expect, it } from "vitest";

import { readTokenCss } from "../../styles/token-source";

/**
 * 认证/PWA 布局静态门禁。
 *
 * 这些约束无法在 Node DOM 环境里真实渲染 iOS 安全区，用 CSS 源文本回归：
 * - 认证页使用 ScreenScaffold auth 变体，安全区由脚手架第 1/6 行唯一消费；
 * - 页面 CSS 不再直接读 env(safe-area-inset-*)；
 * - 主操作区限宽，PC 上不会横跨整屏。
 */
function readCss(relativePath: string): string {
  return readFileSync(resolve(import.meta.dirname, "../..", relativePath), "utf8");
}

describe("onboarding / auth 底部安全区", () => {
  it("认证页不再自消费安全区，交给脚手架安全区行", () => {
    const onboardingCss = readCss("features/auth/auth.css");
    const authCss = readCss("features/auth/auth.css");
    expect(onboardingCss).not.toContain("env(safe-area-inset");
    expect(authCss).not.toContain("env(safe-area-inset");
    expect(onboardingCss).toMatch(/\.onboarding\s*\{[^}]*display:\s*flex/s);
    expect(authCss).toMatch(/\.auth__bottom\s*\{[^}]*padding-bottom:\s*var\(--sp-4\)/s);
    expect(readTokenCss()).toContain("--screen-safe-bottom");
  });

  it("认证内容列限宽：PC 上主按钮不铺满整屏", () => {
    const authCss = readCss("features/auth/auth.css");
    const authLayout = readFileSync(
      resolve(import.meta.dirname, "components/AuthLayout.tsx"),
      "utf8",
    );
    expect(authLayout).toContain('measure="read"');
    expect(authCss).toMatch(/\.auth\s*\{[^}]*--auth-measure:\s*420px/s);
    expect(authCss).toMatch(/\.auth__bottom\s*\{[^}]*max-width:\s*var\(--auth-measure\)/s);
    expect(authCss).toMatch(/\.auth-form\s*\{[^}]*max-width:\s*var\(--auth-measure\)/s);
  });

  it("欢迎页竖排入口有定义，避免三个按钮挤在一行", () => {
    expect(readCss("features/auth/auth.css")).toMatch(
      /\.auth-links--vertical\s*\{[^}]*flex-direction:\s*column/s,
    );
  });
});

describe("独立 Web App 视口高度", () => {
  it("高度链唯一来源：html 高度 = --app-h（dvh），运行期用实测可见高度覆盖", () => {
    // base.css 只做 100% 传递，不再声明第二套 vh/dvh 高度。
    const baseCss = readCss("styles/base.css");
    expect(baseCss).not.toMatch(/height:\s*max\(/);
    expect(baseCss).not.toMatch(/min-height:\s*100dvh/);
    expect(readCss("styles/layout-invariants.css")).toContain("height: var(--app-h)");
    expect(readTokenCss()).toContain("@supports (height: 100dvh)");
    const anchor = readFileSync(
      resolve(import.meta.dirname, "../../app/providers/viewport-anchor.ts"),
      "utf8",
    );
    expect(anchor).toContain('setProperty("--app-h"');
  });

  it("生产壳层 .app--standalone 跟随 #root 高度铺满，不用 100vw", () => {
    // 壳层装配规则归 app-shell.css（与 .app--standalone 的覆盖同文件，保持双类特异度）。
    const shellCss = readCss("app/styles/app-shell.css");
    expect(shellCss).toMatch(/\.app\.app--standalone\s*\{[^}]*width:\s*100%;[^}]*height:\s*100%/s);
    expect(shellCss).not.toMatch(/\.app\.app--standalone\s*\{[^}]*100vw/s);
  });

  it("不取 vh/dvh 较大值：iOS 主屏 100vh 可能大于可视高度，取大值会把底部 chrome 裁出屏幕", () => {
    expect(readCss("styles/base.css")).not.toMatch(/max\(100vh, 100dvh\)/);
    expect(readTokenCss()).not.toContain("max(100vh, 100dvh)");
  });
});
