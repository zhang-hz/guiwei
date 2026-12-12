/**
 * 共享内容块（MediaCard / ReminderRow / RoomCard / ActionTile）跨设备截图。
 *
 * 目的：B2 残项收口时，证明「最近归位 / 提醒 / 房间 / 快捷瓦片」在
 * iPhone / iPad / PC 三档宽度下都由同一套 L1 视觉块渲染，且 Home 之外的
 * Spaces / Notifications 也真实消费这些块。
 *
 * 用法：
 *   node apps/web/scripts/ui-content-blocks-shots.mjs --phase=before
 *   node apps/web/scripts/ui-content-blocks-shots.mjs --phase=after
 *
 * 产出：
 * - docs/progress/shots/fix-b2-residual/<phase>/<device>/full-*.png（整页）
 * - docs/progress/shots/fix-b2-residual/<phase>/<device>/block-*.png（内容块级）
 * - docs/progress/shots/fix-b2-residual/<phase>/metrics.json
 *
 * 浏览器单实例：只通过 launchIsolatedBrowser() 启动；锁被占用时等待重试，绝不并发。
 */
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";

import { launchIsolatedBrowser } from "./isolated-browser.mjs";

const PHASE = (process.argv.find((arg) => arg.startsWith("--phase=")) ?? "--phase=after").slice(
  "--phase=".length,
);
const BASE =
  (process.argv.find((arg) => arg.startsWith("--base=")) ?? "").slice("--base=".length) ||
  process.env.UI_SHOT_BASE ||
  "http://127.0.0.1:5177";
const OUT = path.resolve(
  import.meta.dirname,
  "../../../docs/progress/shots/fix-b2-residual",
  PHASE,
);

const DEVICES = {
  iphone: {
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 3,
    isMobile: true,
    hasTouch: true,
    safe: { top: "47px", bottom: "34px" },
    deviceParam: "iphone",
  },
  ipad: {
    viewport: { width: 834, height: 1194 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
    safe: { top: "24px", bottom: "20px" },
    deviceParam: "ipad",
  },
  pc: {
    viewport: { width: 1440, height: 900 },
    deviceScaleFactor: 1,
    isMobile: false,
    hasTouch: false,
    safe: { top: "0px", bottom: "0px" },
    deviceParam: "desktop",
  },
};

/**
 * 内容块选择器。`nth` 用于避开横向滚动条上的半截卡片；Home 的提醒块在
 * iPhone 是隐藏的（只在宽屏仪表盘出现），因此提醒截图统一取提醒中心。
 */
const BLOCKS = [
  { page: "home", route: "/", id: "media-card", selector: ".recent-scroll .media-card" },
  { page: "home", route: "/", id: "room-card", selector: ".room-grid .room-card" },
  { page: "home", route: "/", id: "action-tile", selector: ".home .tile-grid .tile" },
  {
    page: "notifications",
    route: "/notifications",
    id: "reminder-row",
    selector: '[data-testid^="reminder-row-"]',
  },
  { page: "spaces", route: "/spaces", id: "room-card", selector: ".room-grid .room-card" },
  { page: "spaces", route: "/spaces", id: "media-card", selector: ".media-grid .media-card" },
  { page: "spaces", route: "/spaces", id: "action-tile", selector: ".tile-grid .tile" },
];

const PAGES = [
  { id: "home", route: "/" },
  { id: "spaces", route: "/spaces" },
  { id: "notifications", route: "/notifications" },
];

const metrics = [];
const errors = [];

/** QA 可能长期占用唯一浏览器；锁释放前每 30s 重试，绝不并发。 */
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

function urlFor(route, device) {
  const [pathname, query = ""] = route.split("?");
  const params = new URLSearchParams(query);
  params.set("mood", "porcelain");
  params.set("still", "1");
  params.set("device", device.deviceParam);
  return `${BASE}${pathname}?${params.toString()}`;
}

async function hideDevChrome(page) {
  await page.addStyleTag({
    content:
      ".device-switch, .perf-hud, .stage__caption, [data-dev-only] { display: none !important; }",
  });
}

async function applySafeArea(page, device) {
  await page.evaluate((safe) => {
    const app = document.querySelector(".app");
    if (!app) return;
    app.style.setProperty("--safe-top", safe.top);
    app.style.setProperty("--safe-bottom", safe.bottom);
  }, device.safe);
}

async function settle(page, delay = 900) {
  await Promise.race([
    page.evaluate(() => document.fonts.ready).catch(() => undefined),
    page.waitForTimeout(3000),
  ]);
  await page.waitForTimeout(delay);
}

async function capture(page, file, deviceKey, payload) {
  await mkdir(path.dirname(file), { recursive: true });
  await page.screenshot({ path: file });
  metrics.push({
    ...payload,
    device: deviceKey,
    screenshot: path.relative(path.resolve(import.meta.dirname, "../../.."), file).replace(/\\/gu, "/"),
  });
  console.log(`shot ${deviceKey}/${payload.id}`);
}

try {
  for (const [deviceKey, device] of Object.entries(DEVICES)) {
    const context = await browser.newContext({
      viewport: device.viewport,
      deviceScaleFactor: device.deviceScaleFactor,
      isMobile: device.isMobile,
      hasTouch: device.hasTouch,
      reducedMotion: "reduce",
      colorScheme: "light",
    });
    try {
      for (const spec of PAGES) {
        const page = await context.newPage();
        page.on("pageerror", (error) => errors.push(`[${deviceKey}/${spec.id}] ${error.message}`));
        await page.goto(urlFor(spec.route, device), {
          waitUntil: "domcontentloaded",
          timeout: 60_000,
        });
        await page.waitForSelector("[data-scaffold], [data-workspace], .adm-console", {
          timeout: 30_000,
        });
        await hideDevChrome(page);
        await applySafeArea(page, device);
        await settle(page);
        await page.evaluate(() => {
          const scroller = document.querySelector("[data-scroll-root]");
          if (scroller) scroller.scrollTop = 0;
          else window.scrollTo(0, 0);
        });
        await page.waitForTimeout(200);

        const directory = path.join(OUT, deviceKey);
        await capture(page, path.join(directory, `full-${spec.id}.png`), deviceKey, {
          id: `full-${spec.id}`,
          page: spec.id,
        });
        await page.close();
      }

      for (const block of BLOCKS) {
        const page = await context.newPage();
        page.on("pageerror", (error) => errors.push(`[${deviceKey}/${block.page}] ${error.message}`));
        await page.goto(urlFor(block.route, device), {
          waitUntil: "domcontentloaded",
          timeout: 60_000,
        });
        await page.waitForSelector("[data-scaffold], [data-workspace], .adm-console", {
          timeout: 30_000,
        });
        await hideDevChrome(page);
        await applySafeArea(page, device);
        await settle(page);
        const locator = page.locator(block.selector).first();
        const count = await page.locator(block.selector).count();
        if (count === 0) {
          errors.push(`[${deviceKey}/${block.page}/${block.id}] 找不到 ${block.selector}`);
          await page.close();
          continue;
        }
        await locator.scrollIntoViewIfNeeded().catch(() => undefined);
        await page.waitForTimeout(150);
        const directory = path.join(OUT, deviceKey);
        const file = path.join(directory, `block-${block.page}-${block.id}.png`);
        try {
          await locator.screenshot({ path: file });
          metrics.push({
            id: `${block.page}-${block.id}`,
            page: block.page,
            device: deviceKey,
            count,
            screenshot: path
              .relative(path.resolve(import.meta.dirname, "../../.."), file)
              .replace(/\\/gu, "/"),
          });
          console.log(`shot ${deviceKey}/${block.page}-${block.id} (${count})`);
        } catch (error) {
          errors.push(
            `[${deviceKey}/${block.page}/${block.id}] 截图失败：${error instanceof Error ? error.message : String(error)}`,
          );
        }
        await page.close();
      }
    } finally {
      await context.close();
    }
  }
} finally {
  await browser.close();
}

await mkdir(OUT, { recursive: true });
const metricsPath = path.join(OUT, "metrics.json");
await writeFile(
  metricsPath,
  `${JSON.stringify(
    {
      generatedAt: new Date().toISOString(),
      phase: PHASE,
      base: BASE,
      metrics,
      errors,
    },
    null,
    2,
  )}\n`,
  "utf8",
);
console.log(`wrote ${metricsPath} (${metrics.length} shots, ${errors.length} errors)`);
if (errors.length > 0) process.exitCode = 1;
