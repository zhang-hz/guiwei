/**
 * 字体 / 控件 / TabBar 的前后截图与计算样式采集（隔离 WebKit）。
 *
 * 用法：
 *   node scripts/ui-typography-shots.mjs --phase=after
 *   node scripts/ui-typography-shots.mjs --phase=before
 *
 * 产出：
 * - docs/progress/shots/ui-typography/<phase>/*.png
 * - docs/progress/shots/ui-typography/<phase>/metrics.json
 *
 * 覆盖 iPhone 390×844 与 PC 1440×900 的 Home / Family / Add / Item / Manage。
 * iPhone 注入 47/34pt 安全区（headless WebKit 不提供真实 env()），
 * 用于验证 TabBar 与 Home 指示条的距离；真实安全区仍需真机复核。
 */
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";

import { launchIsolatedBrowser } from "./isolated-browser.mjs";

const BASE = process.env.UI_SHOT_BASE ?? "http://127.0.0.1:5177";
const PHASE = (process.argv.find((arg) => arg.startsWith("--phase=")) ?? "--phase=after").slice(
  "--phase=".length,
);
const OUT = path.resolve(
  import.meta.dirname,
  "../../../docs/progress/shots/ui-typography",
  PHASE,
);

const IPHONE = {
  viewport: { width: 390, height: 844 },
  deviceScaleFactor: 2,
  isMobile: true,
  hasTouch: true,
};
const PC = {
  viewport: { width: 1440, height: 900 },
  deviceScaleFactor: 1,
  isMobile: false,
  hasTouch: false,
};

/** 代表页面；clickManual 用于进入 Add 的手动填写表单。 */
const PAGES = [
  { name: "iphone-home", device: "iphone", route: "/" },
  { name: "iphone-family", device: "iphone", route: "/family" },
  { name: "iphone-add", device: "iphone", route: "/add" },
  { name: "iphone-add-form", device: "iphone", route: "/add", clickManual: true },
  { name: "iphone-item", device: "iphone", route: "/items/item-preview-camping" },
  { name: "pc-home", device: "pc", route: "/" },
  { name: "pc-family", device: "pc", route: "/family" },
  { name: "pc-add", device: "pc", route: "/add" },
  { name: "pc-add-form", device: "pc", route: "/add", clickManual: true },
  { name: "pc-item", device: "pc", route: "/items/item-preview-camping" },
  { name: "pc-admin", device: "pc", route: "/admin" },
  { name: "pc-admin-items", device: "pc", route: "/admin/items" },
];

const browser = await launchIsolatedBrowser();
const metrics = [];
const errors = [];

async function settle(page, delay = 1400) {
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(delay);
}

for (const spec of PAGES) {
  const profile = spec.device === "iphone" ? IPHONE : PC;
  const context = await browser.newContext({
    ...profile,
    reducedMotion: "reduce",
    colorScheme: "light",
  });
  const page = await context.newPage();
  page.on("pageerror", (error) => errors.push(`[${spec.name}] ${error.message}`));
  const device = spec.device === "iphone" ? "iphone" : "desktop";
  const url = `${BASE}${spec.route}?mood=porcelain&still=1&device=${device}`;
  try {
    await page.goto(url, { waitUntil: "networkidle", timeout: 60_000 });
    await page.waitForSelector("[data-scaffold], [data-testid='admin-console'], .adm-console", {
      timeout: 20_000,
    });
    if (spec.device === "iphone") {
      await page.evaluate(() => {
        const app = document.querySelector(".app");
        if (!app) return;
        app.style.setProperty("--safe-top", "47px");
        app.style.setProperty("--safe-bottom", "34px");
      });
    }
    await settle(page);
    if (spec.clickManual) {
      const manual = page.getByRole("button", { name: /手动填写/u }).first();
      if ((await manual.count()) > 0) {
        await manual.click({ timeout: 3000 }).catch(() => undefined);
        await settle(page, 900);
      }
    }

    const data = await page.evaluate(() => {
      const visible = (element) => {
        const rect = element.getBoundingClientRect();
        const style = getComputedStyle(element);
        return (
          rect.width > 0 &&
          rect.height > 0 &&
          style.visibility !== "hidden" &&
          style.display !== "none"
        );
      };
      const describe = (element) => {
        if (!element) return null;
        const rect = element.getBoundingClientRect();
        const style = getComputedStyle(element);
        return {
          tag: element.tagName.toLowerCase(),
          cls: String(element.className).split(/\s+/).filter(Boolean).slice(0, 3).join(" "),
          text: (element.textContent ?? "").trim().slice(0, 32),
          fontSize: style.fontSize,
          lineHeight: style.lineHeight,
          fontWeight: style.fontWeight,
          height: Math.round(rect.height * 10) / 10,
          width: Math.round(rect.width * 10) / 10,
          top: Math.round(rect.top * 10) / 10,
        };
      };
      const bySelector = (selector) =>
        [...document.querySelectorAll(selector)].filter(visible).slice(0, 4).map(describe);

      const app = document.querySelector(".app");
      const tabbar = document.querySelector(".tabbar");
      const glass = document.querySelector(".tabbar__glass");
      const indicator = document.querySelector(".home-indicator");
      const tabbarRect = tabbar?.getBoundingClientRect() ?? null;
      const glassRect = glass?.getBoundingClientRect() ?? null;

      return {
        selectors: {
          pageTitle: bySelector(
            ".page-head__title, .home-greeting, .item-name, .adm-header__title, .add-head__title",
          ),
          sectionTitle: bySelector(
            ".section-header__title, .card-section__title, .setting-block__title, .adm-panel__title, .add-section__title, .form-section__title",
          ),
          labels: bySelector(
            ".form-label, .form-field__label, .adm-field__label, .settings-row__label",
          ),
          inputs: bySelector(
            ".form-input, .form-textarea, .settings-row__input, .search__input, .adm-input, .add-lots__input, .model-form__input, .model-form__textarea, .adm-filterbar__select, .adm-filterbar__search-input, .cat-form__spec-row input, .con-layout__field input",
          ),
          body: bySelector(".list-row__title, .t-body, .adm-table__cell, .item-body"),
          inputsAll: [...document.querySelectorAll("input, textarea, select")]
            .filter(visible)
            .slice(0, 12)
            .map(describe),
        },
        tabbarRect: tabbarRect
          ? {
              top: Math.round(tabbarRect.top * 10) / 10,
              bottom: Math.round(tabbarRect.bottom * 10) / 10,
              left: Math.round(tabbarRect.left * 10) / 10,
              right: Math.round(tabbarRect.right * 10) / 10,
              glassLeft: glassRect ? Math.round(glassRect.left * 10) / 10 : null,
              glassRight: glassRect ? Math.round(glassRect.right * 10) / 10 : null,
              glassRadius: glass ? getComputedStyle(glass).borderRadius : null,
              indicatorTop: indicator
                ? Math.round(indicator.getBoundingClientRect().top * 10) / 10
                : null,
              viewportBottom: window.innerHeight,
              safeBottom: app ? getComputedStyle(app).getPropertyValue("--safe-bottom").trim() : null,
              appRadius: app ? getComputedStyle(app).borderRadius : null,
            }
          : null,
        fontTokens: Object.fromEntries(
          ["--t-headline", "--t-body", "--t-control", "--t-label", "--t-footnote", "--t-caption"].map(
            (name) => [name, getComputedStyle(document.documentElement).getPropertyValue(name).trim()],
          ),
        ),
      };
    });

    metrics.push({ ...spec, ...data });
    await mkdir(OUT, { recursive: true });
    await page.screenshot({ path: path.join(OUT, `${spec.name}.png`) });
    console.log("shot", spec.name);
  } catch (error) {
    errors.push(`[${spec.name}] ${error instanceof Error ? error.message : String(error)}`);
    console.error("failed", spec.name, error instanceof Error ? error.message : error);
  } finally {
    await context.close();
  }
}

await browser.close();
await mkdir(OUT, { recursive: true });
await writeFile(
  path.join(OUT, "metrics.json"),
  `${JSON.stringify({ generatedAt: new Date().toISOString(), phase: PHASE, metrics, errors }, null, 2)}\n`,
  "utf8",
);
console.log(`wrote ${path.join(OUT, "metrics.json")}`);
