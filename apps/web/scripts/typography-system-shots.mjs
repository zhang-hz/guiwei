/**
 * 字体角色矩阵与控件系统实测（隔离 WebKit）。
 *
 * 覆盖：iPhone / PC 客户端 Home、Add、Item、Family；PC 管理台物品表、物品详情 Dialog、设置页。
 * 每个样本记录 role → computed fontSize/lineHeight/weight/tracking/width/height，并保存截图。
 *
 * 用法：
 *   pnpm --filter web dev -- --port 5177
 *   node apps/web/scripts/typography-system-shots.mjs --phase=before
 *   node apps/web/scripts/typography-system-shots.mjs --phase=after
 *
 * 产物：
 *   docs/progress/shots/typography-system/<phase>/*.png
 *   docs/progress/shots/typography-system/<phase>/metrics.json
 *
 * 约束：浏览器单实例；QA 占用时等待重试，finally 关闭。
 */
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

import { launchIsolatedBrowser } from "./isolated-browser.mjs";

const PHASE = (process.argv.find((arg) => arg.startsWith("--phase=")) ?? "--phase=after").slice(
  "--phase=".length,
);
const BASE =
  (process.argv.find((arg) => arg.startsWith("--base=")) ?? "").slice("--base=".length) ||
  "http://127.0.0.1:5177";
const OUT = path.resolve(
  import.meta.dirname,
  "../../../docs/progress/shots/typography-system",
  PHASE,
);

const DEVICES = {
  iphone: {
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 3,
    isMobile: true,
    hasTouch: true,
    deviceParam: "iphone",
    safe: { top: "47px", bottom: "34px" },
  },
  pc: {
    viewport: { width: 1440, height: 900 },
    deviceScaleFactor: 1,
    isMobile: false,
    hasTouch: false,
    deviceParam: "desktop",
    safe: { top: "0px", bottom: "0px" },
  },
};

const CLIENT_PAGES = [
  { name: "home", route: "/", label: "客户端首页" },
  { name: "add", route: "/add", label: "客户端添加" },
  { name: "item", route: "/items/item-preview-camping", label: "客户端物品详情" },
  { name: "family", route: "/family", label: "客户端家庭" },
];

/** 角色取样器：同一角色可给多个候选，取第一个可见节点。 */
const CLIENT_ROLES = {
  "page-title": [".page-head__title", ".item-title"],
  "nav-title": [".screen__nav-title"],
  "section-title": [".card-section__title", ".section-header__title"],
  "card-title": [".media-card__name", ".entry-card__title", ".room-card__name"],
  body: [".page-head__description"],
  value: [".settings-row__value", ".meta-row__value"],
  "field-label": [".form-field__label", ".form-label"],
  "control-text": [".form-field__control input", ".form-field__control textarea", ".form-field__control select"],
  caption: [".page-head__caption", ".form-field__hint", ".section-header__hint"],
  button: [".btn"],
  chip: [".chip"],
};

const ADMIN_ROLES = {
  "page-title": [".adm-header__title"],
  "dialog-title": [".desk-dialog__title"],
  "section-title": [".desk-inspector__section-title", ".adm-inspector-editor__title"],
  "card-title": [".form-block__title"],
  body: [".adm-item-dialog__col", ".desk-inspector__body", ".adm-view"],
  value: [".adm-inspector__specs dd", ".meta-row__value"],
  "field-label": [".form-field__label"],
  "control-text": [".form-field__control input", ".form-field__control textarea", ".form-field__control select"],
  caption: [".desk-dialog__subtitle", ".form-field__hint", ".adm-hint"],
  "table-header": [".adm-table__cell--head"],
  "table-cell": [".adm-table__body .adm-table__cell"],
  button: [".btn"],
  chip: [".chip"],
};

const ADMIN_SETTINGS_ROLES = {
  "page-title": [".adm-header__title"],
  "section-title": [".adm-settings__panel-title"],
  body: [".adm-settings__body"],
  "field-label": [".meta-row__label"],
  value: [".meta-row__value"],
  caption: [".adm-settings__hint"],
  button: [".btn"],
};

/** 只对系统明确规定的角色断言；样本缺失不视为失败（页面本来可以没有该控件）。 */
const EXPECTED_SIZE = {
  display: 28,
  "page-title": 24,
  "nav-title": 20,
  "dialog-title": 20,
  "section-title": 18,
  "card-title": 17,
  body: 16,
  value: 16,
  "field-label": 14,
  "control-text": 16,
  caption: 13,
  "table-header": 12,
  "table-cell": 14,
  button: 16,
  chip: 14,
  tab: 10,
};

const EXPECTED_WEIGHT = {
  display: 700,
  "page-title": 700,
  "nav-title": 600,
  "dialog-title": 600,
  "section-title": 600,
  "card-title": 600,
  body: 400,
  value: 500,
  "field-label": 500,
  "control-text": 400,
  caption: 400,
  "table-header": 500,
  "table-cell": 400,
  button: 600,
  chip: 500,
  badge: 600,
  tab: 500,
};

const EXPECTED_LINE = {
  display: 34,
  "page-title": 30,
  "nav-title": 26,
  "dialog-title": 26,
  "section-title": 24,
  "card-title": 22,
  body: 23,
  value: 23,
  "field-label": 19,
  "control-text": 23,
  caption: 18,
  "table-header": 16,
  "table-cell": 19,
  button: 19,
  chip: 19,
  badge: 14,
  tab: 12,
};

const stats = [];
const failures = [];
const geometryFailures = [];
const errors = [];

function urlFor(route, device, extra = "") {
  const [pathname, query = ""] = route.split("?");
  const params = new URLSearchParams(query);
  params.set("mood", "porcelain");
  params.set("still", "1");
  params.set("device", device.deviceParam);
  for (const [key, value] of new URLSearchParams(extra)) params.set(key, value);
  return `${BASE}${pathname}?${params.toString()}`;
}

async function settle(page, delay = 700) {
  await Promise.race([
    page.evaluate(() => document.fonts.ready).catch(() => undefined),
    page.waitForTimeout(2500),
  ]);
  await page.waitForTimeout(delay);
}

async function hideDevChrome(page) {
  await page.addStyleTag({
    content: ".device-switch, .perf-hud, .stage__caption, [data-dev-only] { display: none !important; }",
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

async function measure(page, roleSelectors) {
  return page.evaluate(
    ({ roleSelectors, rectSources, gapSources }) => {
      const visible = (element) => {
        if (!element) return false;
        const style = getComputedStyle(element);
        const rect = element.getBoundingClientRect();
        return style.visibility !== "hidden" && style.display !== "none" && rect.width > 0 && rect.height > 0;
      };
      const describe = (element, role, selector) => {
        const rect = element.getBoundingClientRect();
        const style = getComputedStyle(element);
        return {
          role,
          selector,
          tag: element.tagName.toLowerCase(),
          text: (element.textContent ?? "").replace(/\s+/gu, " ").trim().slice(0, 80),
          fontSize: Number.parseFloat(style.fontSize),
          lineHeight: Number.parseFloat(style.lineHeight) || null,
          fontWeight: Number(style.fontWeight),
          letterSpacing: style.letterSpacing,
          width: Math.round(rect.width * 10) / 10,
          height: Math.round(rect.height * 10) / 10,
          x: Math.round(rect.x * 10) / 10,
          y: Math.round(rect.y * 10) / 10,
        };
      };
      const roles = Object.fromEntries(
        Object.entries(roleSelectors).map(([role, selectors]) => {
          for (const selector of selectors) {
            const node = [...document.querySelectorAll(selector)].find(visible);
            if (node) return [role, describe(node, role, selector)];
          }
          return [role, null];
        }),
      );
      const rect = (selector) => {
        const node = document.querySelector(selector);
        if (!node) return null;
        const box = node.getBoundingClientRect();
        const style = getComputedStyle(node);
        return {
          width: Math.round(box.width * 10) / 10,
          height: Math.round(box.height * 10) / 10,
          top: Math.round(box.top * 10) / 10,
          bottom: Math.round(box.bottom * 10) / 10,
          left: Math.round(box.left * 10) / 10,
          right: Math.round(box.right * 10) / 10,
          fontSize: Number.parseFloat(style.fontSize),
          lineHeight: Number.parseFloat(style.lineHeight) || null,
        };
      };
      const rects = Object.fromEntries(rectSources.map(([name, selector]) => [name, rect(selector)]));
      const gaps = Object.fromEntries(
        gapSources.map(([name, firstSelector, secondSelector]) => {
          const first = document.querySelector(firstSelector);
          const second = document.querySelector(secondSelector);
          return [
            name,
            first && second
              ? Math.round((second.getBoundingClientRect().top - first.getBoundingClientRect().bottom) * 10) / 10
              : null,
          ];
        }),
      );
      return { roles, rects, gaps };
    },
    {
      roleSelectors,
      rectSources: [
        ["dialog", ".desk-dialog"],
        ["dialogHead", ".desk-dialog__head"],
        ["dialogBody", ".desk-dialog__body"],
        ["dialogFoot", ".desk-dialog__foot"],
        ["splitLeft", ".desk-dialog__body--split > :first-child"],
        ["splitRight", ".desk-dialog__body--split > :last-child"],
        ["nameInput", '[data-testid="admin-item-editor-name"]'],
        ["categoryInput", '[data-testid="admin-item-editor-category"]'],
        ["brandInput", '[data-testid="admin-item-editor-brand"]'],
        ["priceAffix", 'div.field-affix:has([data-testid="admin-item-editor-price"])'],
        ["barcodeInput", '[data-testid="admin-item-editor-barcode"]'],
        ["colorAffix", 'div.field-affix:has([data-testid="admin-item-editor-color"])'],
        ["nameField", 'div.form-field:has([data-testid="admin-item-editor-name"])'],
        ["firstSection", '[data-testid="admin-inspector-stock"]'],
        ["editorHead", ".adm-inspector-editor__head"],
        ["form", '[data-testid="admin-item-editor-fields"]'],
        ["tableHead", ".adm-table__row--head"],
        ["tableRow", ".adm-table__body .adm-table__row"],
        ["pageTitle", ".adm-header__title"],
      ],
      gapSources: [
        [
          "nameLabelToControl",
          'div.form-field:has([data-testid="admin-item-editor-name"]) .form-field__label',
          '[data-testid="admin-item-editor-name"]',
        ],
        [
          "controlToHint",
          '[data-testid="admin-item-editor-name"]',
          'div.form-field:has([data-testid="admin-item-editor-name"]) .form-field__hint',
        ],
      ],
    },
  );
}

async function launchWithRetry(maxMinutes = 60) {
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

async function shoot(page, name) {
  await mkdir(OUT, { recursive: true });
  const file = path.join(OUT, `${name}.png`);
  await page.screenshot({ path: file });
  console.log("shot", path.relative(process.cwd(), file));
}

function record(id, label, roles, rects, gaps) {
  const entry = { id, label, roles, rects, gaps };
  stats.push(entry);
  if (PHASE !== "after") return;
  for (const [role, sample] of Object.entries(roles)) {
    if (!sample) continue;
    const expected = EXPECTED_SIZE[role];
    if (expected !== undefined && Math.abs(sample.fontSize - expected) > 0.2) {
      failures.push(`${id}/${role}: ${sample.fontSize}px，应为 ${expected}px（${sample.selector}）`);
    }
    const weight = EXPECTED_WEIGHT[role];
    if (weight !== undefined && sample.fontWeight !== weight) {
      failures.push(`${id}/${role}: 字重 ${sample.fontWeight}，应为 ${weight}（${sample.selector}）`);
    }
    const line = EXPECTED_LINE[role];
    if (
      line !== undefined &&
      sample.lineHeight !== null &&
      Math.abs(sample.lineHeight - line) > 0.3
    ) {
      failures.push(`${id}/${role}: 行高 ${sample.lineHeight}，应为 ${line}（${sample.selector}）`);
    }
  }

  if (id === "pc-admin-item-dialog") {
    const left = rects.splitLeft?.width;
    const right = rects.splitRight?.width;
    if (left && right && Math.abs(left - right) > 1) {
      geometryFailures.push(`双栏宽度不等：${left} / ${right}`);
    }
    const price = rects.priceAffix?.width;
    const barcode = rects.barcodeInput?.width;
    if (price && barcode && Math.abs(price - barcode) > 1) {
      geometryFailures.push(`价格/条码宽度不等：${price} / ${barcode}`);
    }
    if (price && price > 260) {
      geometryFailures.push(`价格字段 ${price} 超过短字段上限 260`);
    }
    if (rects.priceAffix?.height !== 44 || rects.barcodeInput?.height !== 44) {
      geometryFailures.push(
        `价格/条码高度必须 44：${rects.priceAffix?.height} / ${rects.barcodeInput?.height}`,
      );
    }
    if (gaps.nameLabelToControl !== 8) {
      geometryFailures.push(`名称标签到控件间距 ${gaps.nameLabelToControl}，应为 8`);
    }
    if (gaps.controlToHint !== 8) {
      geometryFailures.push(`名称控件到提示间距 ${gaps.controlToHint}，应为 8`);
    }
  }

  if (id === "pc-admin-items") {
    if (rects.tableRow?.height !== 44) {
      geometryFailures.push(`标准密度表格行高 ${rects.tableRow?.height}，应为 44`);
    }
    if (rects.tableHead?.height !== 36) {
      geometryFailures.push(`标准密度表头高 ${rects.tableHead?.height}，应为 36`);
    }
  }
}

const browser = await launchWithRetry();
let context;
try {
  /* ---------------- 客户端：iPhone ---------------- */
  context = await browser.newContext({
    viewport: DEVICES.iphone.viewport,
    deviceScaleFactor: DEVICES.iphone.deviceScaleFactor,
    isMobile: true,
    hasTouch: true,
    reducedMotion: "reduce",
    colorScheme: "light",
  });
  for (const spec of CLIENT_PAGES) {
    const page = await context.newPage();
    page.on("pageerror", (error) => errors.push(`[iphone/${spec.name}] ${error.message}`));
    try {
      await page.goto(urlFor(spec.route, DEVICES.iphone), {
        waitUntil: "domcontentloaded",
        timeout: 60_000,
      });
      await page.waitForSelector("[data-scaffold], [data-workspace], .workspace", { timeout: 20_000 });
      await hideDevChrome(page);
      await applySafeArea(page, DEVICES.iphone);
      await settle(page);
      const data = await measure(page, CLIENT_ROLES);
      record(`iphone-${spec.name}`, spec.label, data.roles, data.rects, data.gaps);
      await shoot(page, `iphone-${spec.name}`);
    } catch (error) {
      errors.push(`[iphone/${spec.name}] ${error instanceof Error ? error.message : String(error)}`);
      console.error("failed", spec.name, error);
    } finally {
      await page.close();
    }
  }
  await context.close();

  /* ---------------- 客户端：PC ---------------- */
  context = await browser.newContext({
    viewport: DEVICES.pc.viewport,
    deviceScaleFactor: DEVICES.pc.deviceScaleFactor,
    isMobile: false,
    hasTouch: false,
    reducedMotion: "reduce",
    colorScheme: "light",
  });
  for (const spec of CLIENT_PAGES) {
    const page = await context.newPage();
    page.on("pageerror", (error) => errors.push(`[pc/${spec.name}] ${error.message}`));
    try {
      await page.goto(urlFor(spec.route, DEVICES.pc), {
        waitUntil: "domcontentloaded",
        timeout: 60_000,
      });
      await page.waitForSelector("[data-scaffold], [data-workspace], .workspace", { timeout: 20_000 });
      await hideDevChrome(page);
      await settle(page);
      const data = await measure(page, CLIENT_ROLES);
      record(`pc-${spec.name}`, spec.label, data.roles, data.rects, data.gaps);
      await shoot(page, `pc-${spec.name}`);
    } catch (error) {
      errors.push(`[pc/${spec.name}] ${error instanceof Error ? error.message : String(error)}`);
      console.error("failed pc", spec.name, error);
    } finally {
      await page.close();
    }
  }
  await context.close();

  /* ---------------- 管理台：物品表 + 物品详情 Dialog ---------------- */
  context = await browser.newContext({
    viewport: DEVICES.pc.viewport,
    deviceScaleFactor: 1,
    reducedMotion: "reduce",
    colorScheme: "light",
  });

  {
    const page = await context.newPage();
    page.on("pageerror", (error) => errors.push(`[pc/admin-items] ${error.message}`));
    try {
      await page.goto(urlFor("/admin/items", DEVICES.pc), {
        waitUntil: "domcontentloaded",
        timeout: 60_000,
      });
      await page.waitForSelector('[data-testid="admin-console"]', { timeout: 30_000 });
      await page.waitForSelector(".adm-table__body .adm-table__row", { timeout: 30_000 });
      await settle(page, 900);
      const tableData = await measure(page, ADMIN_ROLES);
      record("pc-admin-items", "管理台物品表", tableData.roles, tableData.rects, tableData.gaps);
      await shoot(page, "pc-admin-items");

      const row = page.locator(".adm-table__body .adm-table__row").first();
      await row.click();
      await page.waitForSelector('[data-testid="admin-inspector"]', { timeout: 15_000 });
      await page.waitForSelector('[data-testid="admin-item-editor-name"]', { timeout: 15_000 });
      await settle(page, 700);
      const dialogData = await measure(page, ADMIN_ROLES);
      record(
        "pc-admin-item-dialog",
        "管理台物品详情 Dialog",
        dialogData.roles,
        dialogData.rects,
        dialogData.gaps,
      );
      await shoot(page, "pc-admin-item-dialog");

      // 右栏是独立滚动区：补一张短字段区（价格/条码）的可见状态，作为宽度对齐证据。
      const rightPane = page.locator(".desk-dialog__body--split > :last-child");
      await rightPane.evaluate((element) => {
        element.scrollTop = 560;
      });
      await page.waitForTimeout(350);
      await shoot(page, "pc-admin-item-dialog-fields");
    } catch (error) {
      errors.push(`[pc/admin-items] ${error instanceof Error ? error.message : String(error)}`);
      console.error("failed admin items", error);
    } finally {
      await page.close();
    }
  }

  /* ---------------- 管理台：设置页 ---------------- */
  {
    const page = await context.newPage();
    page.on("pageerror", (error) => errors.push(`[pc/admin-settings] ${error.message}`));
    try {
      await page.goto(urlFor("/admin/settings", DEVICES.pc), {
        waitUntil: "domcontentloaded",
        timeout: 60_000,
      });
      await page.waitForSelector('[data-testid="admin-console"]', { timeout: 30_000 });
      await page.waitForSelector('[data-testid="admin-settings"]', { timeout: 30_000 });
      await settle(page, 900);
      const data = await measure(page, ADMIN_SETTINGS_ROLES);
      record("pc-admin-settings", "管理台设置", data.roles, data.rects, data.gaps);
      await shoot(page, "pc-admin-settings");
    } catch (error) {
      errors.push(`[pc/admin-settings] ${error instanceof Error ? error.message : String(error)}`);
      console.error("failed admin settings", error);
    } finally {
      await page.close();
    }
  }

  await context.close();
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
      expectations: EXPECTED_SIZE,
      stats,
      failures,
      geometryFailures,
      errors,
    },
    null,
    2,
  )}\n`,
  "utf8",
);

if (PHASE === "after") {
  let previous = null;
  try {
    previous = JSON.parse(
      await readFile(
        path.join(path.dirname(OUT), "before", "metrics.json"),
        "utf8",
      ),
    );
  } catch {
    // 没有 before 也可以独立验收 after。
  }
  if (previous) {
    const comparison = stats.map((entry) => {
      const before = previous.stats?.find((candidate) => candidate.id === entry.id);
      return {
        id: entry.id,
        label: entry.label,
        roles: Object.fromEntries(
          Object.keys(entry.roles).map((role) => [
            role,
            {
              before: before?.roles?.[role]?.fontSize ?? null,
              after: entry.roles[role]?.fontSize ?? null,
              beforeLine: before?.roles?.[role]?.lineHeight ?? null,
              afterLine: entry.roles[role]?.lineHeight ?? null,
            },
          ]),
        ),
        rects: entry.rects,
      };
    });
    await writeFile(
      path.join(OUT, "comparison.json"),
      `${JSON.stringify(comparison, null, 2)}\n`,
      "utf8",
    );
  }
}

console.log(
  `wrote ${metricsPath} (${stats.length} entries, ${failures.length} role failures, ${geometryFailures.length} geometry failures, ${errors.length} errors)`,
);
for (const failure of failures) console.error("ROLE FAIL", failure);
for (const failure of geometryFailures) console.error("GEOMETRY FAIL", failure);
for (const error of errors) console.error("ERROR", error);

if (failures.length > 0 || geometryFailures.length > 0 || errors.length > 0) process.exitCode = 1;
