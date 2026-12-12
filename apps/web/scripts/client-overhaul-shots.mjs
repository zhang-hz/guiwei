/**
 * 客户端逐页深度截图与 UI 指标（task-207）。
 *
 * 目的：在真实 API/账号/数据上，用 iPhone 390×844 复测
 * Home/Spaces/Rooms/NewCabinet/Add/AddEdit/Item/Cabinet/Find/Scan/Notifications/
 * Inbox/Trash/Import/Family/Install/Join/Onboarding 的布局、字号、截断、命中区、
 * 空态与弹层；并对模型生成 → 预览确认做一次真实链路复验。
 *
 * 命中区口径与 `ui-hit-truncation-shots.mjs` 一致：视觉盒 ∪ 指针可交互伪元素，
 * 再与滚动容器/视口求交；因此 32pt 视觉 chip 由 L1 的 44pt 伪元素扩展后不再误报。
 *
 * 用法（API/Web/Worker 已由真实环境启动）：
 *   $env:GUIWEI_E2E_LOGIN_ID=...; $env:GUIWEI_E2E_PASSWORD=...
 *   node apps/web/scripts/client-overhaul-shots.mjs --base=http://127.0.0.1:5207
 *   node apps/web/scripts/client-overhaul-shots.mjs --skip-model
 *
 * 账号可放在仓库外 env 文件：--account-env C:\Data\Code\secrets\task207.env
 * 产出：docs/progress/shots/client-overhaul/after/*.png、metrics.json。
 * 不写业务数据（仅模型生成旅程会创建一个可清理的测试家庭模型）。
 */

import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

import { launchIsolatedBrowser } from "./isolated-browser.mjs";
import { canonicalContext } from "../../../tests/e2e/device-matrix.mjs";

const REPO_ROOT = path.resolve(import.meta.dirname, "..", "..", "..");
const arg = (name, fallback = "") => {
  const prefix = `--${name}=`;
  return (process.argv.find((entry) => entry.startsWith(prefix)) ?? "").slice(prefix.length) || fallback;
};
const BASE = arg("base", process.env.GUIWEI_AUDIT_BASE_URL ?? "http://127.0.0.1:5207").replace(/\/+$/u, "");
const ACCOUNT_ENV = arg("account-env", process.env.GUIWEI_E2E_ACCOUNT_ENV ?? "");
const SKIP_MODEL = process.argv.includes("--skip-model");
const OUT_DIR = path.join(REPO_ROOT, "docs/progress/shots/client-overhaul/after");
const METRICS_PATH = path.join(REPO_ROOT, "docs/progress/shots/client-overhaul/metrics.json");

/** 解析 KEY=VALUE env；值不打印。 */
async function readEnvFile(filePath) {
  const entries = new Map();
  const text = await readFile(filePath, "utf8");
  for (const line of text.replace(/^\uFEFF/u, "").split(/\r?\n/u)) {
    const match = /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/u.exec(line.trim());
    if (!match) continue;
    let value = match[2].trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    entries.set(match[1], value);
  }
  return entries;
}

const accountEnv = ACCOUNT_ENV ? await readEnvFile(ACCOUNT_ENV) : new Map();
const LOGIN_ID = process.env.GUIWEI_E2E_LOGIN_ID ?? accountEnv.get("GUIWEI_E2E_LOGIN_ID") ?? "";
const PASSWORD = process.env.GUIWEI_E2E_PASSWORD ?? accountEnv.get("GUIWEI_E2E_PASSWORD") ?? "";
if (!LOGIN_ID || !PASSWORD) throw new Error("缺少 GUIWEI_E2E_LOGIN_ID/PASSWORD（env 或 --account-env）");

const index = [];
const networkErrors = [];
const pageErrors = [];
let sequence = 0;

/** QA/后台任务可能长时间占用唯一浏览器；锁释放前等待重试，绝不并发。 */
async function launchWithRetry(maxMinutes = 120) {
  const deadline = Date.now() + maxMinutes * 60_000;
  for (;;) {
    try {
      return await launchIsolatedBrowser();
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (!message.includes("已有隔离浏览器")) throw error;
      if (Date.now() > deadline) throw error;
      console.log(`[client-overhaul] 浏览器被占用，30s 后重试：${message.slice(0, 120)}`);
      await new Promise((resolve) => setTimeout(resolve, 30_000));
    }
  }
}

async function login(context) {
  const response = await fetch(`${BASE}/api/v1/auth/login/password`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ loginId: LOGIN_ID, password: PASSWORD }),
  });
  if (response.status !== 200) throw new Error(`登录失败 HTTP ${response.status}`);
  const cookie = (response.headers.getSetCookie?.() ?? []).find((entry) =>
    entry.startsWith("__Host-guiwei_sid="),
  );
  if (!cookie) throw new Error("登录响应缺少 __Host-guiwei_sid");
  const cookieHeader = cookie.split(";")[0];
  await context.setExtraHTTPHeaders({ cookie: cookieHeader });
  return cookieHeader;
}

async function getJson(cookieHeader, urlPath) {
  const response = await fetch(`${BASE}/api/v1${urlPath}`, { headers: { cookie: cookieHeader } });
  if (response.status !== 200) throw new Error(`GET ${urlPath} → ${response.status}`);
  return response.json();
}

/** 滚动到元素并留出 sticky 导航的可见空间。 */
async function scrollTo(page, selector) {
  await page.evaluate((target) => {
    const element = document.querySelector(target);
    element?.scrollIntoView({ block: "center", behavior: "instant" });
  }, selector);
  await page.waitForTimeout(350);
}

/** 当前视口 UI 指标：命中区 / 截断 / 字号 / 横向溢出。 */
async function collectMetrics(page, id) {
  return page.evaluate((pageId) => {
    const visible = (element) => {
      if (!element || !element.isConnected) return false;
      const style = getComputedStyle(element);
      if (style.display === "none" || style.visibility === "hidden") return false;
      const box = element.getBoundingClientRect();
      return box.width > 0.5 && box.height > 0.5;
    };
    const rectOf = (element) => {
      const box = element.getBoundingClientRect();
      return {
        left: box.left,
        top: box.top,
        right: box.right,
        bottom: box.bottom,
        width: box.width,
        height: box.height,
      };
    };
    const round = (value) => Math.round(value * 10) / 10;
    const labelOf = (element) =>
      (
        element.getAttribute("aria-label") ||
        element.getAttribute("title") ||
        element.textContent ||
        ""
      )
        .trim()
        .slice(0, 60);

    const clipOf = (element) => {
      let left = 0;
      let top = 0;
      let right = window.innerWidth;
      let bottom = window.innerHeight;
      let ancestor = element.parentElement;
      while (ancestor) {
        const style = getComputedStyle(ancestor);
        if (/hidden|clip|auto|scroll/u.test(style.overflowX + style.overflowY)) {
          const box = rectOf(ancestor);
          left = Math.max(left, box.left);
          right = Math.min(right, box.right);
          top = Math.max(top, box.top);
          bottom = Math.min(bottom, box.bottom);
        }
        ancestor = ancestor.parentElement;
      }
      return { left, top, right, bottom };
    };

    /** ::after/::before 中用于扩热区的绝对定位层（min 44）。 */
    const pseudoSize = (element) => {
      let width = 0;
      let height = 0;
      for (const pseudo of ["::before", "::after"]) {
        const style = getComputedStyle(element, pseudo);
        if (!style.content || style.content === "none" || style.content === "normal") continue;
        if (style.display === "none" || style.pointerEvents === "none") continue;
        if (style.position !== "absolute" && style.position !== "fixed") continue;
        width = Math.max(width, Number.parseFloat(style.minWidth) || 0);
        height = Math.max(height, Number.parseFloat(style.minHeight) || 0);
      }
      return { width, height };
    };

    const hitArea = (element) => {
      const box = rectOf(element);
      const pseudo = pseudoSize(element);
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
      const clip = clipOf(element);
      const visibleBox = {
        left: Math.max(expanded.left, clip.left),
        right: Math.min(expanded.right, clip.right),
        top: Math.max(expanded.top, clip.top),
        bottom: Math.min(expanded.bottom, clip.bottom),
      };
      return {
        width: box.width,
        height: box.height,
        hitWidth: Math.max(0, visibleBox.right - visibleBox.left),
        hitHeight: Math.max(0, visibleBox.bottom - visibleBox.top),
        expanded,
        clip,
        hasPseudo: pseudo.width >= 44 || pseudo.height >= 44,
        fullyVisible:
          expanded.left >= clip.left - 0.5 &&
          expanded.right <= clip.right + 0.5 &&
          expanded.top >= clip.top - 0.5 &&
          expanded.bottom <= clip.bottom + 0.5,
        centerInside:
          clip.left <= centerX && centerX <= clip.right && clip.top <= centerY && centerY <= clip.bottom,
      };
    };

    /** 有效命中区四边取点，确认伪元素/控件真的能被 pointer 命中。 */
    const probe = (element, area) => {
      const box = area.expanded;
      const centerX = (box.left + box.right) / 2;
      const centerY = (box.top + box.bottom) / 2;
      let hits = 0;
      for (const point of [
        { x: box.left + 1.5, y: centerY },
        { x: box.right - 1.5, y: centerY },
        { x: centerX, y: box.top + 1.5 },
        { x: centerX, y: box.bottom - 1.5 },
      ]) {
        if (point.x < 0 || point.y < 0 || point.x > innerWidth || point.y > innerHeight) continue;
        const node = document.elementFromPoint(point.x, point.y);
        if (node && (element.contains(node) || node === element)) hits += 1;
      }
      return hits;
    };

    const chipEntries = [...document.querySelectorAll(".chip")]
      .filter(visible)
      .map((chip) => {
        const area = hitArea(chip);
        return {
          text: labelOf(chip),
          visual: `${round(area.width)}×${round(area.height)}`,
          effective: `${round(area.hitWidth)}×${round(area.hitHeight)}`,
          ariaPressed: chip.getAttribute("aria-pressed"),
          hasPseudo: area.hasPseudo,
          probeHits: probe(chip, area),
          inScroller: Boolean(chip.closest(".chips-scroller__track")),
        };
      });

    const controls = [...document.querySelectorAll(
      "button, a[href], input:not([type='hidden']), select, textarea, [role='button'], [role='tab'], [role='switch'], .switch",
    )].filter((element) => {
      if (!visible(element) || element.matches(":disabled, [aria-disabled='true']")) return false;
      const box = element.getBoundingClientRect();
      return box.width >= 1 || box.height >= 1;
    });
    const smallTargets = [];
    for (const element of controls) {
      const area = hitArea(element);
      if (!area.centerInside || !area.fullyVisible) continue;
      if (area.hitWidth >= 43.5 && area.hitHeight >= 43.5) continue;
      smallTargets.push({
        tag: element.tagName.toLowerCase(),
        cls: String(element.className || "").split(/\s+/u).filter(Boolean).slice(0, 3).join("."),
        label: labelOf(element),
        visual: `${round(area.width)}×${round(area.height)}`,
        effective: `${round(area.hitWidth)}×${round(area.hitHeight)}`,
        hasPseudo: area.hasPseudo,
      });
      if (smallTargets.length >= 30) break;
    }

    const truncations = [];
    for (const element of document.querySelectorAll(
      "h1, h2, h3, p, span, strong, small, a, button, label, dt, dd, li",
    )) {
      if (!visible(element)) continue;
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
        overflowHidden && style.whiteSpace === "nowrap" && element.scrollWidth > element.clientWidth + 1;
      const vertical = overflowHidden && clamp > 0 && element.scrollHeight > element.clientHeight + 1;
      if (!horizontal && !vertical) continue;
      const control = element.closest("button, a[href], [role='button'], [role='tab']");
      const fullText =
        element.getAttribute("title") ||
        element.getAttribute("aria-label") ||
        control?.getAttribute("title") ||
        control?.getAttribute("aria-label") ||
        element.closest("[title]")?.getAttribute("title") ||
        element.closest("[aria-label]")?.getAttribute("aria-label") ||
        null;
      truncations.push({
        tag: element.tagName.toLowerCase(),
        cls: String(element.className || "").split(/\s+/u).filter(Boolean).slice(0, 3).join("."),
        text: ownText.slice(0, 60),
        axis: horizontal ? "x" : "y",
        mode: clamp > 0 ? "line-clamp" : style.textOverflow === "ellipsis" ? "ellipsis" : "hidden",
        hasFullText: Boolean(fullText),
        inControl: Boolean(control),
      });
    }

    const titleSelectors = [
      ".page-head__title",
      ".screen__nav-title",
      ".model-studio-title",
      ".item-title",
      "h1",
    ];
    let titleElement = null;
    for (const selector of titleSelectors) {
      titleElement = [...document.querySelectorAll(selector)].find(visible) ?? null;
      if (titleElement) break;
    }

    const sheet = [...document.querySelectorAll("[role='dialog'], .sheet")].find(visible) ?? null;
    return {
      page: pageId,
      url: window.location.href,
      viewport: { width: innerWidth, height: innerHeight, dpr: devicePixelRatio },
      title: titleElement
        ? {
            text: (titleElement.textContent ?? "").trim().slice(0, 60),
            fontSize: Number.parseFloat(getComputedStyle(titleElement).fontSize),
          }
        : null,
      horizontalOverflow: Math.max(0, document.documentElement.scrollWidth - innerWidth),
      pageState: document.querySelector("[data-state]")?.getAttribute("data-state") ?? null,
      sheetOpen: Boolean(sheet),
      chips: chipEntries,
      smallTargets,
      truncations: truncations.slice(0, 50),
      truncationCount: truncations.length,
      truncationWithoutFullText: truncations.filter((entry) => !entry.hasFullText).length,
      controlTruncationWithoutFullText: truncations.filter((entry) => entry.inControl && !entry.hasFullText)
        .length,
    };
  }, id);
}

async function snapshot(page, id, label, extra = {}) {
  sequence += 1;
  const file = path.join(OUT_DIR, `${String(sequence).padStart(3, "0")}-${id}.png`);
  await page.screenshot({ path: file });
  const metrics = await collectMetrics(page, id);
  index.push({
    id,
    label,
    screenshot: path.relative(REPO_ROOT, file).replace(/\\/gu, "/"),
    metrics,
    ...extra,
  });
  console.log(
    `[client-overhaul] ${label} · ${path.basename(file)} · 小热区 ${metrics.smallTargets.length} · 截断 ${metrics.truncationCount}（缺全文 ${metrics.truncationWithoutFullText}）`,
  );
}

async function goto(page, route, selector) {
  await page.goto(`${BASE}${route}`, { waitUntil: "domcontentloaded", timeout: 30_000 });
  await page.waitForSelector(selector, { timeout: 30_000 });
  await Promise.race([page.evaluate(() => document.fonts.ready).catch(() => undefined), page.waitForTimeout(2500)]);
  await page.waitForTimeout(450);
}

async function capturePages(page, data) {
  const pages = [
    { id: "home", route: "/", selector: '[data-testid="home-screen"]', label: "首页" },
    { id: "spaces", route: "/spaces", selector: '[data-testid="spaces-screen"]', label: "空间" },
    { id: "rooms", route: "/rooms", selector: '[data-testid="rooms-screen"]', label: "房间管理" },
    { id: "new-cabinet", route: "/new-cabinet", selector: '[data-testid="new-cabinet-preview"]', label: "新建柜子" },
    { id: "add", route: "/add", selector: '[data-testid="add-screen"]', label: "添加物品入口" },
    { id: "add-form", route: "/add?stage=form", selector: '[data-testid="add-form"]', label: "添加物品表单" },
    { id: "find", route: "/find", selector: '[data-testid="find-screen"]', label: "找物" },
    { id: "scan", route: "/scan", selector: '[data-testid="scan-screen"]', label: "扫码" },
    { id: "notifications", route: "/notifications", selector: '[data-testid="notifications-screen"]', label: "提醒中心" },
    { id: "inbox", route: "/inbox", selector: '[data-testid="inbox-screen"]', label: "待归位" },
    { id: "trash", route: "/trash", selector: '[data-testid="trash-screen"]', label: "回收站" },
    { id: "import", route: "/import", selector: '[data-testid="model-studio"]', label: "模型生成工作室" },
    { id: "family", route: "/family", selector: '[data-testid="family-screen"]', label: "家庭" },
    { id: "install", route: "/install", selector: '[data-testid="install-screen"]', label: "安装引导" },
    { id: "join-invalid", route: "/join/invalid-token", selector: '[data-testid="join-screen"]', label: "邀请无效" },
    {
      id: "onboarding-redirect",
      route: "/onboarding",
      selector: '[data-testid="onboarding-passkey"], [data-testid="home-screen"]',
      label: "登录/引导（已登录访问）",
    },
  ];
  if (data.itemId) {
    pages.splice(6, 0, {
      id: "add-edit",
      route: `/add?edit=${data.itemId}`,
      selector: '[data-testid="add-form"]',
      label: "编辑物品",
    });
    pages.splice(7, 0, {
      id: "item",
      route: `/items/${data.itemId}`,
      selector: '[data-testid="item-detail"]',
      label: "物品详情",
    });
  }
  if (data.cabinetId) {
    const suffix = data.cellKey ? `?cell=${encodeURIComponent(data.cellKey)}` : "";
    pages.splice(8, 0, {
      id: "cabinet",
      route: `/cabinets/${data.cabinetId}${suffix}`,
      selector: '[data-testid="cabinet-scene"]',
      label: "柜体",
    });
  }

  for (const spec of pages) {
    await goto(page, spec.route, spec.selector);
    await snapshot(page, spec.id, spec.label);
    if (spec.id === "add-edit" || spec.id === "add-form") {
      await scrollTo(page, '[aria-label="分类"]');
      await snapshot(page, `${spec.id}-category`, `${spec.label} · 分类 chip`);
    }
    if (spec.id === "item") {
      await scrollTo(page, '[data-testid="item-model-panel"]');
      await snapshot(page, "item-model", "物品详情 · 模型区");
    }
    if (spec.id === "notifications") {
      await page.locator('[data-testid="notifications-preferences"]').click({ timeout: 10_000 });
      await page.waitForSelector('[data-testid="notifications-preferences-sheet"]', { timeout: 10_000 });
      await page.waitForTimeout(300);
      await snapshot(page, "notifications-preferences", "提醒中心 · 偏好弹层", {
        preferenceRows: await page.evaluate(() =>
          [...document.querySelectorAll('[data-testid^="notify-pref-row-"]')].map((row) => {
            const caption = row.querySelector(".reminder-row__caption");
            const style = caption ? getComputedStyle(caption) : null;
            return {
              text: row.textContent?.trim().slice(0, 80) ?? "",
              captionTitle: caption?.getAttribute("title") ?? null,
              lineClamp: style ? Number.parseInt(style.webkitLineClamp || "0", 10) || 0 : 0,
            };
          }),
        ),
      });
      await page.keyboard.press("Escape").catch(() => undefined);
    }
    if (spec.id === "scan") {
      await page.locator('[data-testid="scan-manual-open"]').click({ timeout: 10_000 });
      await page.waitForSelector('[data-testid="scan-manual-sheet"]', { timeout: 10_000 });
      await snapshot(page, "scan-manual", "扫码 · 手动输入弹层");
    }
    if (spec.id === "find") {
      await page.locator('[data-testid="find-mode-ai"]').click({ timeout: 10_000 }).catch(() => undefined);
      await page.waitForTimeout(400);
      await snapshot(page, "find-ai", "找物 · AI 模式");
    }
    if (spec.id === "spaces") {
      const roomTitles = await page.evaluate(() =>
        [...document.querySelectorAll(".room-card__name")].map((node) => ({
          text: node.textContent?.trim() ?? "",
          title: node.getAttribute("title"),
        })),
      );
      index.at(-1).roomCardTitles = roomTitles;
    }
    if (spec.id === "cabinet") {
      await page.waitForTimeout(1800);
      await snapshot(page, "cabinet-scene", "柜体 · 3D 场景");
    }
  }
}

/** 未登录上下文：/onboarding 只有匿名才展示登录方式，不能复用已登录会话。 */
async function captureSignedOutOnboarding(browser) {
  const context = await browser.newContext({
    ...canonicalContext("iphone"),
    locale: "zh-CN",
    timezoneId: "Asia/Shanghai",
    colorScheme: "light",
  });
  const page = await context.newPage();
  page.setDefaultTimeout(25_000);
  try {
    await goto(
      page,
      "/onboarding",
      '[data-testid="onboarding-passkey"], [data-testid="onboarding-password-entry"], [data-testid="onboarding-preparing"]',
    );
    await page.waitForSelector(
      '[data-testid="onboarding-passkey"], [data-testid="onboarding-password-entry"]',
      { timeout: 20_000 },
    );
    await snapshot(page, "onboarding", "登录/引导（未登录）");
  } finally {
    await context.close().catch(() => undefined);
  }
}

/** 模型生成 → 等待人工确认 → 预览卡（真实任务/真实 API）。 */
async function captureModelJourney(page) {
  await goto(page, "/import", '[data-testid="model-studio"]');
  const name = `task207 审查模型 ${Date.now().toString(36)}`;
  await page.locator('[data-testid="model-name"]').fill(name);
  await page.locator('[data-testid="model-description"]').fill("绿色藤编收纳篮，方形，带提手；用于核对生成预览与家庭确认。");
  const modelResponses = [];
  const onResponse = (response) => {
    if (!response.url().includes("/api/v1/models")) return;
    modelResponses.push({ url: response.url(), status: response.status(), method: response.request().method() });
  };
  page.on("response", onResponse);
  try {
    await page.locator('[data-testid="model-generate-submit"]').click({ timeout: 15_000 });
    const deadline = Date.now() + 4 * 60_000;
    let outcome = null;
    while (Date.now() < deadline) {
      if (await page.locator('[data-testid="model-review"]').isVisible().catch(() => false)) {
        outcome = "review";
        break;
      }
      if (await page.locator('[data-testid="model-generation-failed"]').isVisible().catch(() => false)) {
        outcome = "failed";
        break;
      }
      const state = await page.locator('[data-testid="model-studio"]').getAttribute("data-state").catch(() => null);
      if (state === "error") {
        outcome = "error";
        break;
      }
      await page.waitForTimeout(1500);
    }
    await page.waitForTimeout(600);
    const bodyText = await page.locator("body").innerText().catch(() => "");
    const review = {
      outcome,
      name,
      modelResponses,
      detailRequests: modelResponses.filter((entry) => /\/models\/[^/]+$/u.test(entry.url.split("?")[0] ?? "")),
      body: bodyText.slice(0, 1200),
    };
    await snapshot(page, "model-journey", `模型生成 · ${outcome ?? "超时"}`, { model: review });

    if (outcome === "review") {
      const confirm = page.locator('[data-testid="model-confirm"]');
      if ((await confirm.count()) > 0 && !(await confirm.isDisabled())) {
        await confirm.click({ timeout: 10_000 });
        await page.waitForTimeout(1200);
        await snapshot(page, "model-confirmed", "模型 · 确认预览后");
      }
    }
  } finally {
    page.off("response", onResponse);
  }
}

async function main() {
  await mkdir(OUT_DIR, { recursive: true });
  const browser = await launchWithRetry();
  const context = await browser.newContext({
    ...canonicalContext("iphone"),
    locale: "zh-CN",
    timezoneId: "Asia/Shanghai",
    colorScheme: "light",
  });
  const page = await context.newPage();
  page.setDefaultTimeout(25_000);
  page.on("pageerror", (error) => pageErrors.push(error.message));
  page.on("response", (response) => {
    const status = response.status();
    if (status < 400 || status === 401 || status === 404) return;
    networkErrors.push({
      status,
      method: response.request().method(),
      url: response.url(),
    });
  });

  try {
    const cookieHeader = await login(context);
    await goto(page, "/", '[data-testid="home-screen"]');
    const items = await getJson(cookieHeader, "/items?limit=20");
    const item = (items.items ?? []).find((entry) => entry.cabinetId) ?? items.items?.[0] ?? null;
    const tree = await getJson(cookieHeader, "/locations/tree");
    const firstCabinet = tree.rooms?.flatMap((room) => room.cabinets ?? [])[0] ?? null;
    const firstCell = firstCabinet?.cells?.find((cell) => cell.itemCount > 0) ?? firstCabinet?.cells?.[0] ?? null;
    const data = {
      itemId: item?.id ?? null,
      itemName: item?.name ?? null,
      cabinetId: item?.cabinetId ?? firstCabinet?.id ?? null,
      cellKey: item?.cellKey ?? firstCell?.key ?? null,
      rooms: tree.rooms?.length ?? 0,
    };
    index.push({ id: "fixtures", label: "真实数据夹具", data });

    await capturePages(page, data);
    await captureSignedOutOnboarding(browser);
    if (!SKIP_MODEL) await captureModelJourney(page);

    await writeFile(
      METRICS_PATH,
      `${JSON.stringify(
        {
          generatedAt: new Date().toISOString(),
          baseUrl: BASE,
          device: "iphone 390×844 @3x",
          account: LOGIN_ID.replace(/[a-z0-9]{4}$/u, "****"),
          data,
          screenshots: index.filter((entry) => entry.screenshot).length,
          pageErrors,
          networkErrors,
          entries: index,
        },
        null,
        2,
      )}\n`,
      "utf8",
    );
    console.log(`[client-overhaul] 完成：${index.filter((entry) => entry.screenshot).length} 张，指标 ${path.relative(REPO_ROOT, METRICS_PATH)}`);
  } finally {
    await context.close().catch(() => undefined);
    await browser.close().catch(() => undefined);
  }
}

main().catch((error) => {
  console.error(`[client-overhaul] 失败：${error?.stack ?? error}`);
  process.exitCode = 1;
});
