/**
 * 管理台 UI 架构重构截图与回归（PC 1440×900 + 平板 1024×768）。
 *
 * 覆盖：12 个视图首屏、物品 Inspector 居中 Dialog、行选中/深链、Esc 关闭、
 * 密度三档、<1280 抽屉降级、横向溢出与关键字号层级。
 *
 * 运行：
 *   pnpm --filter web dev -- --port 5177
 *   node apps/web/scripts/admin-overhaul-shots.mjs
 *
 * 输出：docs/progress/shots/admin-overhaul/after/{pc,tablet}/
 * 约束（AGENTS.md §7）：isolated-browser 的 WebKit headless、单实例、finally 关闭。
 */
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";

import { launchIsolatedBrowser } from "./isolated-browser.mjs";

const BASE = process.env.ADMIN_SHOT_BASE ?? "http://127.0.0.1:5177";
const PHASE = process.env.ADMIN_SHOT_PHASE ?? "after";
const BEFORE = PHASE === "before";
const OUT = path.resolve(
  import.meta.dirname,
  `../../../docs/progress/shots/admin-overhaul/${PHASE}`,
);

const ROUTES = [
  { id: "overview", path: "/admin", title: "总览" },
  { id: "items", path: "/admin/items", title: "物品" },
  { id: "low-stock", path: "/admin/low-stock", title: "低库存" },
  { id: "cabinets", path: "/admin/cabinets", title: "柜子" },
  { id: "containers", path: "/admin/containers", title: "收纳盒" },
  { id: "catalog", path: "/admin/catalog", title: "商品目录" },
  { id: "members", path: "/admin/members", title: "成员" },
  { id: "jobs", path: "/admin/ops/jobs", title: "任务" },
  { id: "audit", path: "/admin/ops/audit", title: "审计" },
  { id: "storage", path: "/admin/ops/storage", title: "存储" },
  { id: "ops-center", path: "/admin/ops/center", title: "运维中心" },
  { id: "settings", path: "/admin/settings", title: "工作区设置" },
  { id: "models", path: "/admin/models", title: "模型工作室" },
];

const checks = [];
const errors = [];

function check(name, ok, detail = "") {
  checks.push({ name, ok, detail });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? ` — ${detail}` : ""}`);
}

async function settle(page, delay = 450) {
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(delay);
}

async function shoot(page, group, name) {
  const dir = path.join(OUT, group);
  await mkdir(dir, { recursive: true });
  const file = path.join(dir, `${name}.png`);
  await page.screenshot({ path: file });
  console.log("shot", path.relative(process.cwd(), file));
}

async function openAdmin(page, routePath) {
  await page.goto(`${BASE}${routePath}${routePath.includes("?") ? "&" : "?"}still=1`, {
    waitUntil: "domcontentloaded",
    timeout: 60_000,
  });
  await page.locator('[data-testid="admin-console"]').waitFor({ timeout: 30_000 });
  await settle(page, 700);
}

/** 读取关键层级字号，作为「字体有逻辑」的证据。 */
async function fontMetrics(page) {
  return page.evaluate(() => {
    const pick = (selector) => {
      const node = document.querySelector(selector);
      if (!node) return null;
      const style = getComputedStyle(node);
      return { size: style.fontSize, weight: style.fontWeight, line: style.lineHeight };
    };
    return {
      pageTitle: pick('[data-testid="admin-view-title"]'),
      viewHeadTitle: pick(".adm-view-head__title"),
      panelTitle: pick(".adm-panel__title"),
      tableHead: pick(".adm-table__cell--head"),
      body: pick(".adm-itemcell__name"),
    };
  });
}

const browser = await launchIsolatedBrowser();
let context;

try {
  context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    deviceScaleFactor: 1,
    reducedMotion: "reduce",
    colorScheme: "light",
  });
  const page = await context.newPage();
  page.on("pageerror", (error) => errors.push(`pageerror: ${error.message}`));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(`console: ${message.text()}`);
  });

  const metrics = [];

  for (const route of ROUTES) {
    await openAdmin(page, route.path);
    const title = (await page.locator('[data-testid="admin-view-title"]').innerText()).trim();
    check(`${route.id} 标题`, title === route.title, title);
    const overflow = await page.evaluate(() => {
      const root = document.querySelector("[data-testid='admin-content']");
      if (!root) return null;
      return root.scrollWidth > root.clientWidth + 1;
    });
    check(`${route.id} 内容区无横向溢出`, overflow === false, String(overflow));
    metrics.push({ view: route.id, ...(await fontMetrics(page)) });
    await shoot(page, "pc", `pc-${route.id}`);
  }

  /* ---------- 模型详情：契约修复后不再 422，错误态仍可重试 ---------- */
  await openAdmin(page, "/admin/models");
  const modelRow = page.locator('[data-testid^="admin-model-row-"]').first();
  if ((await modelRow.count()) > 0) {
    await modelRow.click();
    await page.waitForTimeout(900);
    const detailLoaded = (await page.locator('[data-testid="admin-model-detail"]').count()) === 1;
    check("模型详情可加载（无 422 错误态）", detailLoaded);
    if (!detailLoaded) {
      const errorHint = page.locator('[data-testid="admin-model-detail-error-hint"]');
      check(
        "模型详情失败时显示可读错误与问题编号入口",
        (await errorHint.count()) === 1,
      );
    }
    await shoot(page, "pc", "pc-models-detail");
    await page.keyboard.press("Escape");
    await settle(page, 250);
  }

  /* ---------- 物品 Inspector：行选中 → 居中 Dialog ---------- */
  await openAdmin(page, "/admin/items");
  await page.locator('[data-testid="admin-table"] .adm-table__body .adm-table__row').first().click();
  await page.locator('[data-testid="admin-inspector"]').waitFor({ timeout: 10_000 });
  await settle(page, 500);

  if (BEFORE) {
    const box = await page.locator('[data-testid="admin-inspector"]').boundingBox();
    check("before：Inspector 仍为右侧窄列", (box?.width ?? 0) < 500, String(box?.width ?? 0));
    await shoot(page, "pc", "pc-items-inspector-before");
  } else {
    const dialogRole = await page.locator('[data-testid="admin-inspector"]').getAttribute("role");
    check("Inspector 是模态 Dialog", dialogRole === "dialog", String(dialogRole));
    const box = await page.locator('[data-testid="admin-inspector"]').boundingBox();
    check("Inspector 宽度 ≥ 880", (box?.width ?? 0) >= 880, String(box?.width ?? 0));
    check(
      "Inspector 左右分栏",
      (await page.locator('[data-testid="admin-inspector-overview"]').count()) === 1 &&
        (await page.locator('[data-testid="admin-inspector-editor"]').count()) === 1,
    );
    check(
      "Inspector 编辑字段与客户端对齐",
      (await page.locator('[data-testid="admin-item-editor-manufacturer"]').count()) === 1 &&
        (await page.locator('[data-testid="admin-item-editor-price"]').count()) === 1 &&
        (await page.locator('[data-testid="admin-item-editor-barcode"]').count()) === 1 &&
        (await page.locator('[data-testid="admin-item-editor-tags"]').count()) === 1,
    );
    check(
      "底部 ActionBar 有保存与危险操作",
      (await page.locator('[data-testid="admin-inspector-action-save"]').count()) === 1 &&
        (await page.locator('[data-testid="admin-inspector-action-delete"]').count()) === 1,
    );
    await shoot(page, "pc", "pc-items-inspector-dialog");
  }
  const urlWithItem = page.url();
  check("行选中写入 ?item= 深链", /[?&]item=/u.test(urlWithItem), urlWithItem);

  await page.keyboard.press("Escape");
  await settle(page, 350);
  check(
    "Esc 关闭并清除 ?item=",
    (await page.locator('[data-testid="admin-inspector"]').count()) === 0 &&
      !/[?&]item=/u.test(page.url()),
  );

  /* ---------- 深链直接打开 ---------- */
  const detailUrl = urlWithItem;
  await page.goto(detailUrl, { waitUntil: "domcontentloaded" });
  await page.locator('[data-testid="admin-inspector"]').waitFor({ timeout: 10_000 });
  check("?item= 深链可直接打开 Inspector", true);
  await page.keyboard.press("Escape");

  /* ---------- 密度三档回归 ---------- */
  await openAdmin(page, "/admin/items");
  for (const [label, id] of [
    ["紧凑", "compact"],
    ["舒适", "comfortable"],
    ["标准", "standard"],
  ]) {
    await page.locator(".adm-density .segmented__item", { hasText: label }).click();
    await settle(page, 350);
    const rowHeight = await page.evaluate(() => {
      const row = document.querySelector('[data-testid="admin-table"] .adm-table__body .adm-table__row');
      return row ? Math.round(row.getBoundingClientRect().height) : 0;
    });
    const expected = id === "compact" ? 36 : id === "comfortable" ? 52 : 44;
    check(`密度 ${label} 行高 ${expected}`, Math.abs(rowHeight - expected) <= 1, String(rowHeight));
    await shoot(page, "pc", `pc-items-density-${id}`);
  }

  /* ---------- 平板 1024：Inspector 抽屉降级 ---------- */
  const tablet = await browser.newContext({
    viewport: { width: 1024, height: 768 },
    deviceScaleFactor: 1,
    reducedMotion: "reduce",
    colorScheme: "light",
  });
  const tabletPage = await tablet.newPage();
  tabletPage.on("pageerror", (error) => errors.push(`tablet pageerror: ${error.message}`));
  await openAdmin(tabletPage, "/admin/items");
  if (BEFORE) {
    // 旧实现默认展开空 Inspector，窄窗口下会盖住表格；先关闭再验证抽屉降级。
    const close = tabletPage.locator('[data-testid="admin-inspector-close"]');
    if ((await close.count()) > 0) await close.click();
    await settle(tabletPage, 300);
  }
  await tabletPage.locator('[data-testid="admin-table"] .adm-table__body .adm-table__row').first().click();
  await tabletPage.locator('[data-testid="admin-inspector"]').waitFor({ timeout: 10_000 });
  await settle(tabletPage, 500);
  check(
    "1024 宽度 Inspector 回退为抽屉（非 Dialog）",
    (await tabletPage.locator(".desk-dialog").count()) === 0 &&
      (await tabletPage.locator(".desk-inspector").count()) === 1,
  );
  const tabletOverflow = await tabletPage.evaluate(() => {
    const root = document.querySelector("[data-testid='admin-content']");
    return root ? root.scrollWidth > root.clientWidth + 1 : null;
  });
  check("1024 内容区无横向溢出", tabletOverflow === false, String(tabletOverflow));
  await shoot(tabletPage, "tablet", "tablet-items-inspector-drawer");
  await tabletPage.keyboard.press("Escape");
  await shoot(tabletPage, "tablet", "tablet-items");
  await tablet.close();

  /* ---------- 保存链路：编辑 → If-Match PATCH → 列表失效 ---------- */
  if (!BEFORE) {
  await openAdmin(page, "/admin/items");
  await page.locator('[data-testid="admin-table"] .adm-table__body .adm-table__row').first().click();
  await page.locator('[data-testid="admin-inspector"]').waitFor({ timeout: 10_000 });
  const editableName = page.locator('[data-testid="admin-item-editor-name"]');
  await editableName.fill("旅行充电器（管理台编辑）");
  await page.locator('[data-testid="admin-inspector-action-save"]').click();
  await page.locator('[data-testid="admin-inspector-save-notice"]').waitFor({ timeout: 10_000 });
  check(
    "编辑保存成功并显示反馈",
    (await page.locator('[data-testid="admin-inspector-save-notice"]').innerText()).includes("已保存"),
  );
  await page.keyboard.press("Escape");
  await settle(page, 400);
  check(
    "保存后列表刷新为新名称",
    (await page.locator('[data-testid="admin-table"] .adm-table__body .adm-table__row').first().innerText()).includes(
      "管理台编辑",
    ),
  );
  }

  await writeFile(
    path.join(OUT, "metrics.json"),
    `${JSON.stringify({ base: BASE, phase: PHASE, checks, errors, fonts: metrics }, null, 2)}\n`,
    "utf8",
  );
} catch (error) {
  errors.push(`script: ${error.stack ?? error.message}`);
  console.error(error);
} finally {
  await context?.close().catch(() => undefined);
  await browser.close().catch(() => undefined);
}

const failed = checks.filter((entry) => !entry.ok);
const realErrors = errors.filter(
  (message) => !message.includes("Failed to load resource") && !message.includes("favicon"),
);
console.log(`\n通过 ${checks.length - failed.length} 项；失败 ${failed.length} 项。`);
if (failed.length > 0) {
  console.log("失败明细：");
  for (const entry of failed) console.log(`- ${entry.name} — ${entry.detail}`);
}
if (realErrors.length > 0) {
  console.log("页面错误：");
  for (const message of realErrors) console.log(message);
}
if (failed.length > 0 || realErrors.length > 0) process.exitCode = 1;
