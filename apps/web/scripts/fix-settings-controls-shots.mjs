/**
 * 家庭设置控件规范化截图（修复证据，iPhone 390×844）。
 *
 * 输出：`docs/progress/shots/fix-settings-controls/<phase>-*.png`，phase = before | after。
 * 覆盖：家庭设置区块全展开（基本信息 / 容量默认件位 / 提醒默认三段）与邀请家人 Sheet。
 * 每段按真实滚动位置截视口，避免超出滚动视口的元素被裁成空白。
 *
 * 约束（AGENTS.md §7）：只用 isolated-browser 的 WebKit headless；单实例；finally 关闭浏览器。
 *
 * 运行：先启动 `pnpm --filter web dev -- --port 5177`，再
 * `node apps/web/scripts/fix-settings-controls-shots.mjs --phase=before`
 */
import { mkdir } from "node:fs/promises";
import path from "node:path";

import { launchIsolatedBrowser } from "./isolated-browser.mjs";

const PHASE = (process.argv.find((arg) => arg.startsWith("--phase=")) ?? "--phase=after").slice(
  "--phase=".length,
);
const BASE = process.env.FAMILY_SETTINGS_SHOT_BASE ?? "http://127.0.0.1:5177";
const OUT = path.resolve(
  import.meta.dirname,
  "../../../docs/progress/shots/fix-settings-controls",
);

const IPHONE = {
  viewport: { width: 390, height: 844 },
  deviceScaleFactor: 3,
  isMobile: true,
  hasTouch: true,
};

const browser = await launchIsolatedBrowser();
const errors = [];

/** 等待字体与过渡稳定；`still=1` 关闭大部分动效。 */
async function settle(page, delay = 700) {
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(delay);
}

async function shoot(page, name) {
  await mkdir(OUT, { recursive: true });
  const file = path.join(OUT, `${PHASE}-${name}.png`);
  await page.screenshot({ path: file });
  console.log("shot", path.relative(process.cwd(), file));
}

/** 展开所有仍折叠的区块；返回展开数量，便于失败时定位。 */
async function expandAllSections(page) {
  let expanded = 0;
  for (let guard = 0; guard < 12; guard += 1) {
    const collapsed = page.locator('.card-section__toggle[aria-expanded="false"]');
    if ((await collapsed.count()) === 0) break;
    await collapsed.first().click();
    expanded += 1;
    await page.waitForTimeout(240);
  }
  return expanded;
}

/** 滚到某个元素起点并截图；找不到时记错误而不是静默通过。 */
async function shootAt(page, locator, name) {
  if ((await locator.count()) === 0) {
    errors.push(`找不到截图目标：${name}`);
    return;
  }
  await locator.first().evaluate((element) => element.scrollIntoView({ block: "start" }));
  await settle(page, 500);
  await shoot(page, name);
}

try {
  const context = await browser.newContext({
    ...IPHONE,
    reducedMotion: "reduce",
    colorScheme: "light",
  });
  const page = await context.newPage();
  page.on("pageerror", (error) => errors.push(`pageerror: ${error.message}`));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(`console: ${message.text()}`);
  });

  await page.goto(`${BASE}/family?mood=porcelain&still=1&device=iphone`, {
    waitUntil: "networkidle",
    timeout: 60_000,
  });
  await settle(page);
  await page.locator('[data-testid="family-overview"]').waitFor({ timeout: 30_000 });

  const expanded = await expandAllSections(page);
  if (expanded === 0) errors.push("没有找到可展开的折叠区块");
  await settle(page, 600);

  // 家庭设置：三段分别滚到可视区起点截图，覆盖全部字段。
  await shootAt(page, page.locator('[data-testid="family-settings"]'), "settings-top");
  await shootAt(page, page.locator('[data-testid="family-settings"] [aria-label="容量默认件位"]'), "settings-capacity");
  await shootAt(page, page.locator('[data-testid="family-settings"] [aria-label="提醒默认"]'), "settings-reminders");

  // 修复后补充交互验证：时区选择器展开/选中、步进器点击，证明不是静态占位。
  if (PHASE === "after") {
    const timezoneTrigger = page.locator(
      '[data-testid="family-timezone-select"] .select-field__trigger',
    );
    await timezoneTrigger.scrollIntoViewIfNeeded();
    await timezoneTrigger.click();
    await page.locator('[data-testid="family-timezone-select-option-Asia/Tokyo"]').waitFor({
      timeout: 10_000,
    });
    await settle(page, 400);
    await shoot(page, "settings-timezone-open");
    await page.locator('[data-testid="family-timezone-select-option-Asia/Tokyo"]').click();
    await settle(page, 300);
    const timezoneText = await timezoneTrigger.textContent();
    if (!timezoneText?.includes("Asia/Tokyo")) {
      errors.push(`时区选择未生效：${timezoneText ?? "空"}`);
    }
    await shoot(page, "settings-timezone-selected");

    const shelfIncrement = page.locator('[data-testid="family-capacity-shelf-increment"]');
    await shelfIncrement.scrollIntoViewIfNeeded();
    await shelfIncrement.click();
    await shelfIncrement.click();
    await settle(page, 300);
    const shelfValue = await page
      .locator('[data-testid="family-capacity-shelf"] .number-stepper__input')
      .inputValue();
    if (shelfValue !== "2") errors.push(`容量步进未生效：${shelfValue}`);
    await shoot(page, "settings-capacity-stepped");
  }

  // 邀请 Sheet：概览主操作打开，覆盖角色、有效天数与可使用次数。
  await page.locator('[data-testid="family-invite-primary"]').click({ timeout: 10_000 });
  await page.locator('[data-testid="family-invite-sheet"]').waitFor({ timeout: 15_000 });
  await settle(page, 700);
  await shoot(page, "invite-sheet");

  await context.close();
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
