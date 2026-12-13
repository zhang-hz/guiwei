/**
 * @deprecated 已被 tests/e2e/checks 的统一入口取代（node tests/e2e/run.mjs --check platform）。
 * 保留用于历史行为对照；禁止与新入口同时运行。
 */
import { launchIsolatedBrowser } from "./isolated-browser.mjs";

const BASE = "http://127.0.0.1:5177";
const browser = await launchIsolatedBrowser();
const failures = [];
const results = [];
const errors = [];

function check(end, label, pass) {
  results.push(`${pass ? "PASS" : "FAIL"} · ${end} · ${label}`);
  if (!pass) failures.push(`${end} · ${label}`);
}

async function open(end, viewport, hash, device) {
  const context = await browser.newContext({ viewport, reducedMotion: "reduce" });
  const page = await context.newPage();
  page.on("pageerror", (error) => errors.push(`${end}: ${error.message}`));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(`${end}: ${message.text().slice(0, 100)}`);
  });
  const url = `${BASE}/?still=1${device ? `&device=${device}` : ""}#${hash}`;
  await page.goto(url, { waitUntil: "domcontentloaded" });
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(1600);
  return { context, page };
}

/* 1. 手机端 */
{
  const { context, page } = await open("IPHONE", { width: 390, height: 844 }, "/m");
  check("IPHONE", "底部 TabBar", (await page.locator(".tabbar").count()) === 1);
  check("IPHONE", "无侧边栏/顶栏", (await page.locator(".app-sidebar, .tablet-tabbar").count()) === 0);
  await page.getByRole("link", { name: /空间/ }).click();
  await page.waitForTimeout(500);
  check("IPHONE", "空间导航可用", page.url().includes("/spaces"));
  await page.goto(`${BASE}/?still=1&device=iphone#/new-cabinet`, { waitUntil: "domcontentloaded" });
  await page.waitForTimeout(900);
  check("IPHONE", "柜子可视化布局编辑器", (await page.locator(".cabinet-designer").count()) === 1);
  await page.goto(`${BASE}/?still=1&device=iphone#/cabinets/cab-wardrobe?cell=s0:r0:c0`, { waitUntil: "domcontentloaded" });
  await page.waitForTimeout(1200);
  check("IPHONE", "收纳盒叠放视觉编辑器", (await page.locator(".stack-designer").count()) === 1);
  await context.close();
}

/* 2. iPad 竖屏（顶部标签） */
{
  const { context, page } = await open("IPAD-PORTRAIT", { width: 1000, height: 1400 }, "/pad");
  check("IPAD-PORTRAIT", "顶部标签栏", (await page.locator(".tablet-tabbar").count()) === 1);
  check("IPAD-PORTRAIT", "无侧边栏", (await page.locator(".app-sidebar").count()) === 0);
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
  check("IPAD-PORTRAIT", "无横向溢出", overflow <= 0);
  await page.goto(`${BASE}/?still=1&device=ipad-portrait#/new-cabinet`, { waitUntil: "domcontentloaded" });
  await page.waitForTimeout(900);
  check("IPAD-PORTRAIT", "柜子可视化布局编辑器", (await page.locator(".cabinet-designer").count()) === 1);
  await context.close();
}

/* 3. iPad 横屏（侧栏） */
{
  const { context, page } = await open("IPAD-LANDSCAPE", { width: 1400, height: 1000 }, "/", "ipad-landscape");
  check("IPAD-LANDSCAPE", "左侧栏", (await page.locator(".app-sidebar").count()) === 1);
  check("IPAD-LANDSCAPE", "无顶部标签", (await page.locator(".tablet-tabbar").count()) === 0);
  await page.goto(`${BASE}/?still=1&device=ipad-landscape#/new-cabinet`, { waitUntil: "domcontentloaded" });
  await page.waitForTimeout(900);
  check("IPAD-LANDSCAPE", "柜子可视化布局编辑器", (await page.locator(".cabinet-designer").count()) === 1);
  await context.close();
}

/* 4. PC 应用 */
{
  const { context, page } = await open("PC-APP", { width: 1440, height: 900 }, "/", "desktop");
  check("PC-APP", "全屏无设备外框", (await page.locator(".device").evaluate((el) => getComputedStyle(el).borderRadius)) === "0px");
  check("PC-APP", "桌面侧边栏", (await page.locator(".app-sidebar").count()) === 1);
  await page.getByRole("button", { name: /空间/ }).first().click();
  await page.waitForTimeout(500);
  check("PC-APP", "共享页面可导航", page.url().includes("/spaces"));
  await page.locator(".app-sidebar__foot-link").filter({ hasText: "管理台" }).first().click();
  await page.waitForTimeout(1000);
  check("PC-APP", "进入 PC 管理台", (await page.locator(".mgmt-sidebar").count()) === 1);
  await context.close();
}

/* 5. PC 管理台：原生编辑能力 */
{
  const { context, page } = await open("PC-ADMIN", { width: 1440, height: 900 }, "/admin");
  check("PC-ADMIN", "管理台壳层", (await page.locator(".mgmt-sidebar").count()) === 1);

  await page.getByRole("button", { name: /^物品/ }).first().click();
  await page.waitForTimeout(500);
  await page.getByRole("button", { name: /添加物品/ }).first().click();
  await page.waitForTimeout(500);
  check("PC-ADMIN", "原生添加物品对话框", (await page.locator('[role="dialog"][aria-label="添加物品"]').count()) === 1);
  await page.keyboard.press("Escape");

  await page.getByRole("button", { name: /^柜子/ }).first().click();
  await page.waitForTimeout(500);
  await page.getByRole("button", { name: /新建柜子/ }).first().click();
  await page.waitForTimeout(500);
  check("PC-ADMIN", "原生新建柜子对话框", (await page.locator('[role="dialog"][aria-label="新建柜子"]').count()) === 1);
  check("PC-ADMIN", "柜子可视化布局编辑器", (await page.locator(".cabinet-designer--desktop").count()) === 1);
  await page.keyboard.press("Escape");

  await page.getByRole("button", { name: /在 3D 查看/ }).first().click();
  await page.waitForTimeout(1200);
  check("PC-ADMIN", "管理台内 3D 检视", (await page.locator('[role="dialog"]').count()) >= 1 && (await page.locator("canvas").count()) >= 1);
  await page.keyboard.press("Escape");
  await page.waitForTimeout(400);

  await page.getByRole("button", { name: /^收纳盒/ }).first().click();
  await page.waitForTimeout(400);
  await page.getByRole("button", { name: /编辑.*布局/ }).first().click();
  await page.waitForTimeout(500);
  check("PC-ADMIN", "收纳盒内部隔板编辑器", (await page.locator(".container-designer--desktop").count()) === 1);
  await page.locator(".mgmt-container-tabs button").nth(1).click();
  await page.waitForTimeout(400);
  check("PC-ADMIN", "收纳盒叠放视觉编辑器", (await page.locator(".stack-designer").count()) === 1);
  await page.keyboard.press("Escape");
  await page.waitForTimeout(300);

  await page.getByRole("button", { name: /^成员/ }).first().click();
  await page.waitForTimeout(400);
  await page.getByRole("button", { name: /邀请成员/ }).first().click();
  await page.waitForTimeout(400);
  check("PC-ADMIN", "原生邀请成员对话框", (await page.locator('[role="dialog"][aria-label="邀请成员"]').count()) === 1);
  await page.keyboard.press("Escape");
  await page.waitForTimeout(300);

  await page.getByRole("button", { name: /^导入导出/ }).first().click();
  await page.waitForTimeout(400);
  await page.getByRole("button", { name: /导入 CSV/ }).first().click();
  await page.waitForTimeout(400);
  check("PC-ADMIN", "原生 CSV 导入对话框", (await page.locator('[role="dialog"][aria-label="导入 CSV"]').count()) === 1);
  await page.getByRole("button", { name: /填入示例/ }).click();
  await page.waitForTimeout(300);
  check("PC-ADMIN", "CSV 预览可生成", (await page.locator(".mgmt-import-preview tbody tr").count()) >= 1);
  await page.keyboard.press("Escape");
  await context.close();
}

await browser.close();

for (const result of results) console.log(result);
if (errors.length) {
  console.log("=== PAGE ERRORS ===");
  for (const error of errors.slice(0, 8)) console.log(error);
}
console.log(failures.length === 0 ? "=== COMPLETE ===" : `=== ${failures.length} FAILURES ===`);
process.exitCode = failures.length === 0 && errors.length === 0 ? 0 : 1;
