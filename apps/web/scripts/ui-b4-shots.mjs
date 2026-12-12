/**
 * B4 页面手写原语收敛的 iPhone 截图证据。
 *
 * 用法：node apps/web/scripts/ui-b4-shots.mjs
 * 前置：dev server 跑在 http://127.0.0.1:5177（`pnpm --filter web dev`）。
 * 浏览器只通过 launchIsolatedBrowser() 启动；锁被占用时等待，不并发抢占。
 *
 * 产出：docs/progress/shots/fix-b4/*.png 与 metrics.json（390×844 CSS 视口）。
 */
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";

import { launchIsolatedBrowser } from "./isolated-browser.mjs";

const BASE = process.env.UI_SHOT_BASE ?? "http://127.0.0.1:5177";
const OUT = path.resolve(import.meta.dirname, "../../../docs/progress/shots/fix-b4");
const VIEWPORT = { width: 390, height: 844 };

/** 浏览器可能被其他任务占用；等待释放，绝不并发。 */
async function launchWithRetry(maxMinutes = 90) {
  const deadline = Date.now() + maxMinutes * 60_000;
  for (;;) {
    try {
      return await launchIsolatedBrowser();
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (!message.includes("已有隔离浏览器")) throw error;
      if (Date.now() > deadline) throw error;
      console.log("browser busy; retry in 30s");
      await new Promise((resolve) => setTimeout(resolve, 30_000));
    }
  }
}

const browser = await launchWithRetry();
const metrics = [];

function urlFor(route) {
  const [pathname, query = ""] = route.split("?");
  const params = new URLSearchParams(query);
  params.set("still", "1");
  params.set("device", "iphone");
  params.set("mood", "porcelain");
  return `${BASE}${pathname}?${params.toString()}`;
}

async function openPage(context, route) {
  const page = await context.newPage();
  await page.goto(urlFor(route), { waitUntil: "domcontentloaded", timeout: 60_000 });
  await page.waitForSelector("[data-scaffold], [data-workspace], .adm-console", { timeout: 30_000 });
  await page.addStyleTag({
    content:
      ".device-switch, .perf-hud, .stage__caption, [data-dev-only] { display: none !important; }",
  });
  await page.evaluate(() => {
    const app = document.querySelector(".app");
    if (!app) return;
    app.style.setProperty("--safe-top", "47px");
    app.style.setProperty("--safe-bottom", "34px");
  });
  await page.evaluate(() => document.fonts.ready).catch(() => undefined);
  await page.waitForTimeout(900);
  return page;
}

async function shot(context, { name, route, action, scrollTo }) {
  const page = await openPage(context, route);
  try {
    if (action) await action(page);
    if (scrollTo === "page") {
      await page.evaluate(() => {
        const scroller = document.querySelector("[data-scroll-root]");
        if (scroller) scroller.scrollTop = scroller.scrollHeight;
        else window.scrollTo(0, document.documentElement.scrollHeight);
      });
    } else if (scrollTo === "sheet") {
      await page.evaluate(() => {
        const body = document.querySelector(".sheet__body");
        if (body) body.scrollTop = body.scrollHeight;
      });
    }
    await page.waitForTimeout(450);
    const file = path.join(OUT, `${name}.png`);
    await page.screenshot({ path: file });
    const info = await page.evaluate(() => {
      const sheet = document.querySelector('[data-testid="sheet-dialog"]');
      const actionBar = document.querySelector(".action-bar");
      return {
        title: document.querySelector(".page-head__title, .screen__nav-title, h1")?.textContent?.trim() ?? null,
        sheetOpen: Boolean(sheet && sheet.getBoundingClientRect().height > 0),
        actionBar: Boolean(actionBar && actionBar.getBoundingClientRect().height > 0),
        horizontalOverflow: Math.max(0, document.documentElement.scrollWidth - window.innerWidth),
      };
    });
    metrics.push({ name, route, viewport: VIEWPORT, ...info });
    console.log(`shot ${name}: sheet=${info.sheetOpen} actionBar=${info.actionBar}`);
  } finally {
    await page.close();
  }
}

await mkdir(OUT, { recursive: true });

const context = await browser.newContext({
  viewport: VIEWPORT,
  deviceScaleFactor: 2,
  isMobile: true,
  hasTouch: true,
  reducedMotion: "reduce",
  colorScheme: "light",
});

try {
  await shot(context, { name: "add-entry", route: "/add" });
  await shot(context, {
    name: "add-form",
    route: "/add",
    action: async (page) => {
      await page.locator('[data-testid="add-manual-entry"]').click({ timeout: 5000 });
      await page.waitForSelector('[data-testid="add-form"]', { timeout: 10_000 });
    },
  });
  await shot(context, {
    name: "add-form-save",
    route: "/add",
    scrollTo: "page",
    action: async (page) => {
      await page.locator('[data-testid="add-manual-entry"]').click({ timeout: 5000 });
      await page.waitForSelector('[data-testid="add-form"]', { timeout: 10_000 });
    },
  });
  await shot(context, { name: "new-cabinet", route: "/new-cabinet" });
  await shot(context, { name: "new-cabinet-save", route: "/new-cabinet", scrollTo: "page" });
  await shot(context, { name: "trash", route: "/trash" });
  await shot(context, { name: "scan", route: "/scan" });
  await shot(context, {
    name: "scan-manual",
    route: "/scan",
    action: async (page) => {
      await page.locator('[data-testid="scan-manual-entry"]').click({ timeout: 5000 });
      await page.waitForSelector('[data-testid="scan-manual-sheet"]', { timeout: 10_000 });
    },
  });
  await shot(context, {
    name: "scan-result",
    route: "/scan?barcode=6901028089296",
    action: async (page) => {
      await page
        .locator('[data-testid="scan-result"], [data-testid="scan-miss"], [data-testid="scan-error"]')
        .first()
        .waitFor({ timeout: 20_000 })
        .catch(() => undefined);
    },
  });
  await shot(context, {
    name: "scan-result-actions",
    route: "/scan?barcode=6901028089296",
    scrollTo: "sheet",
    action: async (page) => {
      await page
        .locator('[data-testid="scan-result"], [data-testid="scan-miss"], [data-testid="scan-error"]')
        .first()
        .waitFor({ timeout: 20_000 })
        .catch(() => undefined);
    },
  });
  await shot(context, { name: "model-studio", route: "/import" });
  await shot(context, { name: "model-studio-submit", route: "/import", scrollTo: "page" });
  await writeFile(path.join(OUT, "metrics.json"), `${JSON.stringify(metrics, null, 2)}\n`, "utf8");
} finally {
  await context.close();
  await browser.close();
}
