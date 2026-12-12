/**
 * UI 风格 / HIG 审计截图：iPhone 与 PC 的首页、家庭页，以及浮层（Sheet / TabBar / 命令面板）。
 *
 * 用途：为 `docs/progress/ui-style-hig-audit.md` 提供修复前后对照证据，写入
 * `docs/progress/shots/ui-style-hig/<阶段>/`。阶段由 `--phase` 指定（before / after 目录名）。
 *
 * 约束（AGENTS.md §7）：只用 isolated-browser 的 WebKit headless；单实例；finally 关闭。
 */
import { mkdir } from "node:fs/promises";
import path from "node:path";

import { launchIsolatedBrowser } from "./isolated-browser.mjs";

const BASE = process.env.UI_SHOT_BASE ?? "http://127.0.0.1:5177";
const ROOT = path.resolve(import.meta.dirname, "../../../docs/progress/shots/ui-style-hig");

const phaseArg = process.argv.find((arg) => arg.startsWith("--phase="));
const PHASE = phaseArg ? phaseArg.slice("--phase=".length) : "after";
const OUT = path.join(ROOT, PHASE);

const IPHONE = {
  viewport: { width: 390, height: 844 },
  deviceScaleFactor: 3,
  isMobile: true,
  hasTouch: true,
};
const PC = {
  viewport: { width: 1440, height: 900 },
  deviceScaleFactor: 1,
  isMobile: false,
  hasTouch: false,
};
const IPAD_PORTRAIT = {
  viewport: { width: 834, height: 1194 },
  deviceScaleFactor: 2,
  isMobile: true,
  hasTouch: true,
};
const IPAD_LANDSCAPE = {
  viewport: { width: 1194, height: 834 },
  deviceScaleFactor: 2,
  isMobile: true,
  hasTouch: true,
};

/** 设备档 → 上下文参数与 URL 的 device 参数。 */
const DEVICES = {
  iphone: { context: IPHONE, device: "iphone" },
  ipadPortrait: { context: IPAD_PORTRAIT, device: "ipad-portrait" },
  ipadLandscape: { context: IPAD_LANDSCAPE, device: "ipad-landscape" },
  pc: { context: PC, device: "desktop" },
};

/** 每张截图：设备、路径、可选滚动位置、可选点击序列。 */
const SHOTS = [
  { name: "iphone-home", device: "iphone", path: "/" },
  { name: "iphone-home-scrolled", device: "iphone", path: "/", scroll: 620 },
  { name: "iphone-family", device: "iphone", path: "/family" },
  { name: "iphone-family-scrolled", device: "iphone", path: "/family", scroll: 700 },
  { name: "iphone-find", device: "iphone", path: "/find" },
  { name: "iphone-spaces", device: "iphone", path: "/spaces" },
  { name: "iphone-cabinet", device: "iphone", path: "/cabinets/cab-wardrobe" },
  {
    name: "iphone-family-sheet",
    device: "iphone",
    path: "/family",
    clicks: [['button[aria-label^="管理成员"]', 1]],
  },
  { name: "ipad-portrait-home", device: "ipadPortrait", path: "/" },
  { name: "ipad-landscape-home", device: "ipadLandscape", path: "/" },
  { name: "pc-home", device: "pc", path: "/" },
  { name: "pc-family", device: "pc", path: "/family" },
  { name: "pc-find", device: "pc", path: "/find" },
];

const browser = await launchIsolatedBrowser();
const errors = [];

async function settle(page, delay = 1600) {
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(delay);
}

async function shoot({ name, device, path: routePath, scroll = 0, clicks = [] }) {
  const profile = DEVICES[device];
  if (!profile) throw new Error(`未知设备档：${device}`);
  const context = await browser.newContext({
    ...profile.context,
    reducedMotion: "reduce",
    colorScheme: "light",
  });
  const page = await context.newPage();
  page.on("pageerror", (error) => errors.push(`[${name}] pageerror: ${error.message}`));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(`[${name}] console: ${message.text()}`);
  });
  // BrowserRouter：路由走 pathname，mood/device/still 作为查询参数（见 tests/e2e/config.mjs）。
  const url = `${BASE}${routePath}?mood=porcelain&still=1&device=${profile.device}`;
  await page.goto(url, { waitUntil: "networkidle", timeout: 60_000 });
  await settle(page);
  for (const entry of clicks) {
    const [selector, index = 0] = Array.isArray(entry) ? entry : [entry, 0];
    const target = page.locator(selector).nth(index);
    if ((await page.locator(selector).count()) > index) {
      await target.click({ timeout: 3000 }).catch(() => undefined);
      await page.waitForTimeout(600);
    }
  }
  if (scroll > 0) {
    await page.evaluate((top) => {
      const root = document.querySelector("[data-scroll-root]") ?? document.querySelector(".screen");
      if (root) root.scrollTo({ top, behavior: "instant" });
    }, scroll);
    await page.waitForTimeout(700);
  }
  await mkdir(OUT, { recursive: true });
  await page.screenshot({ path: path.join(OUT, `${name}.png`) });
  await context.close();
  console.log("shot", name);
}

try {
  for (const shot of SHOTS) {
    await shoot(shot);
  }
} finally {
  await browser.close();
}

if (errors.length > 0) {
  console.log("=== PAGE ERRORS ===");
  for (const error of errors.slice(0, 20)) console.log(error);
} else {
  console.log("=== NO PAGE ERRORS ===");
}
