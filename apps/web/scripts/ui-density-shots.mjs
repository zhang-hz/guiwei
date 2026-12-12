/**
 * 排版层级与密度审计：全量截图 + 计算样式指标（隔离 WebKit）。
 *
 * 用法：
 *   node scripts/ui-density-shots.mjs --phase=after
 *   node scripts/ui-density-shots.mjs --phase=before --base=http://127.0.0.1:5178
 *
 * 产出：
 * - docs/progress/shots/ui-density/<phase>/<device>/*.png
 * - docs/progress/shots/ui-density/<phase>/metrics.json
 *
 * 覆盖：iPhone 390×844 每页首屏/滚动 50%/页尾 + 主弹层/空态/错误态；
 * iPad 834×1194、PC 1440×900 的代表页首屏。指标包括实际字号、页面高度、
 * TabBar/FAB 遮挡、横向溢出、<44pt 控件、截断与滚动末端呼吸。
 *
 * 浏览器单实例：只通过 launchIsolatedBrowser() 启动；QA 占用时等待重试，不并发。
 */
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

import { launchIsolatedBrowser } from "./isolated-browser.mjs";

const PHASE = (process.argv.find((arg) => arg.startsWith("--phase=")) ?? "--phase=after").slice(
  "--phase=".length,
);
const BASE =
  (process.argv.find((arg) => arg.startsWith("--base=")) ?? "").slice("--base=".length) ||
  process.env.UI_SHOT_BASE ||
  "http://127.0.0.1:5177";
const DEVICE_FILTER = (process.argv.find((arg) => arg.startsWith("--device=")) ?? "")
  .slice("--device=".length)
  .split(",")
  .filter(Boolean);
const PAGE_FILTER = (process.argv.find((arg) => arg.startsWith("--pages=")) ?? "")
  .slice("--pages=".length)
  .split(",")
  .filter(Boolean);
const OUT = path.resolve(
  import.meta.dirname,
  "../../../docs/progress/shots/ui-density",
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
  "ipad-portrait": {
    viewport: { width: 834, height: 1194 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
    safe: { top: "24px", bottom: "20px" },
    deviceParam: "ipad-portrait",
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

/** 14 个代表页；empty/error/query 用于可复现的状态入口。 */
const PAGES = [
  { name: "home", route: "/", label: "首页" },
  { name: "family", route: "/family", label: "家庭与安全" },
  { name: "add", route: "/add", label: "添加物品入口" },
  { name: "add-form", route: "/add", label: "添加物品表单", setup: "add-manual" },
  { name: "item", route: "/items/item-preview-camping", label: "物品详情" },
  { name: "item-missing", route: "/items/does-not-exist", label: "物品详情空/错误态", state: "error" },
  { name: "spaces", route: "/spaces", label: "空间" },
  { name: "find", route: "/find", label: "找物" },
  { name: "rooms", route: "/rooms", label: "房间管理" },
  { name: "cabinet", route: "/cabinets/cab-hall-shoe", label: "柜体场景" },
  { name: "inbox", route: "/inbox", label: "待归位" },
  { name: "trash", route: "/trash", label: "回收站空态" },
  { name: "notifications", route: "/notifications", label: "提醒中心" },
  { name: "scan", route: "/scan", label: "扫码" },
  { name: "import", route: "/import", label: "模型工作室" },
  { name: "manage", route: "/admin", label: "管理台", pcOnly: true },
];

/** `?slow=1` 延迟预览数据，专门截取 PageState loading 骨架。 */
const LOADING = [
  { name: "home-loading", route: "/", label: "首页加载态", extra: "slow=1" },
  { name: "spaces-loading", route: "/spaces", label: "空间加载态", extra: "slow=1" },
  { name: "item-loading", route: "/items/item-preview-camping", label: "物品详情加载态", extra: "slow=1" },
];

const OVERLAYS = [
  {
    name: "add-location-sheet",
    route: "/add",
    label: "添加-位置选择 Sheet",
    setup: "add-manual",
    trigger: '[data-testid="add-location"]',
    waitFor: '[data-testid="sheet-dialog"]',
  },
  {
    name: "item-take-sheet",
    route: "/items/item-preview-camping",
    label: "物品-取用 Sheet",
    trigger: '[data-testid="inventory-action-take"]',
    waitFor: '[data-testid="inventory-take-amount"]',
  },
  {
    name: "family-password-sheet",
    route: "/family",
    label: "家庭-修改密码 Sheet",
    setup: "family-security",
    trigger: '[data-testid="family-password"]',
    waitFor: '[data-testid="family-password-sheet"]',
  },
  {
    name: "trash-empty",
    route: "/trash",
    label: "回收站-空态",
  },
  {
    name: "scan-manual-sheet",
    route: "/scan",
    label: "扫码-手动条码 Sheet",
    trigger: '[data-testid="scan-manual-open"]',
    waitFor: '[data-testid="scan-manual-sheet"]',
  },
  {
    name: "admin-command-palette",
    route: "/admin",
    label: "管理台-命令面板",
    pcOnly: true,
    keyboard: "Control+k",
    waitFor: '[data-testid="admin-command-palette"]',
  },
];

const IPHONE_ONLY_PAGES = new Set(
  PAGES.filter((page) => !page.pcOnly).map((page) => page.name),
);
const IPAD_PAGES = new Set(["home", "family", "add", "item", "spaces", "find", "manage"]);
const PC_PAGES = new Set(["home", "family", "add", "item", "spaces", "find", "manage", "notifications"]);

const metrics = [];
const errors = [];
let sequence = 0;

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

async function settle(page, delay = 900) {
  // 字体加载失败时 document.fonts.ready 可能长期不结束；最多等 3s，截图以实际回退字体为准。
  await Promise.race([
    page.evaluate(() => document.fonts.ready).catch(() => undefined),
    page.waitForTimeout(3000),
  ]);
  await page.waitForTimeout(delay);
}

function urlFor(route, device, extra = "") {
  const [pathname, query = ""] = route.split("?");
  const params = new URLSearchParams(query);
  params.set("mood", "porcelain");
  params.set("still", "1");
  params.set("device", device.deviceParam);
  if (extra) {
    for (const [key, value] of new URLSearchParams(extra)) params.set(key, value);
  }
  return `${BASE}${pathname}?${params.toString()}`;
}

/** 设备预览开关与性能 HUD 只是开发壳层，不属于产品界面；截图前隐藏。 */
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

/** 采集当前视口指标；选择器只用于诊断，不参与产品逻辑。 */
async function collect(page) {
  return page.evaluate(() => {
    const visible = (element) => {
      const style = getComputedStyle(element);
      const rect = element.getBoundingClientRect();
      return style.visibility !== "hidden" && style.display !== "none" && rect.width > 0 && rect.height > 0;
    };
    const describe = (element) => {
      if (!element) return null;
      const rect = element.getBoundingClientRect();
      const style = getComputedStyle(element);
      return {
        tag: element.tagName.toLowerCase(),
        cls: String(element.className).split(/\s+/).filter(Boolean).slice(0, 3).join(" "),
        text: (element.textContent ?? "").trim().slice(0, 48),
        fontSize: Number.parseFloat(style.fontSize),
        lineHeight: Number.parseFloat(style.lineHeight) || null,
        fontWeight: Number(style.fontWeight),
        letterSpacing: style.letterSpacing,
        color: style.color,
        width: Math.round(rect.width * 10) / 10,
        height: Math.round(rect.height * 10) / 10,
        top: Math.round(rect.top * 10) / 10,
        bottom: Math.round(rect.bottom * 10) / 10,
      };
    };
    const first = (selector) =>
      [...document.querySelectorAll(selector)].find(visible) ?? null;
    const many = (selector, limit = 4) =>
      [...document.querySelectorAll(selector)].filter(visible).slice(0, limit).map(describe);

    const rectOf = (selector) => {
      const element = document.querySelector(selector);
      if (!element || !visible(element)) return null;
      const rect = element.getBoundingClientRect();
      return {
        top: Math.round(rect.top * 10) / 10,
        bottom: Math.round(rect.bottom * 10) / 10,
        left: Math.round(rect.left * 10) / 10,
        right: Math.round(rect.right * 10) / 10,
        width: Math.round(rect.width * 10) / 10,
        height: Math.round(rect.height * 10) / 10,
      };
    };

    const scroller = document.querySelector("[data-scroll-root]");
    const scrollTop = scroller?.scrollTop ?? window.scrollY;
    const contentHeight = scroller?.scrollHeight ?? document.documentElement.scrollHeight;
    const clientHeight = scroller?.clientHeight ?? window.innerHeight;

    const tabbar = rectOf("nav[aria-label='主导航'], .tabbar");
    const fab = rectOf(".home-fab, .fab");
    const chromeRects = [tabbar, fab].filter(Boolean);
    const insideChrome = (element) =>
      Boolean(element.closest(".tabbar, .home-fab, .app-chrome, .screen__dock"));

    const intersects = (a, b) =>
      a && b && !(a.bottom <= b.top || a.top >= b.bottom || a.right <= b.left || a.left >= b.right);

    const interactive = [...document.querySelectorAll("button, a[href], input, select, textarea, [role='button']")]
      .filter((element) => visible(element) && !insideChrome(element));
    const underChrome = interactive
      .filter((element) => chromeRects.some((chrome) => intersects(element.getBoundingClientRect(), chrome)))
      .slice(0, 20)
      .map((element) => ({
        label: (element.getAttribute("aria-label") ?? element.textContent ?? "").trim().slice(0, 30),
        ...rectOfElement(element),
      }));

    /** 视觉尺寸之外，读取 L1 命中区伪元素补足后的有效尺寸（HIG 44pt）。 */
    const hitArea = (element, box) => {
      const before = getComputedStyle(element, "::before");
      const after = getComputedStyle(element, "::after");
      const minWidth = Math.max(
        Number.parseFloat(before.minWidth) || 0,
        Number.parseFloat(after.minWidth) || 0,
      );
      const minHeight = Math.max(
        Number.parseFloat(before.minHeight) || 0,
        Number.parseFloat(after.minHeight) || 0,
      );
      return {
        width: Math.max(box.width, minWidth),
        height: Math.max(box.height, minHeight),
      };
    };
    const smallControls = interactive
      .map((element) => ({ element, box: element.getBoundingClientRect() }))
      .map(({ element, box }) => ({ element, box, hit: hitArea(element, box) }))
      .filter(({ hit }) => hit.width < 44 || hit.height < 44)
      .slice(0, 30)
      .map(({ element, box, hit }) => ({
        label: (element.getAttribute("aria-label") ?? element.textContent ?? "").trim().slice(0, 30),
        tag: element.tagName.toLowerCase(),
        width: Math.round(box.width),
        height: Math.round(box.height),
        hitWidth: Math.round(hit.width),
        hitHeight: Math.round(hit.height),
      }));

    const textNodes = [...document.querySelectorAll("h1,h2,h3,p,span,strong,small,a,button")]
      .filter(visible);
    const truncated = textNodes
      .filter((element) => element.scrollWidth > element.clientWidth + 1)
      .slice(0, 20)
      .map((element) => ({
        tag: element.tagName.toLowerCase(),
        text: (element.textContent ?? "").trim().slice(0, 40),
        clientWidth: element.clientWidth,
        scrollWidth: element.scrollWidth,
      }));

    /** 内容末端：滚动视口内最后一个可见区块的 bottom（不含底部 padding）。 */
    const blocks = [...document.querySelectorAll("[data-scroll-root] > .page-column > *, [data-scroll-root] .card-section, [data-scroll-root] .list-group")]
      .filter(visible)
      .map((element) => element.getBoundingClientRect())
      .filter((rect) => rect.height > 8);
    const lastBlockBottom = blocks.length
      ? Math.round(Math.max(...blocks.map((rect) => rect.bottom)) * 10) / 10
      : null;
    const chromeTop = chromeRects.length
      ? Math.round(Math.min(...chromeRects.map((rect) => rect.top)) * 10) / 10
      : null;
    const bottomGap =
      lastBlockBottom !== null && chromeTop !== null
        ? Math.round((chromeTop - lastBlockBottom) * 10) / 10
        : lastBlockBottom !== null
          ? Math.round((window.innerHeight - lastBlockBottom) * 10) / 10
          : null;

    const fontGroups = {
      pageTitle: first(
        ".page-head__title, .page-head h1, .home-greeting, .screen__nav-title, .adm-header__title, .model-studio-title",
      ),
      heroTitle: first(".add-hero__title, .item-title"),
      sectionTitle: first(
        ".card-section__title, .card-section__toggle-label, .section-header__title, .family-subhead__title, .state-panel__title, .adm-panel__title",
      ),
      body: first(".list-row__title, .settings-row__value, .item-body, .adm-table__cell"),
      label: first(".form-field__label, .form-label, .settings-row__label, .adm-field__label"),
      caption: first(
        ".list-row__caption, .page-head__caption, .card-section__hint, .card-section__toggle-summary, .screen__nav-subtitle",
      ),
      control: first("input:not([type='range']):not([type='checkbox']):not([type='radio']), textarea, select"),
      button: first(".btn, .notify-action, .item-lists-action"),
    };

    return {
      title: document.title,
      fonts: Object.fromEntries(
        Object.entries(fontGroups).map(([key, element]) => [key, describe(element)]),
      ),
      fontTokens: Object.fromEntries(
        [
          "--t-display",
          "--t-title-1",
          "--t-title-2",
          "--t-title-3",
          "--t-headline",
          "--t-body",
          "--t-control",
          "--t-label",
          "--t-footnote",
          "--t-caption",
          "--t-badge",
          "--t-tab",
        ].map((token) => [token, getComputedStyle(document.documentElement).getPropertyValue(token).trim()]),
      ),
      viewport: {
        width: window.innerWidth,
        height: window.innerHeight,
        dpr: window.devicePixelRatio,
      },
      scroll: {
        scrollTop: Math.round(scrollTop),
        contentHeight,
        clientHeight,
        max: Math.max(0, contentHeight - clientHeight),
        atBottom: Math.round(scrollTop + clientHeight) >= contentHeight - 1,
      },
      horizontalOverflow: Math.max(0, document.documentElement.scrollWidth - window.innerWidth),
      tabbar,
      fab,
      tabbarFabOverlap: intersects(tabbar, fab),
      underChrome,
      smallControls,
      truncated,
      lastBlockBottom,
      chromeTop,
      bottomGap,
      visibleText: many("h1, h2, h3, .page-head__caption", 8),
    };

    function rectOfElement(element) {
      const rect = element.getBoundingClientRect();
      return {
        top: Math.round(rect.top * 10) / 10,
        bottom: Math.round(rect.bottom * 10) / 10,
        left: Math.round(rect.left * 10) / 10,
        right: Math.round(rect.right * 10) / 10,
        width: Math.round(rect.width * 10) / 10,
        height: Math.round(rect.height * 10) / 10,
      };
    }
  });
}

async function snap(page, spec, state, { saveMetrics = true } = {}) {
  sequence += 1;
  const directory = path.join(OUT, spec.device);
  await mkdir(directory, { recursive: true });
  const file = path.join(
    directory,
    `${String(sequence).padStart(3, "0")}-${spec.name}-${state}.png`,
  );
  await page.screenshot({ path: file });
  const entry = {
    id: `${spec.device}-${spec.name}-${state}`,
    phase: PHASE,
    device: spec.device,
    page: spec.name,
    label: spec.label,
    state,
    route: spec.route,
    url: page.url(),
    screenshot: path.relative(path.resolve(import.meta.dirname, "../../.."), file).replace(/\\/gu, "/"),
    metrics: saveMetrics ? await collect(page) : null,
  };
  metrics.push(entry);
  console.log("shot", entry.id);
  return entry;
}

async function scrollTo(page, percent) {
  await page.evaluate((value) => {
    const scroller = document.querySelector("[data-scroll-root]");
    if (scroller) {
      const max = Math.max(0, scroller.scrollHeight - scroller.clientHeight);
      scroller.scrollTop = Math.round((max * value) / 100);
    } else {
      const max = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
      window.scrollTo(0, Math.round((max * value) / 100));
    }
  }, percent);
  await page.waitForTimeout(260);
}

async function openPage(context, device, spec) {
  const page = await context.newPage();
  page.on("pageerror", (error) => errors.push(`[${spec.name}] ${error.message}`));
  await page.goto(urlFor(spec.route, device), { waitUntil: "domcontentloaded", timeout: 60_000 });
  await page.waitForSelector("[data-scaffold], [data-workspace], .workspace, .adm-console", {
    timeout: 20_000,
  });
  await hideDevChrome(page);
  await applySafeArea(page, device);
  await settle(page);
  if (spec.setup === "add-manual") {
    const manual = page.locator('[data-testid="add-manual-entry"]').first();
    if ((await manual.count()) > 0) {
      await manual.click({ timeout: 5000 }).catch(() => undefined);
      await page.waitForSelector('[data-testid="add-form"]', { timeout: 10_000 }).catch(() => undefined);
      await settle(page, 600);
    }
  }
  return page;
}

async function runPage(deviceKey, spec) {
  const device = DEVICES[deviceKey];
  const context = await browser.newContext({
    viewport: device.viewport,
    deviceScaleFactor: device.deviceScaleFactor,
    isMobile: device.isMobile,
    hasTouch: device.hasTouch,
    reducedMotion: "reduce",
    colorScheme: "light",
  });
  try {
    const page = await openPage(context, device, spec);
    const positions = deviceKey === "iphone" ? [0, 50, 100] : [0];
    for (const percent of positions) {
      await scrollTo(page, percent);
      await snap(
        page,
        { device: deviceKey, ...spec },
        percent === 0 ? "first" : percent === 50 ? "mid" : "bottom",
      );
    }
  } catch (error) {
    errors.push(`[${deviceKey}/${spec.name}] ${error instanceof Error ? error.message : String(error)}`);
    console.error("failed", deviceKey, spec.name, error instanceof Error ? error.message : error);
  } finally {
    await context.close();
  }
}

async function runLoading(deviceKey, spec) {
  const device = DEVICES[deviceKey];
  const context = await browser.newContext({
    viewport: device.viewport,
    deviceScaleFactor: device.deviceScaleFactor,
    isMobile: device.isMobile,
    hasTouch: device.hasTouch,
    reducedMotion: "reduce",
    colorScheme: "light",
  });
  try {
    const page = await context.newPage();
    await page.goto(urlFor(spec.route, device, spec.extra), {
      waitUntil: "domcontentloaded",
      timeout: 60_000,
    });
    await page.waitForSelector("[data-scaffold]", { timeout: 20_000 });
    await hideDevChrome(page);
    await applySafeArea(page, device);
    // 预览数据延迟 1.5s；这里只等骨架完成首帧，不等待数据。
    await page.waitForTimeout(120);
    await snap(page, { device: deviceKey, ...spec }, "loading");
  } catch (error) {
    errors.push(`[${deviceKey}/${spec.name}] ${error instanceof Error ? error.message : String(error)}`);
    console.error("failed loading", deviceKey, spec.name, error instanceof Error ? error.message : error);
  } finally {
    await context.close();
  }
}

async function runOverlay(deviceKey, spec) {
  const device = DEVICES[deviceKey];
  const context = await browser.newContext({
    viewport: device.viewport,
    deviceScaleFactor: device.deviceScaleFactor,
    isMobile: device.isMobile,
    hasTouch: device.hasTouch,
    reducedMotion: "reduce",
    colorScheme: "light",
  });
  try {
    const page = await context.newPage();
    await page.goto(urlFor(spec.route, device), { waitUntil: "domcontentloaded", timeout: 60_000 });
    await page.waitForSelector("[data-scaffold], [data-workspace], .workspace, .adm-console", {
      timeout: 20_000,
    });
    await hideDevChrome(page);
    await applySafeArea(page, device);
    await settle(page);
    if (spec.setup === "add-manual") {
      const manual = page.locator('[data-testid="add-manual-entry"]').first();
      if ((await manual.count()) > 0) {
        await manual.click({ timeout: 5000 }).catch(() => undefined);
        await page.waitForSelector('[data-testid="add-form"]', { timeout: 10_000 }).catch(() => undefined);
        await settle(page, 500);
      }
    }
    if (spec.setup === "family-security") {
      const toggle = page.locator('[data-testid="family-security"] .card-section__toggle').first();
      if ((await toggle.count()) > 0) {
        await toggle.click({ timeout: 5000 }).catch(() => undefined);
        await settle(page, 500);
      }
    }
    if (spec.keyboard) {
      await page.keyboard.press(spec.keyboard);
    } else if (spec.trigger) {
      const trigger = page.locator(spec.trigger).first();
      if ((await trigger.count()) === 0) {
        metrics.push({
          id: `${deviceKey}-${spec.name}`,
          phase: PHASE,
          device: deviceKey,
          page: spec.name,
          label: spec.label,
          state: "overlay",
          skipped: "trigger 不存在",
        });
        return;
      }
      await trigger.click({ timeout: 8000 }).catch(() => undefined);
    }
    if (spec.waitFor) {
      await page.waitForSelector(spec.waitFor, { timeout: 8000 }).catch(() => undefined);
    }
    await page.waitForTimeout(400);
    await snap(page, { device: deviceKey, name: spec.name, label: spec.label, route: spec.route }, "overlay");
  } catch (error) {
    errors.push(`[${deviceKey}/${spec.name}] ${error instanceof Error ? error.message : String(error)}`);
    console.error("failed overlay", deviceKey, spec.name, error instanceof Error ? error.message : error);
  } finally {
    await context.close();
  }
}

const deviceAllowed = (device) => DEVICE_FILTER.length === 0 || DEVICE_FILTER.includes(device);
const pageAllowed = (name) => PAGE_FILTER.length === 0 || PAGE_FILTER.includes(name);

try {
  for (const pageSpec of PAGES) {
    if (!deviceAllowed("iphone") || !pageAllowed(pageSpec.name)) continue;
    if (pageSpec.pcOnly) continue;
    await runPage("iphone", pageSpec);
  }
  for (const pageSpec of PAGES) {
    if (!deviceAllowed("ipad-portrait") || !pageAllowed(pageSpec.name)) continue;
    if (!IPAD_PAGES.has(pageSpec.name) || pageSpec.pcOnly) continue;
    await runPage("ipad-portrait", pageSpec);
  }
  for (const pageSpec of PAGES) {
    if (!deviceAllowed("pc") || !pageAllowed(pageSpec.name)) continue;
    if (!PC_PAGES.has(pageSpec.name)) continue;
    await runPage("pc", pageSpec);
  }
  for (const overlay of OVERLAYS) {
    if (!pageAllowed(overlay.name)) continue;
    if (overlay.pcOnly) {
      if (deviceAllowed("pc")) await runOverlay("pc", overlay);
    } else if (deviceAllowed("iphone")) {
      await runOverlay("iphone", overlay);
    }
  }
  for (const loading of LOADING) {
    if (!pageAllowed(loading.name)) continue;
    if (deviceAllowed("iphone")) await runLoading("iphone", loading);
  }
} finally {
  await browser.close();
}

await mkdir(OUT, { recursive: true });
const metricsPath = path.join(OUT, "metrics.json");
/** 局部重跑（--pages/--device）时合并旧指标，避免把全量审计缩成子集。 */
let merged = metrics;
let mergedErrors = errors;
if (DEVICE_FILTER.length > 0 || PAGE_FILTER.length > 0) {
  try {
    const previous = JSON.parse(await readFile(metricsPath, "utf8"));
    const captured = new Set(metrics.map((entry) => entry.id));
    merged = [...previous.metrics.filter((entry) => !captured.has(entry.id)), ...metrics];
    mergedErrors = [...new Set([...(previous.errors ?? []), ...errors])];
  } catch {
    // 首次运行没有可合并的指标文件。
  }
}
await writeFile(
  metricsPath,
  `${JSON.stringify(
    {
      generatedAt: new Date().toISOString(),
      phase: PHASE,
      base: BASE,
      metrics: merged,
      errors: mergedErrors,
    },
    null,
    2,
  )}\n`,
  "utf8",
);
console.log(`wrote ${metricsPath} (${merged.length} entries, ${mergedErrors.length} errors)`);
if (errors.length > 0) process.exitCode = 1;
