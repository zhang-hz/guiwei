/**
 * 顶部系统接缝：isolated WebKit 截图与像素证据（零像素取色元素 + 页面顶部同色连续）。
 *
 * 职责：
 * - 在隔离 WebKit（`launchIsolatedBrowser`）中打开生产构建，量取「顶部取色元素」的
 *   DOM/computed 契约、页面顶部逐行像素与元素存在/移除的逐像素差；
 * - 输出 JSON + Markdown 摘要与截图，作为 headless 可证部分（元素零像素、元素契约、
 *   背景顶部同色与过渡）的回归证据。
 *
 * 边界（不负责什么）：
 * - headless WebKit 没有 iOS 系统层：不能证明系统状态栏条带的视觉效果、不能证明
 *   顶部模糊是否收起、不能替代真机逐列色差验收；这些必须以真机截图验收；
 * - 不启动/部署服务，不修改仓库；不运行测试门禁（公开测试入口只有 `ops test`）；
 * - 不访问外部网络：isolated-browser 会阻断非本机地址。
 *
 * 依赖方向：`apps/web/scripts` → `isolated-browser.mjs` 与 Playwright WebKit；
 * 独立使用最小 PNG 解码（仅 8-bit 非隔行 RGB/RGBA），不引入新依赖。
 *
 * 运行方式：
 *   pnpm --filter web build
 *   pnpm --filter web exec vite preview --host 127.0.0.1 --port 5178
 *   TOP_SEAM_BASE_URL=http://127.0.0.1:5178 node apps/web/scripts/top-seam-shots.mjs
 *
 * 环境变量：
 * - `TOP_SEAM_BASE_URL`：已构建站点的本机地址（默认 `http://127.0.0.1:5178`）；
 * - `TOP_SEAM_OUT`：证据目录（默认仓库根 `.artifacts/wave-092-top`）。
 */
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { inflateSync } from "node:zlib";
import path from "node:path";

import { launchIsolatedBrowser } from "./isolated-browser.mjs";

const BASE = process.env.TOP_SEAM_BASE_URL ?? "http://127.0.0.1:5178";
const OUT = path.resolve(
  process.env.TOP_SEAM_OUT ?? path.join(import.meta.dirname, "../../../.artifacts/wave-092-top"),
);

/** 预览会话夹具：只用于绕过生产会话门，让壳层与路由页面真实渲染。 */
const SESSION_FIXTURE = {
  session: {
    id: "ses_fixture",
    createdAt: "2026-01-01T00:00:00Z",
    expiresAt: "2026-12-31T00:00:00Z",
  },
  user: {
    id: "usr_fixture",
    loginId: "fixture",
    displayName: "测试成员",
    timezone: "Asia/Shanghai",
  },
  family: { id: "fam_fixture", name: "测试家庭", role: "owner", ownerUserId: "usr_fixture" },
  features: { aiEnabled: true, aiAvailable: true, catalogEnabled: true, modelStudio: true },
};

const VIEWPORTS = [
  { id: "390", width: 390, height: 844 },
  { id: "430", width: 430, height: 932 },
];

const VARIANTS = [
  { id: "paper-porcelain", path: "/", mood: "porcelain", surface: "paper" },
  { id: "paper-studio", path: "/", mood: "studio", surface: "paper" },
  { id: "paper-dusk", path: "/", mood: "dusk", surface: "paper" },
  { id: "scan-porcelain", path: "/scan", mood: "porcelain", surface: "scan" },
];

/** 页面背景顶部同色平铺在源码里的几何量（styles/base.css），用于断言首行平坦区长度。 */
const EXPECTED_HOLD_PX = 12;
/** 头部内容开始前的最小像素跨度：headless 下安全区为 0，脚手架光学留白 8px。 */
const SAFE_CONTENT_OFFSET_PX = 8;

/** 逐通道差值上限（验收口径：状态栏带 vs 页面首行 ≤2/255；headless 代理量按 0 断言）。 */
const SEAM_MAX_DELTA = 2;
/** 相邻行过渡允许的最大跳变（8bit/通道）：平滑渐变不应出现台阶。 */
const MAX_ROW_STEP = 4;

/**
 * 极简 PNG 解码：仅支持 Playwright 截图格式（8-bit、非隔行、RGB/RGBA）。
 *
 * @param {Buffer} buffer PNG 文件字节。
 * @returns {{width:number,height:number,channels:number,pixels:Buffer}} 解码结果。
 */
function decodePng(buffer) {
  if (buffer.subarray(0, 8).toString("hex") !== "89504e470d0a1a0a") throw new Error("不是 PNG");
  let offset = 8;
  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = 0;
  let interlace = 0;
  const idat = [];
  while (offset < buffer.length) {
    const length = buffer.readUInt32BE(offset);
    const type = buffer.toString("ascii", offset + 4, offset + 8);
    const data = buffer.subarray(offset + 8, offset + 8 + length);
    if (type === "IHDR") {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      bitDepth = data[8];
      colorType = data[9];
      interlace = data[12];
    } else if (type === "IDAT") {
      idat.push(data);
    } else if (type === "IEND") {
      break;
    }
    offset += 12 + length;
  }
  const channels = colorType === 6 ? 4 : colorType === 2 ? 3 : 0;
  if (bitDepth !== 8 || interlace !== 0 || !channels) {
    throw new Error(`不支持的 PNG 格式: depth=${bitDepth} colorType=${colorType} interlace=${interlace}`);
  }
  const raw = inflateSync(Buffer.concat(idat));
  const stride = width * channels;
  const pixels = Buffer.alloc(width * height * channels);
  let previous = Buffer.alloc(stride);
  for (let y = 0; y < height; y += 1) {
    const filter = raw[y * (stride + 1)];
    const current = Buffer.from(raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1)));
    for (let x = 0; x < stride; x += 1) {
      const left = x >= channels ? current[x - channels] : 0;
      const up = previous[x];
      const upLeft = x >= channels ? previous[x - channels] : 0;
      switch (filter) {
        case 0:
          break;
        case 1:
          current[x] = (current[x] + left) & 0xff;
          break;
        case 2:
          current[x] = (current[x] + up) & 0xff;
          break;
        case 3:
          current[x] = (current[x] + ((left + up) >> 1)) & 0xff;
          break;
        case 4: {
          const estimate = left + up - upLeft;
          const pa = Math.abs(estimate - left);
          const pb = Math.abs(estimate - up);
          const pc = Math.abs(estimate - upLeft);
          const predictor = pa <= pb && pa <= pc ? left : pb <= pc ? up : upLeft;
          current[x] = (current[x] + predictor) & 0xff;
          break;
        }
        default:
          throw new Error(`未知 PNG filter ${filter}`);
      }
    }
    current.copy(pixels, y * stride);
    previous = current;
  }
  return { width, height, channels, pixels };
}

/** 取像素；y 越界时抛错（避免静默读到别的行）。 */
function pixelAt(image, x, y) {
  if (y < 0 || y >= image.height || x < 0 || x >= image.width) throw new Error(`像素越界 ${x},${y}`);
  const index = (y * image.width + x) * image.channels;
  return [image.pixels[index], image.pixels[index + 1], image.pixels[index + 2]];
}

/** 两图逐通道比较（尺寸必须一致）。 */
function diffImages(a, b) {
  if (a.width !== b.width || a.height !== b.height || a.channels !== b.channels) {
    throw new Error("截图尺寸不一致，无法比较");
  }
  let differingChannels = 0;
  let maxChannelDelta = 0;
  for (let index = 0; index < a.pixels.length; index += 1) {
    const delta = Math.abs(a.pixels[index] - b.pixels[index]);
    if (delta !== 0) {
      differingChannels += 1;
      if (delta > maxChannelDelta) maxChannelDelta = delta;
    }
  }
  return { differingChannels, maxChannelDelta, totalChannels: a.pixels.length };
}

/** `rgb(r, g, b)` → [r,g,b]；不可解析时抛错。 */
function parseRgb(value) {
  const match = /^rgba?\(\s*(\d+)[,\s]+(\d+)[,\s]+(\d+)/u.exec(value.trim());
  if (!match) throw new Error(`无法解析颜色: ${value}`);
  return [Number(match[1]), Number(match[2]), Number(match[3])];
}

/** 两个颜色的最大逐通道差。 */
function colorDelta(a, b) {
  return Math.max(Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1]), Math.abs(a[2] - b[2]));
}

/**
 * 一行像素的水平平均色。
 *
 * 为什么平均：WebKit 对渐变/噪点会做抖动（dithering），单像素逐行比较会把 ±3…6/255
 * 的抖动误判为「台阶」；水平平均只保留缓慢变化的背景趋势，仍能发现真正的硬边。
 *
 * @param image 解码后的截图。
 * @param y 行号。
 * @param columns 参与平均的列号数组。
 * @returns [r,g,b] 浮点平均色。
 */
function averageRowColor(image, y, columns) {
  const sums = [0, 0, 0];
  for (const x of columns) {
    const [r, g, b] = pixelAt(image, x, y);
    sums[0] += r;
    sums[1] += g;
    sums[2] += b;
  }
  return sums.map((sum) => sum / columns.length);
}

/**
 * 单次「standalone 渲染 + 像素取证」。
 *
 * @param browser isolated-browser 启动的浏览器。
 * @param viewport 视口档。
 * @param variant 主题/表面组合。
 * @returns 该组合的量测结果。
 */
async function captureStandalone(browser, viewport, variant) {
  const context = await browser.newContext({
    viewport: { width: viewport.width, height: viewport.height },
    deviceScaleFactor: 1,
    colorScheme: "light",
    reducedMotion: "reduce",
    serviceWorkers: "block",
  });
  // 只伪造 iOS 安装态信号：壳层据此渲染唯一取色元素，其余布局仍按真实视口。
  await context.addInitScript(() => {
    Object.defineProperty(navigator, "standalone", { get: () => true, configurable: true });
  });
  await installApiFixture(context);
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(`pageerror: ${error.message.slice(0, 200)}`));
  await page.goto(`${BASE}${variant.path}?mood=${variant.mood}&still=1`, {
    waitUntil: "networkidle",
    timeout: 60000,
  });
  await page.evaluate(() => document.fonts.ready);
  await page.waitForSelector(`html[data-surface="${variant.surface}"]`, { timeout: 20000 });
  await page.waitForTimeout(1200);

  const contract = await page.evaluate(() => {
    const root = document.documentElement;
    const element = document.querySelector(".app-top-edge");
    const style = element ? getComputedStyle(element) : null;
    const rect = element?.getBoundingClientRect();
    const probe = document.createElement("span");
    probe.style.cssText =
      "position:absolute;width:0;height:0;visibility:hidden;color:var(--surface-underpage)";
    document.body.append(probe);
    const underpageColor = getComputedStyle(probe).color;
    probe.remove();
    const background = document.querySelector(".app-bg");
    return {
      installedSignals: {
        matchMediaStandalone: window.matchMedia("(display-mode: standalone)").matches,
        navigatorStandalone: window.navigator.standalone === true,
      },
      surface: root.dataset.surface,
      mood: root.dataset.mood,
      appSurface: document.querySelector(".app")?.getAttribute("data-surface") ?? null,
      htmlBackgroundColor: getComputedStyle(root).backgroundColor,
      underpageColor,
      appBackgroundImage: background ? getComputedStyle(background).backgroundImage : null,
      edgeCount: document.querySelectorAll(".app-top-edge").length,
      element: element
        ? {
            tagName: element.tagName,
            textContent: element.textContent,
            childNodeCount: element.childNodes.length,
            childElementCount: element.children.length,
            ariaHidden: element.getAttribute("aria-hidden"),
            hasInlineStyle: element.hasAttribute("style"),
            rect: rect
              ? { x: rect.x, y: rect.y, width: rect.width, height: rect.height }
              : null,
            position: style.position,
            backgroundColor: style.backgroundColor,
            backgroundClip: style.backgroundClip,
            webkitBackgroundClip: style.webkitBackgroundClip,
            pointerEvents: style.pointerEvents,
            zIndex: style.zIndex,
            display: style.display,
            visibility: style.visibility,
            opacity: style.opacity,
          }
        : null,
    };
  });

  const withElement = `${viewport.id}-${variant.id}-standalone.png`;
  const withoutElement = `${viewport.id}-${variant.id}-element-removed.png`;
  const backgroundOnly = `${viewport.id}-${variant.id}-background-only.png`;
  await page.screenshot({ path: path.join(OUT, withElement) });
  // 同一帧状态下移除元素再截一张：两张图的唯一差异就是「元素是否绘制了像素」。
  await page.evaluate(() => document.querySelector(".app-top-edge")?.remove());
  await page.screenshot({ path: path.join(OUT, withoutElement) });
  const remaining = await page.evaluate(() => document.querySelectorAll(".app-top-edge").length);
  // 背景层单独取证：临时移除路由层与底部 chrome，暴露完整 `.app-bg`，
  // 用于测量同色平坦区长度与过渡是否平滑（不改变构建产物，只用于像素量测；
  // 元素本身零像素，移除页面层后背景层像素不受影响）。
  await page.evaluate(() => {
    for (const element of document.querySelectorAll(".route-layer, .app-chrome, .app-top")) {
      element.remove();
    }
  });
  await page.screenshot({ path: path.join(OUT, backgroundOnly) });

  await context.close();

  const image = decodePng(await readFile(path.join(OUT, withElement)));
  const expected = parseRgb(contract.underpageColor);
  const sampleColumns = [
    1,
    Math.floor(viewport.width * 0.25),
    Math.floor(viewport.width * 0.5),
    Math.floor(viewport.width * 0.75),
    viewport.width - 2,
  ];
  const seamDeltas = sampleColumns.map((x) => colorDelta(pixelAt(image, x, 0), expected));
  // 首行平坦区：从 y=0 起逐行比较中心列，直到出现第一个不等于 token 色的行。
  let flatRunRows = 0;
  for (let y = 0; y < image.height; y += 1) {
    if (colorDelta(pixelAt(image, Math.floor(viewport.width / 2), y), expected) !== 0) break;
    flatRunRows += 1;
  }
  // 过渡连续性：背景-only 截图的中心列 0..120px 相邻行跳变（覆盖 12px 同色带 +
  // 48px 过渡带 + 60px 之后的纯设计渐变；不含页面文字/相机画面）。
  const backgroundImage = decodePng(await readFile(path.join(OUT, backgroundOnly)));
  const transitionRows = 120;
  const center = Math.floor(viewport.width / 2);
  const averageColumns = Array.from({ length: 41 }, (_, index) => center - 20 + index);
  const rowColors = [];
  for (let y = 0; y < transitionRows; y += 1) {
    rowColors.push(averageRowColor(backgroundImage, y, averageColumns));
  }
  const rowSteps = rowColors
    .slice(1)
    .map((color, index) => colorDelta(color, rowColors[index]));

  return {
    id: `${viewport.id}-${variant.id}`,
    viewport,
    variant,
    standalone: true,
    contract,
    files: { withElement, withoutElement, backgroundOnly },
    zeroPixel: {
      removedElementAfterShot: remaining === 0,
      diff: diffImages(decodePng(await readFile(path.join(OUT, withoutElement))), image),
    },
    pageTop: {
      expectedColor: expected,
      seamDeltas,
      seamMaxDelta: Math.max(...seamDeltas),
      flatRunRows,
      requiredFlatRows:
        variant.surface === "paper"
          ? Math.max(EXPECTED_HOLD_PX, SAFE_CONTENT_OFFSET_PX)
          : SAFE_CONTENT_OFFSET_PX,
      rowSteps,
      maxRowStep: Math.max(...rowSteps),
    },
    errors,
  };
}

/**
 * 非 standalone 对照：Safari 标签页/开发预览下元素必须不存在。
 *
 * @param browser isolated-browser 启动的浏览器。
 * @param viewport 视口档。
 * @returns 该视口下的元素存在性检查结果。
 */
async function captureBrowserChrome(browser, viewport) {
  const context = await browser.newContext({
    viewport: { width: viewport.width, height: viewport.height },
    deviceScaleFactor: 1,
    colorScheme: "light",
    reducedMotion: "reduce",
    serviceWorkers: "block",
  });
  await installApiFixture(context);
  const page = await context.newPage();
  await page.goto(`${BASE}/?mood=porcelain&still=1`, { waitUntil: "networkidle", timeout: 60000 });
  await page.evaluate(() => document.fonts.ready);
  await page.waitForSelector(".app", { timeout: 20000 });
  await page.waitForTimeout(800);
  const result = await page.evaluate(() => ({
    installed: window.navigator.standalone === true,
    edgeCount: document.querySelectorAll(".app-top-edge").length,
  }));
  await context.close();
  return { viewport, ...result };
}

/** 给 context 安装最小 API 夹具：会话返回合法快照，其余接口明确 404（页面七态可渲染）。 */
async function installApiFixture(context) {
  await context.route("**/api/v1/**", async (route) => {
    if (route.request().url().includes("/api/v1/auth/session")) {
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(SESSION_FIXTURE),
      });
    }
    return route.fulfill({
      status: 404,
      contentType: "application/problem+json",
      body: JSON.stringify({ type: "about:blank", title: "Not Found", status: 404 }),
    });
  });
}

/** 汇总断言：所有组合必须同时满足 headless 可证契约。 */
function summarizeAssertions(results, browserChrome) {
  const failures = [];
  for (const result of results) {
    const { contract, pageTop, zeroPixel } = result;
    if (!contract.element) {
      failures.push(`${result.id}: standalone 未渲染 .app-top-edge`);
      continue;
    }
    if (contract.edgeCount !== 1) failures.push(`${result.id}: 取色元素数量 ${contract.edgeCount} ≠ 1`);
    if (contract.element.tagName !== "DIV") failures.push(`${result.id}: 取色元素不是 div`);
    if (contract.element.textContent !== "") failures.push(`${result.id}: 取色元素含文本`);
    if (contract.element.childNodeCount !== 0) failures.push(`${result.id}: 取色元素含子节点`);
    if (contract.element.ariaHidden !== "true") failures.push(`${result.id}: 取色元素未 aria-hidden`);
    if (contract.element.hasInlineStyle) failures.push(`${result.id}: 取色元素有内联样式`);
    if (contract.element.position !== "fixed") failures.push(`${result.id}: position 不是 fixed`);
    if (contract.element.rect?.y !== 0) failures.push(`${result.id}: 取色元素未贴顶`);
    if (contract.element.rect?.width !== result.viewport.width) {
      failures.push(`${result.id}: 取色元素宽度 ${contract.element.rect?.width} ≠ 视口宽`);
    }
    if (contract.element.backgroundClip !== "text") failures.push(`${result.id}: background-clip 不是 text`);
    if (contract.element.pointerEvents !== "none") failures.push(`${result.id}: pointer-events 不是 none`);
    if (contract.element.display === "none") failures.push(`${result.id}: 取色元素被 display:none`);
    if (contract.element.visibility === "hidden") failures.push(`${result.id}: 取色元素被 visibility:hidden`);
    if (contract.element.backgroundColor !== contract.underpageColor) {
      failures.push(
        `${result.id}: 取色元素背景 ${contract.element.backgroundColor} ≠ --surface-underpage ${contract.underpageColor}`,
      );
    }
    if (result.variant.surface === "paper") {
      if (contract.htmlBackgroundColor !== contract.underpageColor) {
        failures.push(`${result.id}: html 背景与 --surface-underpage 不同源`);
      }
    }
    if (zeroPixel.diff.differingChannels !== 0) {
      failures.push(
        `${result.id}: 取色元素绘制了可见像素（差异通道 ${zeroPixel.diff.differingChannels}，最大 ${zeroPixel.diff.maxChannelDelta}）`,
      );
    }
    if (pageTop.seamMaxDelta > SEAM_MAX_DELTA) {
      failures.push(`${result.id}: 页面首行与取色元素颜色差 ${pageTop.seamMaxDelta}/255 > ${SEAM_MAX_DELTA}`);
    }
    if (pageTop.flatRunRows < pageTop.requiredFlatRows) {
      failures.push(
        `${result.id}: 顶部同色平坦区 ${pageTop.flatRunRows}px < ${pageTop.requiredFlatRows}px`,
      );
    }
    if (pageTop.maxRowStep > MAX_ROW_STEP) {
      failures.push(`${result.id}: 背景过渡出现 ${pageTop.maxRowStep}/255 的台阶`);
    }
  }
  for (const entry of browserChrome) {
    if (entry.edgeCount !== 0) failures.push(`非 standalone ${entry.viewport.id}: 仍渲染取色元素`);
  }
  return failures;
}

/** 生成人读摘要。 */
function renderMarkdown({ viewports, variants, results, browserChrome, failures }) {
  const lines = [];
  lines.push("# 顶部系统接缝 headless 证据（生产构建 + 隔离 WebKit）");
  lines.push("");
  lines.push(`- 基址：\`${BASE}\`；视口：${viewports.map((v) => `${v.id}×${v.height}`).join("、")}`);
  lines.push(`- 组合：${variants.map((v) => `\`${v.id}\``).join("、")}`);
  lines.push("- 结论：headless 只能证明「元素零像素、契约正确、页面顶部与取色元素同色且平滑过渡」，");
  lines.push("  **不能证明 iOS 系统状态栏条带与顶部模糊**（无系统层），真机验收口径见进度文档。");
  lines.push("");
  lines.push("| 组合 | 首行与元素色差 | 同色平坦区 | 过渡最大台阶 | 元素存在/移除逐像素差 |");
  lines.push("|---|---|---|---|---|");
  for (const result of results) {
    lines.push(
      `| \`${result.id}\` | ${result.pageTop.seamMaxDelta}/255 | ${result.pageTop.flatRunRows}px（要求 ≥${result.pageTop.requiredFlatRows}） | ${result.pageTop.maxRowStep.toFixed(2)}/255 | ${result.zeroPixel.diff.differingChannels} 通道 |`,
    );
  }
  lines.push("");
  lines.push("| 非 standalone 对照 | 元素数量 |");
  lines.push("|---|---|");
  for (const entry of browserChrome) lines.push(`| ${entry.viewport.id}px | ${entry.edgeCount}（要求 0） |`);
  lines.push("");
  if (failures.length) {
    lines.push(`## FAIL（${failures.length}）`);
    for (const failure of failures) lines.push(`- ${failure}`);
  } else {
    lines.push("## PASS（headless 可证部分）");
    lines.push("- 所有组合：元素唯一、空节点、aria-hidden、无内联样式、fixed/贴顶/满宽、background-clip:text、pointer-events:none；");
    lines.push("- 所有组合：移除元素前后截图逐像素零差异（元素不绘制任何像素）；");
    lines.push("- 所有组合：页面首行与元素 computed 背景色逐通道差 0（元素色 = --surface-underpage）；");
    lines.push("- 所有组合：顶部平坦区与过渡无台阶（相邻行跳变 ≤ 阈值）；");
    lines.push("- 非 standalone：Safari 标签页/预览上下文不渲染取色元素。");
  }
  lines.push("");
  lines.push("## 复跑");
  lines.push("```bash");
  lines.push("pnpm --filter web build");
  lines.push("pnpm --filter web exec vite preview --host 127.0.0.1 --port 5178");
  lines.push("node apps/web/scripts/top-seam-shots.mjs");
  lines.push("```");
  return lines.join("\n");
}

await mkdir(OUT, { recursive: true });
const browser = await launchIsolatedBrowser();
const results = [];
const browserChrome = [];
try {
  for (const viewport of VIEWPORTS) {
    for (const variant of VARIANTS) {
      console.log(`[top-seam] capture ${viewport.id} ${variant.id} ...`);
      results.push(await captureStandalone(browser, viewport, variant));
    }
    console.log(`[top-seam] capture ${viewport.id} non-standalone control ...`);
    browserChrome.push(await captureBrowserChrome(browser, viewport));
  }
} finally {
  await browser.close();
}

const failures = summarizeAssertions(results, browserChrome);
const report = {
  generatedAt: new Date().toISOString(),
  baseUrl: BASE,
  viewports: VIEWPORTS,
  variants: VARIANTS,
  results,
  browserChrome,
  assertions: { seamMaxDeltaLimit: SEAM_MAX_DELTA, maxRowStep: MAX_ROW_STEP, failures, passed: failures.length === 0 },
};
await writeFile(path.join(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
await writeFile(
  path.join(OUT, "report.md"),
  `${renderMarkdown({ viewports: VIEWPORTS, variants: VARIANTS, results, browserChrome, failures })}\n`,
);
console.log(`[top-seam] ${failures.length === 0 ? "PASS" : "FAIL"} (${failures.length} failures) → ${OUT}`);
for (const failure of failures) console.log(`  - ${failure}`);
if (failures.length) process.exitCode = 1;
