/**
 * B4 剩余项（Rooms / Find / Notifications）的 iPhone 截图证据。
 *
 * 用法：node apps/web/scripts/ui-b4-remaining-shots.mjs
 * 前置：dev server 跑在 http://127.0.0.1:5177（`pnpm --filter web dev`）。
 * 浏览器只通过 launchIsolatedBrowser() 启动；锁被占用时等待，不并发抢占。
 *
 * 产出：docs/progress/shots/fix-b4-remaining/*.png 与 metrics.json（390×844 CSS 视口）。
 */
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";

import { launchIsolatedBrowser } from "./isolated-browser.mjs";

const BASE = process.env.UI_SHOT_BASE ?? "http://127.0.0.1:5177";
const OUT = path.resolve(import.meta.dirname, "../../../docs/progress/shots/fix-b4-remaining");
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

async function openPage(context, route, { emptyRooms = false } = {}) {
  const page = await context.newPage();
  if (emptyRooms) {
    // 截图专用：只在浏览器侧把 dev-preview 的房间列表替换为空，不改产品代码。
    // 这样房间空态可以在当前 HEAD 上重复采集，而不需要向 dev-preview 加测试开关。
    await page.route("**/src/data/datasource/dev-preview.tsx*", async (requestRoute) => {
      const response = await requestRoute.fetch();
      const body = (await response.text()).replace(
        "data: cabinetWrites.listRooms(),",
        "data: RoomListResponse.parse({ items: [] }),",
      );
      await requestRoute.fulfill({ response, body });
    });
  }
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
  await page.waitForTimeout(800);
  return page;
}

async function shot(context, { name, route, action, emptyRooms = false }) {
  const page = await openPage(context, route, { emptyRooms });
  try {
    if (action) await action(page);
    await page.waitForTimeout(400);
    const file = path.join(OUT, `${name}.png`);
    await page.screenshot({ path: file });
    const info = await page.evaluate(() => {
      const state = document.querySelector("[data-testid$='-screen'][data-state]");
      return {
        title: document.querySelector(".page-head__title, .screen__nav-title, h1")?.textContent?.trim() ?? null,
        state: state?.getAttribute("data-state") ?? null,
        rooms: document.querySelectorAll('[data-testid^="room-row-"]').length,
        results: document.querySelectorAll('[data-testid^="find-result-"]').length,
        notifications: document.querySelectorAll('[data-testid^="notification-row-"]').length,
        emptyVisible: Boolean(
          document.querySelector(
            '[data-testid="find-empty"], [data-testid="notifications-muted-empty"]',
          ),
        ),
        horizontalOverflow: Math.max(0, document.documentElement.scrollWidth - window.innerWidth),
      };
    });
    metrics.push({ name, route, viewport: VIEWPORT, ...info });
    console.log(`shot ${name}: ${JSON.stringify(info)}`);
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
  await shot(context, {
    name: "rooms",
    route: "/rooms",
    action: async (page) => {
      await page.waitForSelector('[data-testid^="room-row-"]', { timeout: 15_000 });
    },
  });
  await shot(context, {
    name: "rooms-empty",
    route: "/rooms",
    emptyRooms: true,
    action: async (page) => {
      await page.waitForSelector("text=还没有房间", { timeout: 15_000 });
    },
  });

  await shot(context, { name: "find", route: "/find" });
  await shot(context, {
    name: "find-results",
    route: "/find?q=护照",
    action: async (page) => {
      await page.waitForSelector('[data-testid^="find-result-"]', { timeout: 20_000 });
    },
  });
  await shot(context, {
    name: "find-empty",
    route: "/find?q=没有这种物品zzz",
    action: async (page) => {
      await page.waitForSelector('[data-testid="find-empty"]', { timeout: 20_000 });
    },
  });

  await shot(context, {
    name: "notifications",
    route: "/notifications",
    action: async (page) => {
      await page.waitForSelector('[data-testid^="notification-row-"]', { timeout: 15_000 });
    },
  });
  await shot(context, {
    name: "notifications-empty",
    route: "/notifications",
    action: async (page) => {
      await page.waitForSelector('[data-testid="notifications-mark-all"]', { timeout: 15_000 });
      await page.locator('[data-testid="notifications-mark-all"]').click();
      await page.waitForFunction(
        () =>
          document.querySelector('[data-testid="notifications-mark-all"]')?.disabled === true,
      );
      await page.locator('[data-testid="notifications-filter-unread"]').click();
      await page.waitForSelector('[data-testid="notifications-screen"][data-state="empty"]', {
        timeout: 15_000,
      });
    },
  });
  await shot(context, {
    name: "notifications-muted-empty",
    route: "/notifications",
    action: async (page) => {
      await page.waitForSelector('[data-testid="notifications-preferences"]', { timeout: 15_000 });
      await page.locator('[data-testid="notifications-preferences"]').click();
      await page.waitForSelector('[data-testid="notifications-preferences-sheet"]', {
        timeout: 15_000,
      });
      const toggles = page.locator('[data-testid^="notify-pref-toggle-"]');
      const count = await toggles.count();
      for (let index = 0; index < count; index += 1) {
        const toggle = toggles.nth(index);
        if ((await toggle.getAttribute("aria-checked")) === "true") {
          await toggle.click();
          await page.waitForTimeout(80);
        }
      }
      await page.locator('[data-testid="notifications-preferences-close"]').click();
      await page.waitForSelector('[data-testid="notifications-muted-empty"]', {
        timeout: 15_000,
      });
    },
  });
  await shot(context, {
    name: "notifications-preferences",
    route: "/notifications",
    action: async (page) => {
      await page.waitForSelector('[data-testid="notifications-preferences"]', { timeout: 15_000 });
      await page.locator('[data-testid="notifications-preferences"]').click();
      await page.waitForSelector('[data-testid="notifications-preferences-sheet"]', {
        timeout: 15_000,
      });
    },
  });

  await writeFile(path.join(OUT, "metrics.json"), `${JSON.stringify(metrics, null, 2)}\n`, "utf8");
} finally {
  await context.close();
  await browser.close();
}
