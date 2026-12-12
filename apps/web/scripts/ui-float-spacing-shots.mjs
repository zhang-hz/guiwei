/**
 * 浮动 chrome / HIG 间距修复的前后截图。
 *
 * 与 `ui-style-shots.mjs` 同视口、同依赖注入路径；阶段目录由 `--phase` 指定。
 * 证据写入 `docs/progress/shots/ui-style-float-spacing/<phase>/`。
 *
 * 约束（AGENTS.md §7）：只使用 isolated-browser 的 WebKit headless；单实例；
 * finally 关闭浏览器。
 */
import { mkdir } from "node:fs/promises";
import path from "node:path";

import { launchIsolatedBrowser } from "./isolated-browser.mjs";

const BASE = process.env.UI_SHOT_BASE ?? "http://127.0.0.1:5177";
const ROOT = path.resolve(
  import.meta.dirname,
  "../../../docs/progress/shots/ui-style-float-spacing",
);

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

const DEVICES = {
  iphone: { context: IPHONE, device: "iphone" },
  pc: { context: PC, device: "desktop" },
};

/** scroll: 数字 = 指定位置；"end" = 滚到最底。 */
const SHOTS = [
  { name: "iphone-home", device: "iphone", path: "/" },
  { name: "iphone-home-scrolled", device: "iphone", path: "/", scroll: 300 },
  { name: "iphone-home-end", device: "iphone", path: "/", scroll: "end" },
  { name: "iphone-family", device: "iphone", path: "/family" },
  { name: "iphone-family-scrolled", device: "iphone", path: "/family", scroll: 700 },
  { name: "iphone-family-end", device: "iphone", path: "/family", scroll: "end" },
  { name: "iphone-spaces", device: "iphone", path: "/spaces" },
  { name: "iphone-find", device: "iphone", path: "/find" },
  { name: "iphone-notifications", device: "iphone", path: "/notifications" },
  { name: "pc-home", device: "pc", path: "/" },
  { name: "pc-family", device: "pc", path: "/family" },
  { name: "pc-spaces", device: "pc", path: "/spaces" },
  { name: "pc-find", device: "pc", path: "/find" },
];

const browser = await launchIsolatedBrowser();
const errors = [];

async function settle(page, delay = 1600) {
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(delay);
}

async function shoot({ name, device, path: routePath, scroll = 0 }) {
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
  // BrowserRouter：路由走 pathname；mood/still/device 作为查询参数（见 tests/e2e/config.mjs）。
  const url = `${BASE}${routePath}?mood=porcelain&still=1&device=${profile.device}`;
  await page.goto(url, { waitUntil: "networkidle", timeout: 60_000 });
  await page.waitForSelector("[data-scaffold]", { timeout: 20_000 }).catch(() => undefined);
  await settle(page);
  if (scroll === "end") {
    await page.evaluate(() => {
      const root = document.querySelector("[data-scroll-root]");
      if (root) root.scrollTop = root.scrollHeight;
    });
    await page.waitForTimeout(500);
  } else if (typeof scroll === "number" && scroll > 0) {
    await page.evaluate((top) => {
      const root = document.querySelector("[data-scroll-root]");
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
    try {
      await shoot(shot);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      errors.push(`[${shot.name}] ${message}`);
      console.log("shot failed", shot.name, message);
    }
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
