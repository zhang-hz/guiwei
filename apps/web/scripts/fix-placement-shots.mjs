/**
 * 物品状态语义与归位流程截图（修复证据）。
 *
 * 输出：`docs/progress/shots/fix-placement/`，iPhone 390×844 与 PC 1440×900。
 * 约束（AGENTS.md §7）：只用 isolated-browser 的 WebKit headless；单实例；finally 关闭浏览器。
 *
 * 运行：先启动 `pnpm --filter web dev -- --port 5177`，再
 * `node apps/web/scripts/fix-placement-shots.mjs`。
 */
import { mkdir } from "node:fs/promises";
import path from "node:path";

import { launchIsolatedBrowser } from "./isolated-browser.mjs";

const BASE = process.env.PLACEMENT_SHOT_BASE ?? "http://127.0.0.1:5177";
const OUT = path.resolve(import.meta.dirname, "../../../docs/progress/shots/fix-placement");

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

const browser = await launchIsolatedBrowser();
const errors = [];

/** 等待字体与过渡稳定；`still=1` 会跳过大部分动效。 */
async function settle(page, delay = 1200) {
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(delay);
}

/** 打开页面并返回 context/page；外部负责关闭 context。 */
async function openPage(profile, routePath) {
  const context = await browser.newContext({
    ...profile,
    reducedMotion: "reduce",
    colorScheme: "light",
  });
  const page = await context.newPage();
  page.on("pageerror", (error) => errors.push(`[${routePath}] pageerror: ${error.message}`));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(`[${routePath}] console: ${message.text()}`);
  });
  const url = `${BASE}${routePath}?mood=porcelain&still=1&device=${
    profile === IPHONE ? "iphone" : "desktop"
  }`;
  await page.goto(url, { waitUntil: "networkidle", timeout: 60_000 });
  await settle(page);
  return { context, page };
}

/** 点击第一个匹配的元素；不存在时记录错误而不是静默通过。 */
async function clickFirst(page, selector, label) {
  const count = await page.locator(selector).count();
  if (count === 0) {
    errors.push(`[shot] 找不到 ${label}: ${selector}`);
    return false;
  }
  await page.locator(selector).first().click({ timeout: 5000 });
  await page.waitForTimeout(500);
  return true;
}

async function shoot(page, name) {
  await mkdir(OUT, { recursive: true });
  await page.screenshot({ path: path.join(OUT, `${name}.png`) });
  console.log("shot", name);
}

try {
  // iPhone：待归位物品详情 + 归位 Sheet 的层级/搜索/确认态。
  {
    const { context, page } = await openPage(IPHONE, "/items/item-preview-passport");
    await shoot(page, "iphone-item-inbox");
    if (await clickFirst(page, '[data-testid="item-move-primary"]', "归位主按钮")) {
      await shoot(page, "iphone-move-sheet");
      if (await clickFirst(page, '[data-testid^="inbox-move-room-"]', "房间行")) {
        if (await clickFirst(page, '[data-testid^="inbox-move-cabinet-"]', "柜子行")) {
          await shoot(page, "iphone-move-cells");
          const cell = page.locator('[data-testid^="inbox-move-cell-"]').first();
          const cellTestId = (await cell.count()) > 0 ? await cell.getAttribute("data-testid") : null;
          if (await clickFirst(page, '[data-testid^="inbox-move-cell-"]', "格位行")) {
            await shoot(page, "iphone-move-selected");
            // 把刚才的格位写进最近位置，关闭再打开，验证「快速归位」入口。
            if (cellTestId) {
              const cellKey = cellTestId.replace("inbox-move-cell-", "");
              await page.evaluate(
                (key) =>
                  window.localStorage.setItem(
                    "guiwei.recent-placement.v1",
                    JSON.stringify([`cell:${key}`]),
                  ),
                cellKey,
              );
              await page.locator(".sheet__close").click();
              await page.waitForTimeout(500);
              await clickFirst(page, '[data-testid="item-move-primary"]', "归位主按钮");
              await shoot(page, "iphone-move-recent");
            }
          }
        }
      }
    }
    await context.close();
  }

  // iPhone：已归位物品对照（状态徽标「已归位」+ 生命周期「在库」）。
  {
    const { context, page } = await openPage(IPHONE, "/items/item-preview-camping");
    await shoot(page, "iphone-item-placed");
    await context.close();
  }

  // iPhone：搜索跨层级目标。
  {
    const { context, page } = await openPage(IPHONE, "/items/item-preview-passport");
    if (await clickFirst(page, '[data-testid="item-move-primary"]', "归位主按钮")) {
      const input = page.locator('[data-testid="inbox-move-search"] input');
      if ((await input.count()) > 0) {
        await input.fill("收纳");
        await page.waitForTimeout(500);
        await shoot(page, "iphone-move-search");
      } else {
        errors.push("[shot] 找不到位置搜索框");
      }
    }
    await context.close();
  }

  // PC：同一详情与归位 Sheet，验证 1440×900 下的布局。
  {
    const { context, page } = await openPage(PC, "/items/item-preview-passport");
    await shoot(page, "pc-item-inbox");
    if (await clickFirst(page, '[data-testid="item-move-primary"]', "归位主按钮")) {
      await shoot(page, "pc-move-sheet");
      if (await clickFirst(page, '[data-testid^="inbox-move-room-"]', "房间行")) {
        if (await clickFirst(page, '[data-testid^="inbox-move-cabinet-"]', "柜子行")) {
          if (await clickFirst(page, '[data-testid^="inbox-move-cell-"]', "格位行")) {
            await shoot(page, "pc-move-selected");
          }
        }
      }
    }
    await context.close();
  }
} finally {
  await browser.close();
}

if (errors.length > 0) {
  console.log("=== PAGE ERRORS / MISSING TARGETS ===");
  for (const error of errors.slice(0, 30)) console.log(error);
  process.exitCode = 1;
} else {
  console.log("=== NO PAGE ERRORS ===");
}
