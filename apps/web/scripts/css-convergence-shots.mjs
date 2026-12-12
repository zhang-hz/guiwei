/**
 * CSS 架构收敛的前后视觉证据采集（隔离 WebKit）。
 *
 * 用法：
 *   node scripts/css-convergence-shots.mjs --phase=before
 *   node scripts/css-convergence-shots.mjs --phase=after
 *
 * 覆盖 Home / Family 在 iPhone 390×844、iPad 竖屏 834×1194、PC 1440×900 的首屏与滚动到底。
 * headless WebKit 不提供真实 env()，因此显式注入安全区，让 TabBar / 底部操作带与真机同口径。
 * 产出 PNG + metrics.json；metrics 记录关键区块的几何与计算样式，用于「视觉不变」的机械对照。
 */
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";

import { launchIsolatedBrowser } from "./isolated-browser.mjs";

const BASE = process.env.CSS_SHOT_BASE ?? "http://127.0.0.1:5177";
const PHASE = (process.argv.find((arg) => arg.startsWith("--phase=")) ?? "--phase=after").slice(
  "--phase=".length,
);
if (PHASE !== "before" && PHASE !== "after") {
  throw new Error(`--phase 只接受 before/after，收到 ${PHASE}`);
}
const OUT = path.resolve(import.meta.dirname, "../../../docs/progress/shots/css-convergence", PHASE);

const DEVICES = {
  iphone: {
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
    device: "iphone",
    safe: { top: "47px", bottom: "34px" },
  },
  ipad: {
    viewport: { width: 834, height: 1194 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
    device: "ipad-portrait",
    safe: { top: "24px", bottom: "20px" },
  },
  pc: {
    viewport: { width: 1440, height: 900 },
    deviceScaleFactor: 1,
    isMobile: false,
    hasTouch: false,
    device: "desktop",
    safe: { top: "0px", bottom: "0px" },
  },
};

const PAGES = [
  { key: "home", route: "/" },
  { key: "family", route: "/family" },
];

/** 用于前后对照的稳定锚点：区块存在即视为页面结构未变。 */
const ANCHORS = [
  ".home-head",
  ".home-tools",
  ".home-inbox",
  ".home-dash",
  ".dash-block--recent",
  ".dash-block--rooms",
  ".home-bottom",
  ".dash-block--quick",
  ".dash-block--stock",
  ".dash-block--stats",
  ".family-page-head",
  ".family-overview",
  ".family-layout",
  ".family-about",
];

const browser = await launchIsolatedBrowser();
const metrics = [];
const errors = [];

async function settle(page, delay = 1200) {
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(delay);
}

async function collect(page, spec) {
  return page.evaluate(
    ({ anchors, device }) => {
      const round = (value) => Math.round(value * 10) / 10;
      const describe = (element) => {
        if (!element) return null;
        const rect = element.getBoundingClientRect();
        const style = getComputedStyle(element);
        return {
          rect: {
            top: round(rect.top),
            left: round(rect.left),
            width: round(rect.width),
            height: round(rect.height),
            bottom: round(rect.bottom),
          },
          display: style.display,
          padding: style.padding,
          gap: style.gap,
          gridTemplateColumns: style.gridTemplateColumns,
          font: style.font,
          color: style.color,
          background: style.backgroundColor,
          borderRadius: style.borderRadius,
          boxShadow: style.boxShadow,
        };
      };
      const nodes = Object.fromEntries(anchors.map((selector) => [selector, describe(document.querySelector(selector))]));
      const screen = document.querySelector(".screen__body[data-scroll-root]");
      return {
        device,
        path: location.pathname,
        anchors: nodes,
        scroll: screen
          ? {
              clientHeight: screen.clientHeight,
              scrollHeight: screen.scrollHeight,
              scrollTop: screen.scrollTop,
            }
          : null,
        tabbar: describe(document.querySelector(".tabbar")),
        tabletTabbar: describe(document.querySelector(".tablet-tabbar")),
        sidebar: describe(document.querySelector(".app-sidebar")),
        pageColumn: describe(document.querySelector(".page-column")),
      };
    },
    { anchors: ANCHORS, device: spec.device },
  );
}

for (const deviceKey of Object.keys(DEVICES)) {
  const device = DEVICES[deviceKey];
  for (const pageSpec of PAGES) {
    const name = `${deviceKey}-${pageSpec.key}`;
    const context = await browser.newContext({
      viewport: device.viewport,
      deviceScaleFactor: device.deviceScaleFactor,
      isMobile: device.isMobile,
      hasTouch: device.hasTouch,
      reducedMotion: "reduce",
      colorScheme: "light",
    });
    const page = await context.newPage();
    page.on("pageerror", (error) => errors.push(`[${name}] ${error.message}`));
    try {
      const url = `${BASE}${pageSpec.route}?still=1&mood=porcelain&device=${device.device}`;
      await page.goto(url, { waitUntil: "networkidle", timeout: 60_000 });
      await page.waitForSelector("[data-scaffold]", { timeout: 20_000 });
      await page.evaluate(({ top, bottom }) => {
        const app = document.querySelector(".app");
        if (!app) return;
        app.style.setProperty("--safe-top", top);
        app.style.setProperty("--safe-bottom", bottom);
      }, device.safe);
      await settle(page);
      await mkdir(OUT, { recursive: true });
      await page.screenshot({ path: path.join(OUT, `${name}.png`) });

      const top = await collect(page, { device: deviceKey });
      const screen = page.locator(".screen__body[data-scroll-root]").first();
      await screen.evaluate((element) => {
        element.scrollTo({ top: element.scrollHeight, behavior: "instant" });
      });
      await page.waitForTimeout(700);
      await page.screenshot({ path: path.join(OUT, `${name}-bottom.png`) });
      const bottom = await collect(page, { device: deviceKey });

      metrics.push({ name, ...top, bottomScroll: bottom.scroll });
      console.log("shot", name);
    } catch (error) {
      errors.push(`[${name}] ${error instanceof Error ? error.message : String(error)}`);
      console.error("failed", name, error instanceof Error ? error.message : error);
    } finally {
      await context.close();
    }
  }
}

await browser.close();
await mkdir(OUT, { recursive: true });
await writeFile(
  path.join(OUT, "metrics.json"),
  `${JSON.stringify({ generatedAt: new Date().toISOString(), phase: PHASE, metrics, errors }, null, 2)}\n`,
  "utf8",
);
console.log(`wrote ${path.join(OUT, "metrics.json")}`);
if (errors.length > 0) process.exitCode = 1;
