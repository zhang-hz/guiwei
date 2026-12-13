/**
 * @deprecated 已被 tests/e2e/checks 的统一入口取代（node tests/e2e/run.mjs --check performance）。
 * 保留用于历史行为对照；禁止与新入口同时运行。
 */
import { launchIsolatedBrowser } from "./isolated-browser.mjs";

const BASE = process.env.BASE_URL ?? "http://127.0.0.1:5177";
const browser = await launchIsolatedBrowser();
const failures = [];

const record = (label, ok, detail) => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}${detail ? `  (${detail})` : ""}`);
  if (!ok) failures.push(label);
};

function percentile(values, p) {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))] ?? 0;
}

/* 1. 3D 画质不可静默降级 + draw call 预算 + 交互帧时间（仅在硬件渲染器上作为硬门禁） */
{
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    reducedMotion: "reduce",
  });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const start = Date.now();
  await page.goto(
    `${BASE}/?debug3d=1&still=1&device=iphone#/cabinets/cab-wardrobe`,
    { waitUntil: "domcontentloaded" },
  );
  await page.waitForSelector("canvas", { timeout: 30000 });
  const loadMs = Date.now() - start;
  await page.waitForTimeout(1100);
  record("3D 首屏就绪 < 2500ms", loadMs < 2500, `${loadMs}ms`);

  const quality = await page.evaluate(() => {
    const gl = window.__guiweiGL;
    const scene = window.__guiweiScene;
    const camera = window.__guiweiCamera;
    if (!gl || !scene) return null;
    // demand 模式下 gl.info.render.calls 可能反映的是某次空帧；
    // 先显式绘制一次，再读取真实调用数。
    if (camera) gl.render(scene, camera);
    const glContext = gl.getContext();
    const rendererExtension = glContext.getExtension("WEBGL_debug_renderer_info");
    const renderer = rendererExtension
      ? glContext.getParameter(rendererExtension.UNMASKED_RENDERER_WEBGL)
      : "unknown";
    let meshes = 0;
    scene.traverse((object) => {
      if (object.isMesh) meshes += 1;
    });
    const canvas = gl.domElement;
    return {
      renderer,
      dpr: canvas.width / canvas.clientWidth,
      antialias: glContext.getContextAttributes()?.antialias === true,
      shadows: gl.shadowMap.enabled,
      calls: gl.info.render.calls,
      meshes,
    };
  });
  record("3D 使用原生 2x 分辨率", Boolean(quality && quality.dpr >= 1.95), `${quality?.dpr ?? 0}x`);
  record("3D 开启 MSAA", quality?.antialias === true);
  record("3D 开启实时阴影", quality?.shadows === true);
  record("3D draw call ≤ 35", Boolean(quality && quality.calls <= 35), `${quality?.calls ?? 0} calls`);

  await page.evaluate(() => {
    window.__perfFrames = [];
    window.__perfStop = false;
    let last = performance.now();
    const loop = (time) => {
      window.__perfFrames.push(time - last);
      last = time;
      if (!window.__perfStop) requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
  });
  const box = await page.locator("canvas").boundingBox();
  await page.mouse.move(box.x + box.width * 0.4, box.y + box.height * 0.4);
  await page.mouse.down();
  for (let index = 0; index < 24; index += 1) {
    await page.mouse.move(
      box.x + box.width * (0.4 + index * 0.012),
      box.y + box.height * 0.4 + Math.sin(index / 3) * 20,
    );
    await page.waitForTimeout(25);
  }
  await page.mouse.up();
  await page.evaluate(() => {
    window.__perfStop = true;
  });
  const frames = await page.evaluate(() => window.__perfFrames.slice(1));
  const average = frames.reduce((sum, value) => sum + value, 0) / Math.max(1, frames.length);
  const p95 = percentile(frames, 0.95);
  const software = /swiftshader|llvmpipe|software/i.test(quality?.renderer ?? "");
  const isolatedHeadless = browser.browserType().name() === "webkit";
  if (software || isolatedHeadless) {
    const reason = isolatedHeadless
      ? "隔离 WebKit headless（不代表目标硬件）"
      : `当前为软件渲染器：${quality?.renderer}`;
    console.log(
      `SKIP  硬件 3D 帧时间（${reason}；DPR/MSAA/阴影/draw call 检查仍生效）  avg=${average.toFixed(1)}ms p95=${p95.toFixed(1)}ms`,
    );
  } else {
    record("3D 拖动平均帧 < 20ms", average < 20, `${average.toFixed(1)}ms`);
    record("3D 拖动 p95 < 33ms", p95 < 33, `${p95.toFixed(1)}ms`);
  }
  record("3D 无 pageerror", errors.length === 0, errors.join(" | "));
  await context.close();
}

/* 2. 新建柜子：保存按钮不遮挡可视化结构编辑器 */
{
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    reducedMotion: "reduce",
  });
  const page = await context.newPage();
  await page.goto(`${BASE}/?still=1&device=iphone#/new-cabinet`, {
    waitUntil: "domcontentloaded",
  });
  await page.waitForTimeout(900);
  const layout = await page.evaluate(() => {
    const footer = document.querySelector(".action-bar");
    const designer = document.querySelector(".cabinet-designer");
    if (!footer || !designer) return null;
    const footerStyle = getComputedStyle(footer);
    const f = footer.getBoundingClientRect();
    const d = designer.getBoundingClientRect();
    return {
      position: footerStyle.position,
      footerTop: f.top,
      designerBottom: d.bottom,
    };
  });
  record("保存按钮使用内容流布局", layout?.position === "static");
  record(
    "保存按钮不覆盖结构编辑器",
    Boolean(layout && layout.footerTop >= layout.designerBottom - 1),
    layout ? `footer ${Math.round(layout.footerTop)} / designer ${Math.round(layout.designerBottom)}` : "missing",
  );
  await page.screenshot({
    path: "C:/Data/Code/Everything/docs/design/shots/final/new-cabinet-layout-flow.png",
    fullPage: false,
  });
  await context.close();
}

/* 3. 主导航提交时间 */
{
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    reducedMotion: "reduce",
  });
  const page = await context.newPage();
  await page.goto(`${BASE}/?still=1&device=iphone#/`, { waitUntil: "domcontentloaded" });
  await page.waitForTimeout(800);
  const navMs = await page.evaluate(
    () =>
      new Promise((resolve) => {
        const link = [...document.querySelectorAll("a")].find((entry) =>
          entry.getAttribute("href")?.includes("/spaces"),
        );
        if (!link) return resolve(-1);
        const start = performance.now();
        const observer = new MutationObserver(() => {
          if (document.querySelector(".spaces")) {
            observer.disconnect();
            resolve(performance.now() - start);
          }
        });
        observer.observe(document.body, { childList: true, subtree: true });
        link.click();
        setTimeout(() => {
          observer.disconnect();
          resolve(performance.now() - start);
        }, 3000);
      }),
  );
  record("顶部导航提交 < 150ms", navMs >= 0 && navMs < 150, `${Math.round(navMs)}ms`);
  await context.close();
}

await browser.close();
console.log(failures.length === 0 ? "=== PERFORMANCE OK ===" : `=== ${failures.length} FAILURES ===`);
process.exitCode = failures.length === 0 ? 0 : 1;
