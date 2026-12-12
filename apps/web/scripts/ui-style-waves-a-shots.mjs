/**
 * Wave A 推入页（物品详情 / 添加 / 新建柜 / 模型生成 / 房间）材质与 HIG 间距证据。
 *
 * 产出：
 * - `docs/progress/shots/ui-style-waves-a/<phase>/<name>.png`（iPhone 390×844@3x / PC 1440×900@1x）；
 * - 同目录 `metrics.json`：导航底边到首块、卡片间距、内容底部到安全区/滚动末端、
 *   横向溢出与功能层计算材质（nav-circle / sheet / context-menu）。
 *
 * 约束（AGENTS.md §7）：只用 isolated-browser 的 WebKit headless；单实例；finally 关闭。
 * 浏览器被其它测试占用时等待重试，不抢占。
 */
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

import { launchIsolatedBrowser } from "./isolated-browser.mjs";

const BASE = process.env.UI_SHOT_BASE ?? "http://127.0.0.1:5177";
const ROOT = path.resolve(import.meta.dirname, "../../../docs/progress/shots/ui-style-waves-a");

const phaseArg = process.argv.find((arg) => arg.startsWith("--phase="));
const PHASE = phaseArg ? phaseArg.slice("--phase=".length) : "after";
const OUT = path.join(ROOT, PHASE);

/** `--only=a,b` 只重拍指定截图（局部回归时避免全量等待）。 */
const onlyArg = process.argv.find((arg) => arg.startsWith("--only="));
const ONLY = onlyArg ? onlyArg.slice("--only=".length).split(",").map((name) => name.trim()) : [];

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

/** 每张截图：设备、路径、滚动距离、点击序列（选择器 + 可选序号）。 */
const SHOTS = [
  { name: "iphone-item", device: "iphone", path: "/items/item-preview-camping", page: "item" },
  { name: "iphone-item-scrolled", device: "iphone", path: "/items/item-preview-camping", page: "item", scroll: 560 },
  {
    name: "iphone-item-menu",
    device: "iphone",
    path: "/items/item-preview-camping",
    page: "item",
    clicks: [["button[aria-label='更多操作']", 0]],
  },
  { name: "iphone-add-entry", device: "iphone", path: "/add", page: "add" },
  { name: "iphone-add-form", device: "iphone", path: "/add?stage=form", page: "add-form" },
  { name: "iphone-add-form-scrolled", device: "iphone", path: "/add?stage=form", page: "add-form", scroll: 620 },
  {
    name: "iphone-add-location",
    device: "iphone",
    path: "/add?stage=form",
    page: "add-form",
    clicks: [["[data-testid='add-location']", 0]],
  },
  { name: "iphone-new-cabinet", device: "iphone", path: "/new-cabinet", page: "new-cabinet" },
  { name: "iphone-new-cabinet-scrolled", device: "iphone", path: "/new-cabinet", page: "new-cabinet", scroll: 720 },
  { name: "iphone-import", device: "iphone", path: "/import", page: "import" },
  { name: "iphone-import-scrolled", device: "iphone", path: "/import", page: "import", scroll: 520 },
  { name: "iphone-rooms", device: "iphone", path: "/rooms", page: "rooms" },
  {
    name: "iphone-rooms-editor",
    device: "iphone",
    path: "/rooms",
    page: "rooms",
    clicks: [["[data-testid^='room-edit-']", 0]],
  },
  { name: "pc-item", device: "pc", path: "/items/item-preview-camping", page: "item" },
  { name: "pc-add-form", device: "pc", path: "/add?stage=form", page: "add-form" },
  { name: "pc-new-cabinet", device: "pc", path: "/new-cabinet", page: "new-cabinet" },
  { name: "pc-import", device: "pc", path: "/import", page: "import" },
  { name: "pc-rooms", device: "pc", path: "/rooms", page: "rooms" },
];

const browserErrors = [];

/** 每页真正承载「同组卡片」的内容容器：用来测组内 12pt / 组间 24pt。 */
const CONTENT_GAP_SELECTORS = {
  item: ".item-body",
  add: ".add-body",
  "add-form": ".add-body--form",
  "new-cabinet": ".new-cabinet-body",
  import: ".model-studio",
  rooms: ".rooms-list",
};

/** 浏览器被其它测试占用时等待，避免与并发实例冲突。 */
async function launchWhenFree() {
  for (let attempt = 0; attempt < 40; attempt += 1) {
    try {
      return await launchIsolatedBrowser();
    } catch (error) {
      if (!String(error?.message ?? "").includes("已有隔离浏览器")) throw error;
      console.log("browser busy; waiting 15s");
      await new Promise((resolve) => setTimeout(resolve, 15_000));
    }
  }
  throw new Error("等待隔离浏览器超过 10 分钟");
}

/** 页面测量：导航/内容/卡片间距/底部距离/横向溢出/功能层材质。 */
const MEASURE = (contentGapSelector) => {
  const rect = (node) => {
    if (!node) return null;
    const box = node.getBoundingClientRect();
    return {
      top: Math.round(box.top * 10) / 10,
      bottom: Math.round(box.bottom * 10) / 10,
      left: Math.round(box.left * 10) / 10,
      right: Math.round(box.right * 10) / 10,
      width: Math.round(box.width * 10) / 10,
      height: Math.round(box.height * 10) / 10,
    };
  };
  const styleOf = (node, properties) => {
    if (!node) return null;
    const computed = getComputedStyle(node);
    const result = {};
    for (const property of properties) result[property] = computed[property];
    return result;
  };
  const screen = document.querySelector(".screen[data-scaffold]");
  const nav = document.querySelector("[data-scaffold-nav]") ?? document.querySelector("[data-scaffold-header]");
  const body = document.querySelector("[data-scroll-root]");
  const column = body?.querySelector(".page-column") ?? null;
  // 页面通常只有一个内容列包装器；逐层下探到真正的内容块，才能测出卡片间距。
  let contentRoot = column;
  for (let depth = 0; depth < 4 && contentRoot; depth += 1) {
    const elementChildren = Array.from(contentRoot.children).filter(
      (node) => node instanceof HTMLElement && node.getBoundingClientRect().height > 0,
    );
    if (elementChildren.length !== 1) break;
    contentRoot = elementChildren[0];
  }
  const blocks = contentRoot
    ? Array.from(contentRoot.children).filter((node) => {
        if (!(node instanceof HTMLElement)) return false;
        if (node.dataset.scaffoldState !== undefined) return false;
        const box = node.getBoundingClientRect();
        // 8px 以上即视为内容块：提示行（如房间说明）也是导航后的第一块。
        return box.height > 8 && box.width > 0;
      })
    : [];
  const labelWraps = Array.from(document.querySelectorAll(".form-row .form-label, .form-label"))
    .filter((node) => {
      const style = getComputedStyle(node);
      const lineHeight = Number.parseFloat(style.lineHeight) || Number.parseFloat(style.fontSize) * 1.2;
      return node.getBoundingClientRect().height > lineHeight * 1.6;
    })
    .map((node) => node.textContent?.trim() ?? "");
  const sheetNode = document.querySelector(".sheet");
  const gaps = [];
  for (let index = 1; index < blocks.length; index += 1) {
    const previous = blocks[index - 1].getBoundingClientRect();
    const next = blocks[index].getBoundingClientRect();
    gaps.push(Math.round((next.top - previous.bottom) * 10) / 10);
  }
  const first = blocks[0] ?? null;
  const last = blocks[blocks.length - 1] ?? null;
  // 首个块可能是承担 16pt 顶部留白的容器（.add-body / .new-cabinet-body），
  // 用其 padding-top 后的内容起点计算「导航底 → 首块」，避免报成 0。
  const firstTop =
    first !== null
      ? first.getBoundingClientRect().top +
        (Number.parseFloat(getComputedStyle(first).paddingTop) || 0)
      : null;
  // 滚到末端时，最后一个内容块到滚动视口底边的距离（应等于底部安全留白）。
  const lastBottomAtEnd =
    body && last
      ? Math.round(
          (body.getBoundingClientRect().bottom + (body.scrollHeight - body.clientHeight) -
            (last.getBoundingClientRect().bottom + body.scrollTop)) *
            10,
        ) / 10
      : null;
  const glassNode =
    document.querySelector(".screen__nav .nav-circle") ??
    document.querySelector(".icon-circle--glass");
  const sheet = document.querySelector(".sheet");
  const menu = document.querySelector(".item-menu__panel");
  const viewport = { width: window.innerWidth, height: window.innerHeight };
  return {
    viewport,
    pathname: location.pathname + location.search,
    screen: rect(screen),
    nav: rect(nav),
    body: rect(body),
    scroll: body ? { top: body.scrollTop, height: body.scrollHeight, client: body.clientHeight } : null,
    firstContent: first
      ? {
          className: first.className,
          topGapFromNav:
            nav && firstTop !== null
              ? Math.round((firstTop - nav.getBoundingClientRect().bottom) * 10) / 10
              : null,
        }
      : null,
    lastContent: last
      ? {
          className: last.className,
          bottomToBody:
            body && last
              ? Math.round((last.getBoundingClientRect().bottom - body.getBoundingClientRect().bottom) * 10) / 10
              : null,
          hiddenBelowViewport: last
            ? Math.max(0, Math.round((last.getBoundingClientRect().bottom - window.innerHeight) * 10) / 10)
            : null,
        }
      : null,
    blockGaps: gaps.slice(0, 12),
    lastBottomAtEnd,
    contentGapSelector,
    contentGaps: (() => {
      const root = contentGapSelector ? document.querySelector(contentGapSelector) : null;
      if (!root) return null;
      const children = Array.from(root.children).filter(
        (node) => node instanceof HTMLElement && node.getBoundingClientRect().height > 8,
      );
      const values = [];
      for (let index = 1; index < children.length; index += 1) {
        values.push(
          Math.round((children[index].getBoundingClientRect().top - children[index - 1].getBoundingClientRect().bottom) * 10) / 10,
        );
      }
      return values;
    })(),
    horizontalOverflow: Math.max(0, document.documentElement.scrollWidth - window.innerWidth),
    screenMaterial: styleOf(screen, ["background-color", "background-image", "backdrop-filter"]),
    navCircleMaterial: styleOf(glassNode, ["background-image", "backdrop-filter", "box-shadow"]),
    sheetMaterial: styleOf(sheet, ["background-image", "backdrop-filter", "z-index"]),
    sheetRect: rect(sheetNode),
    formLabelWraps: labelWraps,
    menuMaterial: styleOf(menu, ["background-image", "backdrop-filter"]),
    firstBlockCount: blocks.length,
  };
};

const browser = await launchWhenFree();

async function settle(page, delay = 1600) {
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(delay);
}

async function shoot({ name, device, path: routePath, scroll = 0, clicks = [], page: pageKey }) {
  const profile = DEVICES[device];
  if (!profile) throw new Error(`未知设备档：${device}`);
  const context = await browser.newContext({
    ...profile.context,
    reducedMotion: "reduce",
    colorScheme: "light",
  });
  const page = await context.newPage();
  page.on("pageerror", (error) => browserErrors.push(`[${name}] pageerror: ${error.message}`));
  page.on("console", (message) => {
    if (message.type() === "error") browserErrors.push(`[${name}] console: ${message.text()}`);
  });
  const separator = routePath.includes("?") ? "&" : "?";
  const url = `${BASE}${routePath}${separator}mood=porcelain&still=1&device=${profile.device}`;
  await page.goto(url, { waitUntil: "networkidle", timeout: 60_000 });
  await settle(page);
  for (const entry of clicks) {
    const [selector, index = 0] = Array.isArray(entry) ? entry : [entry, 0];
    if ((await page.locator(selector).count()) > index) {
      await page.locator(selector).nth(index).click({ timeout: 3000 }).catch(() => undefined);
      await page.waitForTimeout(700);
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
  const metrics = await page.evaluate(MEASURE, CONTENT_GAP_SELECTORS[pageKey] ?? null);
  await context.close();
  console.log("shot", name);
  return { name, device, pageKey, ...metrics };
}

const selected = ONLY.length > 0 ? SHOTS.filter((shot) => ONLY.includes(shot.name)) : SHOTS;
if (selected.length === 0) throw new Error(`--only 未匹配任何截图：${ONLY.join(",")}`);

const metrics = [];
try {
  for (const shot of selected) {
    metrics.push(await shoot(shot));
  }
} finally {
  await mkdir(OUT, { recursive: true });
  // 局部重拍时保留其它页面的测量记录，避免 metrics.json 被截断。
  let previous = [];
  if (ONLY.length > 0) {
    try {
      previous = JSON.parse(await readFile(path.join(OUT, "metrics.json"), "utf8"));
    } catch {
      previous = [];
    }
  }
  const merged = [...previous.filter((entry) => !metrics.some((next) => next.name === entry.name)), ...metrics];
  merged.sort((left, right) => SHOTS.findIndex((shot) => shot.name === left.name) - SHOTS.findIndex((shot) => shot.name === right.name));
  await writeFile(path.join(OUT, "metrics.json"), `${JSON.stringify(merged, null, 2)}\n`, "utf8");
  await browser.close();
}

if (browserErrors.length > 0) {
  console.log("=== PAGE ERRORS ===");
  for (const error of browserErrors.slice(0, 20)) console.log(error);
} else {
  console.log("=== NO PAGE ERRORS ===");
}
