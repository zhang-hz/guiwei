/**
 * 管理台视觉与交互回归（Playwright + isolated WebKit，viewport 1440×900）。
 *
 * 用法：
 *   node scripts/manage-shots.mjs
 *   可用 MANAGE_URL 覆盖入口（默认已接入的 /#/manage）：
 *   $env:MANAGE_URL = "http://127.0.0.1:5177/#/manage"; node scripts/manage-shots.mjs
 *
 * 产出：docs/design/shots/final/manage-overview.png / manage-items.png / manage-inspector.png
 * 退出码非 0 表示存在 pageerror、console error 或交互断言失败。
 */

import { launchIsolatedBrowser } from "./isolated-browser.mjs";
import { mkdir } from "node:fs/promises";

const TARGET = process.env.MANAGE_URL ?? "http://127.0.0.1:5177/#/manage";
const OUT = "C:/Data/Code/Everything/docs/design/shots/final";

const withStill = (raw) => {
  const url = new URL(raw);
  url.searchParams.set("still", "1");
  return url.toString();
};

const failures = [];
const passed = [];
const consoleErrors = [];

const check = (name, ok, detail = "") => {
  if (ok) {
    passed.push(name);
    console.log(`PASS  ${name}`);
  } else {
    failures.push(`${name}${detail ? ` — ${detail}` : ""}`);
    console.log(`FAIL  ${name}${detail ? ` — ${detail}` : ""}`);
  }
};

await mkdir(OUT, { recursive: true });

const browser = await launchIsolatedBrowser();

const context = await browser.newContext({
  viewport: { width: 1440, height: 900 },
  deviceScaleFactor: 1,
  colorScheme: "light",
  reducedMotion: "reduce",
  acceptDownloads: true,
});

const page = await context.newPage();
page.on("pageerror", (error) => consoleErrors.push(`pageerror: ${error.message}`));
page.on("console", (message) => {
  if (message.type() === "error") consoleErrors.push(`console: ${message.text()}`);
});

const shot = async (name) => {
  await page.waitForTimeout(320);
  await page.screenshot({ path: `${OUT}/${name}.png` });
  console.log(`shot  ${name}.png`);
};

try {
  await page.goto(withStill(TARGET), { waitUntil: "networkidle", timeout: 60000 });
  await page.evaluate(() => document.fonts.ready);
  await page.waitForSelector('[data-testid="manage-screen"]', { timeout: 30000 });
  await page.waitForSelector(".mgmt-kpi", { timeout: 30000 });
  await page.waitForTimeout(900);

  /* ---------- 1. 总览截图 ---------- */
  check("总览渲染 6 张 KPI", (await page.locator(".mgmt-kpi").count()) === 6);
  check(
    "总览分布卡渲染",
    (await page.locator(".mgmt-overview .mgmt-card").count()) >= 4,
  );
  check(
    "真实路由全屏渲染（不含设备框）",
    (await page.locator(".stage").count()) === 0 &&
      (await page.locator(".mgmt").boundingBox())?.width === 1440,
  );
  await shot("manage-overview");

  /* ---------- 2. 物品表截图（含批量操作条） ---------- */
  await page.locator('[data-view="items"]').click();
  await page.waitForSelector(".mgmt-table tbody tr");
  check("物品表首屏 25 行", (await page.locator(".mgmt-table tbody tr").count()) === 25);

  const checkboxes = page.locator('.mgmt-table tbody input[type="checkbox"]');
  await checkboxes.nth(0).click();
  await checkboxes.nth(1).click();
  check("勾选后出现批量操作条", await page.locator(".mgmt-batch").isVisible());
  check(
    "批量操作条显示已选 2 件",
    (await page.locator(".mgmt-batch__summary").innerText()).includes("2"),
  );
  await shot("manage-items");

  /* ---------- 3. Inspector 截图（挂面：有库存与出入库流水） ---------- */
  await page.getByRole("button", { name: "清空选择" }).click();
  await page.getByTestId("manage-search").fill("挂面");
  await page.waitForTimeout(300);
  await page.locator(".mgmt-table tbody tr").first().locator(".mgmt-itemcell__name").click();
  await page.waitForSelector('.mgmt-inspector [data-testid="manage-edit"]');
  check(
    "Inspector 显示物品名称",
    (await page.locator(".mgmt-inspector__name").innerText()).trim() === "挂面",
  );
  check(
    "Inspector 显示位置面包屑",
    (await page.locator(".mgmt-crumb").count()) >= 3,
  );
  check(
    "Inspector 显示库存与补货线",
    (await page.locator(".mgmt-inspector__stock").innerText()).includes("2"),
  );
  check(
    "Inspector 显示出入库流水",
    (await page.locator(".mgmt-logs li").count()) >= 2,
  );
  /* 清空搜索但保留 Inspector 选中，让截图同时呈现完整表格与物品档案 */
  const activeItemId = await page.evaluate(
    () => document.querySelector(".mgmt-inspector__id")?.textContent?.trim() ?? "",
  );
  await page.getByRole("button", { name: "清除搜索" }).click();
  await page.waitForTimeout(350);
  if (activeItemId) {
    await page.locator(`tr[data-item-id="${activeItemId}"]`).scrollIntoViewIfNeeded();
    await page.waitForTimeout(250);
  }
  await shot("manage-inspector");

  /* ---------- 4. 键盘：/ 聚焦、Esc 清空 ---------- */
  await page.keyboard.press("Escape");
  await page.waitForTimeout(200);
  await page.locator(".mgmt-body").click({ position: { x: 80, y: 40 } });
  await page.keyboard.press("/");
  const focused = await page.evaluate(
    () => document.activeElement?.getAttribute("data-testid") ?? "",
  );
  check("/ 聚焦搜索框", focused === "manage-search", `activeElement=${focused}`);
  await page.keyboard.type("护照");
  await page.waitForTimeout(250);
  check("搜索「护照」命中 1 行", (await page.locator(".mgmt-table tbody tr").count()) === 1);
  await page.keyboard.press("Escape");
  await page.waitForTimeout(250);
  check(
    "Esc 清空搜索回到 25 行",
    (await page.locator(".mgmt-table tbody tr").count()) === 25,
  );

  /* ---------- 5. J/K 行切换 ---------- */
  await page.keyboard.press("j");
  await page.waitForTimeout(150);
  const activeAfterJ = await page.evaluate(
    () => document.querySelector(".mgmt-table tbody tr.is-active")?.dataset.itemId ?? "",
  );
  check("J 选中第一行", activeAfterJ !== "");
  await page.keyboard.press("j");
  await page.waitForTimeout(150);
  const activeAfterJ2 = await page.evaluate(
    () => document.querySelector(".mgmt-table tbody tr.is-active")?.dataset.itemId ?? "",
  );
  check("J 再次按下移动选中行", activeAfterJ2 !== "" && activeAfterJ2 !== activeAfterJ);
  await page.keyboard.press("k");
  await page.waitForTimeout(150);
  const activeAfterK = await page.evaluate(
    () => document.querySelector(".mgmt-table tbody tr.is-active")?.dataset.itemId ?? "",
  );
  check("K 返回上一行", activeAfterK === activeAfterJ);

  /* ---------- 6. 筛选与排序 ---------- */
  await page.getByTestId("manage-room-filter").selectOption("room-kitchen");
  await page.waitForTimeout(300);
  const kitchenRows = await page.locator(".mgmt-table tbody tr").count();
  const locationTexts = await page.locator(".mgmt-table tbody .mgmt-loc__main").allInnerTexts();
  check(
    "按房间筛选后全部位于厨房",
    kitchenRows > 0 && locationTexts.every((text) => text.includes("厨房")),
    `rows=${kitchenRows}`,
  );
  await page.getByRole("button", { name: "清除筛选" }).click();
  await page.waitForTimeout(250);

  await page.getByTestId("manage-low-filter").click();
  await page.waitForTimeout(250);
  const lowRows = await page.locator(".mgmt-table tbody tr").count();
  check("低库存筛选只剩 1 行", lowRows === 1, `rows=${lowRows}`);
  await page.getByTestId("manage-low-filter").click();
  await page.waitForTimeout(250);

  await page.locator(".mgmt-th-sort", { hasText: "物品" }).click();
  await page.waitForTimeout(200);
  check(
    "点击物品表头切换为升序",
    (await page.locator(".mgmt-table thead th").nth(1).getAttribute("aria-sort")) ===
      "ascending",
  );
  await page.locator(".mgmt-th-sort", { hasText: "物品" }).click();
  check(
    "再次点击切换为降序",
    (await page.locator(".mgmt-table thead th").nth(1).getAttribute("aria-sort")) ===
      "descending",
  );

  /* ---------- 7. CSV 导出 ---------- */
  const [download] = await Promise.all([
    page.waitForEvent("download", { timeout: 15000 }),
    page.getByTestId("manage-export").click(),
  ]);
  check(
    "CSV 导出触发下载",
    /^guiwei-inventory-\d{8}-\d{4}\.csv$/.test(download.suggestedFilename()),
    download.suggestedFilename(),
  );
  check(
    "导出后出现提示",
    (await page.locator(".mgmt-toast").innerText()).includes("已导出"),
  );

  /* ---------- 8. 批量标记待归位 ---------- */
  await page.locator('.mgmt-table tbody input[type="checkbox"]').first().click();
  await page.getByTestId("manage-mark-pending").click();
  await page.waitForTimeout(250);
  check(
    "批量标记待归位成功",
    (await page.locator(".mgmt-table tbody tr").first().innerText()).includes("待归位"),
  );
  await page.locator('[data-view="overview"]').click();
  await page.waitForTimeout(300);
  const pendingKpi = await page
    .locator(".mgmt-kpi", { hasText: "待归位" })
    .locator(".mgmt-kpi__value")
    .innerText();
  check("总览待归位 KPI 变为 1", pendingKpi.trim().startsWith("1"), pendingKpi);

  /* ---------- 9. 批量删除（二次确认） ---------- */
  await page.locator('[data-view="items"]').click();
  await page.waitForSelector(".mgmt-table tbody tr");
  const beforeDelete = Number(
    (await page.locator(".mgmt-pager__info b").innerText()).replace(/[^\d]/g, ""),
  );
  await page.locator('.mgmt-table tbody input[type="checkbox"]').first().click();
  await page.getByTestId("manage-delete").click();
  check(
    "删除首次点击进入二次确认",
    (await page.getByTestId("manage-delete").innerText()).includes("确认删除"),
  );
  await page.getByTestId("manage-delete").click();
  await page.waitForTimeout(300);
  const afterDelete = Number(
    (await page.locator(".mgmt-pager__info b").innerText()).replace(/[^\d]/g, ""),
  );
  check("二次确认后删除生效", afterDelete === beforeDelete - 1, `${beforeDelete} → ${afterDelete}`);

  /* ---------- 10. 其余导航视图 ---------- */
  await page.locator('[data-view="cabinets"]').click();
  await page.waitForTimeout(250);
  check("柜子视图 5 个柜体", (await page.locator(".mgmt-cabinet").count()) === 5);

  await page.locator('[data-view="containers"]').click();
  await page.waitForTimeout(250);
  check(
    "收纳盒视图渲染容器表",
    (await page.locator(".mgmt-table--containers tbody tr").count()) >= 10,
  );

  await page.locator('[data-view="io"]').click();
  await page.waitForTimeout(250);
  check("导入导出视图可见", await page.getByText("导出库存 CSV").isVisible());

  await page.locator('[data-view="members"]').click();
  await page.waitForTimeout(250);
  check("成员视图 4 位成员", (await page.locator(".mgmt-member").count()) === 4);

  await page.locator('[data-view="overview"]').click();
  await page.waitForTimeout(250);
  check("可返回总览", (await page.locator(".mgmt-kpi").count()) === 6);
} catch (error) {
  failures.push(`脚本异常：${error.message}`);
  console.log(`FAIL  脚本异常 — ${error.message}`);
}

await browser.close();

const realErrors = consoleErrors.filter(
  (message) =>
    !message.includes("Failed to load resource") && !message.includes("favicon"),
);

if (realErrors.length > 0) {
  console.log("\n=== PAGE ERRORS ===");
  for (const message of realErrors) console.log(message);
} else {
  console.log("\n=== NO PAGE ERRORS ===");
}

console.log(`\n通过 ${passed.length} 项；失败 ${failures.length} 项。`);
if (failures.length > 0) {
  console.log("失败明细：");
  for (const failure of failures) console.log(`- ${failure}`);
}

if (failures.length > 0 || realErrors.length > 0) process.exitCode = 1;
