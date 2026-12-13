/**
 * 44pt 命中区 / 文本截断 / 页面标题 审计与 before-after 截图（task-188）。
 *
 * 与 `ui-full-audit.mjs` 的差别：命中区按「有效命中区」计量——元素视觉盒 + 指针可交互的
 * 伪元素覆盖层，并按滚动容器/视口裁剪。视觉矩形 <44 但伪元素把可点区域补到 ≥44 的控件
 * 不再算失败；这与 L1 `layout-invariants.css` 的命中区约定一致。
 *
 * 用法：
 *   node apps/web/scripts/ui-hit-truncation-shots.mjs --phase=before
 *   node apps/web/scripts/ui-hit-truncation-shots.mjs --phase=after --pages=home,rooms
 *   node apps/web/scripts/ui-hit-truncation-shots.mjs --phase=before --device=pc
 *
 * 产出：
 * - docs/progress/shots/ui-hit-truncation/<phase>/<device>/*.png
 * - docs/progress/shots/ui-hit-truncation/<phase>/metrics.json
 *
 * 浏览器单实例：只通过 launchIsolatedBrowser() 启动；锁被占用时等待重试，绝不并发。
 */
import { mkdir, writeFile } from "node:fs/promises";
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
/** 额外在滚动 50%/100% 采集命中区/截断（截图仍只取首屏），用于覆盖首屏之下的控件。 */
const SCROLL_CHECK = process.argv.includes("--scroll");
const OUT = path.resolve(import.meta.dirname, "../../../docs/progress/shots/ui-hit-truncation", PHASE);

const DEVICES = {
  iphone: {
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 3,
    isMobile: true,
    hasTouch: true,
    safe: { top: "47px", bottom: "34px" },
    deviceParam: "iphone",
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

/** 代表页；`setup` 用于打开表单/面板，只读，不写业务数据。 */
const PAGES = [
  { id: "home", route: "/", label: "首页" },
  { id: "spaces", route: "/spaces", label: "空间" },
  { id: "rooms", route: "/rooms", label: "房间管理" },
  { id: "new-cabinet", route: "/new-cabinet", label: "新建柜子" },
  { id: "notifications", route: "/notifications", label: "提醒中心" },
  { id: "inbox", route: "/inbox", label: "待归位" },
  { id: "trash", route: "/trash", label: "回收站" },
  { id: "add", route: "/add", label: "添加物品" },
  { id: "add-form", route: "/add", label: "添加物品表单", setup: "add-form" },
  { id: "item", route: "/items/item-preview-camping", label: "物品详情" },
  { id: "family", route: "/family", label: "家庭" },
  { id: "find", route: "/find", label: "找物" },
  { id: "import", route: "/import", label: "模型生成" },
  { id: "manage", route: "/admin", label: "管理台总览", devices: ["pc"] },
  { id: "manage-items", route: "/admin/items", label: "管理台物品", devices: ["pc"] },
];

const metrics = [];
const errors = [];
let sequence = 0;

/** QA 可能长期占用唯一浏览器；锁释放前每 30s 重试，绝不并发。 */
async function launchWithRetry(maxMinutes = 120) {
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

function urlFor(route, device) {
  const [pathname, query = ""] = route.split("?");
  const params = new URLSearchParams(query);
  params.set("mood", "porcelain");
  params.set("still", "1");
  params.set("device", device.deviceParam);
  return `${BASE}${pathname}?${params.toString()}`;
}

/** 设备预览开关/性能 HUD 只是开发壳层，不属于产品界面；截图与审计都排除。 */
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

async function settle(page, delay = 800) {
  await Promise.race([
    page.evaluate(() => document.fonts.ready).catch(() => undefined),
    page.waitForTimeout(3000),
  ]);
  await page.waitForTimeout(delay);
}

/**
 * 采集当前视口指标。命中区 = 视觉盒与「指针可交互、绝对定位、最小 44」伪元素的并集，
 * 再按祖先裁剪容器与视口求交；同时用 elementFromPoint 探测覆盖层是否真的能命中。
 */
async function collect(page, spec, deviceKey) {
  return page.evaluate(
    ({ spec: pageSpec, deviceKey: device }) => {
      const visible = (element) => {
        if (!element || !element.isConnected) return false;
        const style = getComputedStyle(element);
        if (style.display === "none" || style.visibility === "hidden") return false;
        if (Number.parseFloat(style.opacity || "1") === 0) return false;
        const box = element.getBoundingClientRect();
        return box.width > 0.5 && box.height > 0.5;
      };
      const rectOf = (element) => {
        const box = element.getBoundingClientRect();
        return { left: box.left, top: box.top, right: box.right, bottom: box.bottom, width: box.width, height: box.height };
      };
      const round = (value) => Math.round(value * 10) / 10;
      const describe = (element) =>
        element
          ? `${element.tagName.toLowerCase()}.${String(element.className || "")
              .split(/\s+/)
              .filter(Boolean)
              .slice(0, 4)
              .join(".")}`
          : "unknown";
      const labelOf = (element) =>
        (element.getAttribute("aria-label") ||
          element.getAttribute("title") ||
          element.closest("[aria-label]")?.getAttribute("aria-label") ||
          element.closest("[title]")?.getAttribute("title") ||
          element.textContent ||
          "")
          .trim()
          .slice(0, 48);

      const inDevChrome = (element) =>
        Boolean(
          element.closest(
            ".device-switch, .perf-hud, .stage__caption, [data-dev-only], [data-perf-hud]",
          ),
        );

      // ---- 裁剪边界：祖先 overflow hidden/clip/auto/scroll + 视口（不含元素自身盒） ----
      const clipRectOf = (element) => {
        let left = 0;
        let top = 0;
        let right = window.innerWidth;
        let bottom = window.innerHeight;
        const clippers = [];
        let ancestor = element.parentElement;
        while (ancestor) {
          const style = getComputedStyle(ancestor);
          if (/hidden|clip|auto|scroll/u.test(style.overflowX + style.overflowY)) {
            const outer = rectOf(ancestor);
            left = Math.max(left, outer.left);
            right = Math.min(right, outer.right);
            top = Math.max(top, outer.top);
            bottom = Math.min(bottom, outer.bottom);
            clippers.push({
              cls: String(ancestor.className || "").split(/\s+/).filter(Boolean).slice(0, 3).join("."),
              top: round(outer.top),
              bottom: round(outer.bottom),
              overflow: style.overflow,
            });
          }
          ancestor = ancestor.parentElement;
        }
        return { left, top, right, bottom, clippers };
      };

      /** 指针可交互的伪元素命中区（内容存在、绝对定位、未禁用指针）。 */
      const pseudoTarget = (element) => {
        let width = 0;
        let height = 0;
        for (const pseudo of ["::before", "::after"]) {
          const style = getComputedStyle(element, pseudo);
          const content = style.content;
          if (!content || content === "none" || content === "normal") continue;
          if (style.display === "none") continue;
          if (style.pointerEvents === "none") continue;
          if (style.position !== "absolute" && style.position !== "fixed") continue;
          const minWidth = Number.parseFloat(style.minWidth) || 0;
          const minHeight = Number.parseFloat(style.minHeight) || 0;
          if (minWidth < 44 && minHeight < 44) continue;
          width = Math.max(width, minWidth);
          height = Math.max(height, minHeight);
        }
        return { width, height };
      };

      const hitAreaOf = (element) => {
        const box = rectOf(element);
        const pseudo = pseudoTarget(element);
        const centerX = (box.left + box.right) / 2;
        const centerY = (box.top + box.bottom) / 2;
        const width = Math.max(box.width, pseudo.width);
        const height = Math.max(box.height, pseudo.height);
        const expanded = {
          left: centerX - width / 2,
          right: centerX + width / 2,
          top: centerY - height / 2,
          bottom: centerY + height / 2,
        };
        const clip = clipRectOf(element);
        const visibleBox = {
          left: Math.max(expanded.left, clip.left),
          right: Math.min(expanded.right, clip.right),
          top: Math.max(expanded.top, clip.top),
          bottom: Math.min(expanded.bottom, clip.bottom),
        };
        const hitWidth = Math.max(0, visibleBox.right - visibleBox.left);
        const hitHeight = Math.max(0, visibleBox.bottom - visibleBox.top);
        const centerInside =
          clip.left <= centerX && centerX <= clip.right && clip.top <= centerY && centerY <= clip.bottom;
        // 只对「视觉盒与 44pt 命中区都完整落在裁剪容器内」的控件评估命中区：
        // 半截露在滚动视口/横向滚动边缘时，可点区域本来就被裁掉，等用户滚动到完整可见再评估。
        const fullyVisible =
          expanded.left >= clip.left - 0.5 &&
          expanded.right <= clip.right + 0.5 &&
          expanded.top >= clip.top - 0.5 &&
          expanded.bottom <= clip.bottom + 0.5;
        return {
          width: box.width,
          height: box.height,
          hitWidth,
          hitHeight,
          centerInside,
          fullyVisible,
          clip,
          visibleBox,
          hasPseudo: pseudo.width >= 44 || pseudo.height >= 44,
        };
      };

      const isInteractiveNode = (node, owner) => {
        if (!node) return false;
        if (owner.contains(node)) return true;
        const label = node.closest?.("label");
        return label === owner;
      };

      /** 在有效命中区四条边内取 4 点做 elementFromPoint 探测（确认伪元素真的可点）。 */
      const probe = (owner, area) => {
        if (area.hitWidth < 1 || area.hitHeight < 1) return { hits: 0, total: 0 };
        const inset = 1.5;
        const box = area.visibleBox;
        const cx = (box.left + box.right) / 2;
        const cy = (box.top + box.bottom) / 2;
        const points = [
          { x: box.left + inset, y: cy },
          { x: box.right - inset, y: cy },
          { x: cx, y: box.top + inset },
          { x: cx, y: box.bottom - inset },
        ];
        let hits = 0;
        for (const point of points) {
          if (point.x < 0 || point.y < 0 || point.x > window.innerWidth || point.y > window.innerHeight) continue;
          const node = document.elementFromPoint(point.x, point.y);
          if (isInteractiveNode(node, owner)) hits += 1;
        }
        return { hits, total: 4 };
      };

      // ---- 页面标题 ----
      const titleSelectors = [
        ".page-head__title",
        ".page-head h1",
        ".home-greeting",
        ".screen__nav-title",
        ".adm-header__title",
        ".model-studio-title",
        "h1",
      ];
      let titleElement = null;
      let titleSelector = null;
      for (const selector of titleSelectors) {
        titleElement = [...document.querySelectorAll(selector)].find(visible) ?? null;
        if (titleElement) {
          titleSelector = selector;
          break;
        }
      }
      const title = titleElement
        ? {
            text: (titleElement.textContent ?? "").trim().slice(0, 60),
            selector: titleSelector,
            className: String(titleElement.className || ""),
            fontSize: Number.parseFloat(getComputedStyle(titleElement).fontSize),
            lineHeight: Number.parseFloat(getComputedStyle(titleElement).lineHeight) || null,
          }
        : null;

      // ---- 命中区：全部可见原生控件 ----
      const controlSelector =
        "button, a[href], input:not([type='hidden']), select, textarea, [role='button'], [role='tab'], [role='switch'], .switch";
      const controls = [...document.querySelectorAll(controlSelector)].filter((element) => {
        if (!visible(element) || inDevChrome(element)) return false;
        if (element.matches(":disabled, [aria-disabled='true']")) return false;
        if (element.closest(".sr-only, [data-sr-only]")) return false;
        const box = element.getBoundingClientRect();
        if (box.width < 1 && box.height < 1) return false;
        return true;
      });

      const measured = controls.map((element) => {
        // 输入控件可由关联 label 触达：命中区取「控件盒」与「label 盒」中更大的一个。
        // 不能直接用 label 替换控件盒：FormField 的标签在控件上方，只有文本高度。
        const wrappingLabel = element.closest("label");
        const forLabel =
          !wrappingLabel && element.id
            ? [...document.querySelectorAll("label[for]")].find(
                (label) => label.htmlFor === element.id,
              )
            : null;
        const owner = wrappingLabel ?? forLabel ?? element;
        const elementArea = hitAreaOf(element);
        const ownerArea = owner === element ? null : hitAreaOf(owner);
        const useOwner =
          ownerArea !== null &&
          Math.min(ownerArea.hitWidth, ownerArea.hitHeight) >
            Math.min(elementArea.hitWidth, elementArea.hitHeight);
        const target = useOwner ? owner : element;
        const area = useOwner ? ownerArea : elementArea;
        const probeResult = probe(target, area);
        return {
          element,
          owner: target,
          area,
          probe: probeResult,
          tag: element.tagName.toLowerCase(),
          cls: String(element.className || "").split(/\s+/).filter(Boolean).slice(0, 4).join("."),
          ownerCls: String(target.className || "").split(/\s+/).filter(Boolean).slice(0, 4).join("."),
          label: labelOf(element),
          type: element.getAttribute("type") || "",
        };
      });
      const inViewport = measured.filter(
        ({ area }) =>
          area.centerInside &&
          area.fullyVisible &&
          !(area.clip.right - area.clip.left <= 0) &&
          !(area.clip.bottom - area.clip.top <= 0),
      );
      const residual = inViewport
        .filter(({ area }) => area.hitWidth < 44 - 0.5 || area.hitHeight < 44 - 0.5)
        .map(({ area, tag, cls, ownerCls, label, type, probe: probeResult }) => ({
          tag,
          type,
          cls,
          ownerCls,
          label,
          width: round(area.width),
          height: round(area.height),
          hitWidth: round(area.hitWidth),
          hitHeight: round(area.hitHeight),
          clipTop: round(area.clip.top),
          clipBottom: round(area.clip.bottom),
          scrollTop: Math.round(
            (document.querySelector("[data-scroll-root]")?.scrollTop ?? window.scrollY) || 0,
          ),
          clippers: area.clip.clippers,
          hasPseudo: area.hasPseudo,
          probeHits: probeResult.hits,
        }));
      const uncovered = residual.filter(
        (entry) => entry.hitWidth <= entry.width + 0.5 && entry.hitHeight <= entry.height + 0.5,
      );
      const occluded = inViewport
        .filter(({ area, probe: probeResult }) => {
          const enough = area.hitWidth >= 44 - 0.5 && area.hitHeight >= 44 - 0.5;
          return enough && probeResult.total > 0 && probeResult.hits < 2;
        })
        .map(({ tag, cls, label, area, probe: probeResult }) => ({
          tag,
          cls,
          label,
          hitWidth: round(area.hitWidth),
          hitHeight: round(area.hitHeight),
          probeHits: probeResult.hits,
        }));

      // ---- 文本截断 ----
      const textSelector = "h1, h2, h3, p, span, strong, small, a, button, label, dt, dd, li, div";
      const truncations = [];
      for (const element of document.querySelectorAll(textSelector)) {
        if (!visible(element) || inDevChrome(element)) continue;
        const ownText = [...element.childNodes]
          .filter((node) => node.nodeType === Node.TEXT_NODE)
          .map((node) => node.textContent ?? "")
          .join("")
          .trim();
        if (!ownText) continue;
        const style = getComputedStyle(element);
        const clamp = Number.parseInt(style.webkitLineClamp || "0", 10) || 0;
        const overflowHidden = /hidden|clip/u.test(style.overflowX);
        const horizontal =
          overflowHidden &&
          style.whiteSpace === "nowrap" &&
          element.scrollWidth > element.clientWidth + 1;
        const vertical =
          overflowHidden && clamp > 0 && element.scrollHeight > element.clientHeight + 1;
        if (!horizontal && !vertical) continue;
        const control = element.closest("button, a[href], [role='button'], [role='tab'], [role='switch']");
        const fullLabel =
          element.getAttribute("title") ||
          element.getAttribute("aria-label") ||
          control?.getAttribute("title") ||
          control?.getAttribute("aria-label") ||
          element.closest("[title]")?.getAttribute("title") ||
          element.closest("[aria-label]")?.getAttribute("aria-label") ||
          null;
        truncations.push({
          tag: element.tagName.toLowerCase(),
          cls: String(element.className || "").split(/\s+/).filter(Boolean).slice(0, 4).join("."),
          text: ownText.slice(0, 48),
          axis: horizontal ? "x" : "y",
          mode: clamp > 0 ? "line-clamp" : style.textOverflow === "ellipsis" ? "ellipsis" : "hidden",
          isControl: Boolean(control),
          controlLabel: control ? labelOf(control) : null,
          hasFullLabel: Boolean(fullLabel),
        });
      }
      const hiddenTruncation = truncations.filter((entry) => entry.mode === "hidden");
      const controlTruncation = truncations.filter((entry) => entry.isControl);
      const controlWithoutLabel = controlTruncation.filter((entry) => !entry.hasFullLabel);
      const missingAccessibleText = truncations.filter((entry) => !entry.hasFullLabel);

      return {
        page: pageSpec.id,
        label: pageSpec.label,
        device,
        url: window.location.href,
        title,
        titleBelow20: title ? title.fontSize < 20 : null,
        viewport: { width: window.innerWidth, height: window.innerHeight, dpr: window.devicePixelRatio },
        horizontalOverflow: Math.max(0, document.documentElement.scrollWidth - window.innerWidth),
        counts: {
          controls: inViewport.length,
          residualHitArea: residual.length,
          uncoveredHitArea: uncovered.length,
          occluded: occluded.length,
          truncations: truncations.length,
          hiddenTruncation: hiddenTruncation.length,
          controlTruncation: controlTruncation.length,
          controlWithoutLabel: controlWithoutLabel.length,
          missingAccessibleText: missingAccessibleText.length,
        },
        residual: residual.slice(0, 60),
        uncovered: uncovered.slice(0, 40),
        occluded: occluded.slice(0, 30),
        truncations: truncations.slice(0, 60),
        controlWithoutLabel: controlWithoutLabel.slice(0, 30),
        missingAccessibleText: missingAccessibleText.slice(0, 30),
      };
    },
    { spec, deviceKey },
  );
}

function summarize(entries) {
  const scrollEntries = entries.flatMap((entry) => entry.scrollChecks ?? []);
  const totals = {
    pages: entries.length,
    pageTitleBelow20: entries.filter((entry) => entry.titleBelow20 === true).length,
    residualHitArea: entries.reduce((sum, entry) => sum + entry.counts.residualHitArea, 0),
    uncoveredHitArea: entries.reduce((sum, entry) => sum + entry.counts.uncoveredHitArea, 0),
    occluded: entries.reduce((sum, entry) => sum + entry.counts.occluded, 0),
    truncations: entries.reduce((sum, entry) => sum + entry.counts.truncations, 0),
    hiddenTruncation: entries.reduce((sum, entry) => sum + entry.counts.hiddenTruncation, 0),
    controlTruncation: entries.reduce((sum, entry) => sum + entry.counts.controlTruncation, 0),
    controlWithoutLabel: entries.reduce((sum, entry) => sum + entry.counts.controlWithoutLabel, 0),
    missingAccessibleText: entries.reduce((sum, entry) => sum + entry.counts.missingAccessibleText, 0),
    scrollStates: scrollEntries.length,
    scrollResidualHitArea: scrollEntries.reduce((sum, entry) => sum + entry.counts.residualHitArea, 0),
    scrollUncoveredHitArea: scrollEntries.reduce((sum, entry) => sum + entry.counts.uncoveredHitArea, 0),
    scrollTruncations: scrollEntries.reduce((sum, entry) => sum + entry.counts.truncations, 0),
    scrollMissingAccessibleText: scrollEntries.reduce(
      (sum, entry) => sum + entry.counts.missingAccessibleText,
      0,
    ),
  };
  const byClass = new Map();
  for (const entry of entries) {
    for (const control of entry.residual) {
      const key = `${control.tag}.${control.cls}|${control.width}x${control.height}`;
      byClass.set(key, (byClass.get(key) ?? 0) + 1);
    }
  }
  return {
    totals,
    pages: entries.map((entry) => ({
      page: entry.page,
      title: entry.title?.text ?? null,
      titleFont: entry.title?.fontSize ?? null,
      counts: entry.counts,
    })),
    residualByClass: [...byClass.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 60)
      .map(([key, count]) => ({ key, count })),
  };
}

async function openPage(context, device, spec) {
  const page = await context.newPage();
  page.on("pageerror", (error) => errors.push(`[${spec.id}] ${error.message}`));
  await page.goto(urlFor(spec.route, device), { waitUntil: "domcontentloaded", timeout: 60_000 });
  await page.waitForSelector("[data-scaffold], [data-workspace], .adm-console, .workspace", {
    timeout: 30_000,
  });
  await hideDevChrome(page);
  await applySafeArea(page, device);
  await settle(page);
  if (spec.setup === "add-form") {
    const manual = page.locator('[data-testid="add-manual-entry"]').first();
    if ((await manual.count()) > 0) {
      await manual.click({ timeout: 5000 }).catch(() => undefined);
      await page.waitForSelector('[data-testid="add-form"]', { timeout: 10_000 }).catch(() => undefined);
      await settle(page, 500);
    }
  }
  await page.evaluate(() => {
    const scroller = document.querySelector("[data-scroll-root]");
    if (scroller) scroller.scrollTop = 0;
    else window.scrollTo(0, 0);
  });
  await page.waitForTimeout(200);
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
    sequence += 1;
    const directory = path.join(OUT, deviceKey);
    await mkdir(directory, { recursive: true });
    const file = path.join(
      directory,
      `${String(sequence).padStart(2, "0")}-${spec.id}.png`,
    );
    await page.screenshot({ path: file });
    const entry = await collect(page, spec, deviceKey);
    entry.phase = PHASE;
    entry.screenshot = path.relative(path.resolve(import.meta.dirname, "../../.."), file).replace(/\\/gu, "/");
    if (SCROLL_CHECK) {
      entry.scrollChecks = [];
      for (const percent of [50, 100]) {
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
        await page.waitForTimeout(250);
        const scrolled = await collect(page, spec, deviceKey);
        entry.scrollChecks.push({
          percent,
          counts: scrolled.counts,
          residual: scrolled.residual,
          truncations: scrolled.truncations,
        });
      }
    }
    metrics.push(entry);
    console.log(
      `shot ${deviceKey}/${spec.id}: controls=${entry.counts.controls} residual=${entry.counts.residualHitArea} uncovered=${entry.counts.uncoveredHitArea} trunc=${entry.counts.truncations} title=${entry.title?.fontSize ?? "-"}`,
    );
  } catch (error) {
    errors.push(`[${deviceKey}/${spec.id}] ${error instanceof Error ? error.message : String(error)}`);
    console.error("failed", deviceKey, spec.id, error instanceof Error ? error.message : error);
  } finally {
    await context.close();
  }
}

const deviceAllowed = (device) => DEVICE_FILTER.length === 0 || DEVICE_FILTER.includes(device);
const pageAllowed = (page) => PAGE_FILTER.length === 0 || PAGE_FILTER.includes(page);

try {
  for (const deviceKey of ["iphone", "pc"]) {
    if (!deviceAllowed(deviceKey)) continue;
    for (const spec of PAGES) {
      if (!pageAllowed(spec.id)) continue;
      if (spec.devices && !spec.devices.includes(deviceKey)) continue;
      await runPage(deviceKey, spec);
    }
  }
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
      summary: summarize(metrics),
      metrics,
      errors,
    },
    null,
    2,
  )}\n`,
  "utf8",
);
console.log(`wrote ${metricsPath} (${metrics.length} pages, ${errors.length} errors)`);
if (errors.length > 0) process.exitCode = 1;
