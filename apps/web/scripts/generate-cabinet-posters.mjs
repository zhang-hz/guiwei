import { mkdir, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { launchIsolatedBrowser } from "./isolated-browser.mjs";

/**
 * 生成示例柜体的首屏快照资产。运行前提：本地 dev/preview 服务已启动。
 * 输出 public/static/img/posters/<cabinet-id>.webp；数据变化后重新运行并检查快照。
 *
 * 输出目录按脚本位置解析，避免把工作区绝对路径写死（换机器或换仓库目录即失效）。
 */
const outDir = fileURLToPath(new URL("../public/static/img/posters", import.meta.url));
const ids = ["cab-wardrobe", "cab-drawer", "cab-kitchen", "cab-bookshelf", "cab-shoe"];

await mkdir(outDir, { recursive: true });
const browser = await launchIsolatedBrowser();
try {
  const context = await browser.newContext({
    viewport: { width: 440, height: 796 },
    deviceScaleFactor: 2,
    reducedMotion: "reduce",
  });
  const page = await context.newPage();
  for (const id of ids) {
    await page.goto(
      `http://127.0.0.1:5177/?device=iphone&still=1#/cabinets/${id}`,
      { waitUntil: "domcontentloaded" },
    );
    await page.waitForSelector(".cabinet-canvas canvas", { timeout: 30000 });
    await page.waitForTimeout(1600);
    const dataUrl = await page.evaluate(() => {
      const gl = window.__guiweiGL;
      const scene = window.__guiweiScene;
      const camera = window.__guiweiCamera;
      if (!gl || !scene || !camera) return null;
      gl.render(scene, camera);
      return gl.domElement.toDataURL("image/webp", 0.8);
    });
    if (!dataUrl) throw new Error(`no snapshot for ${id}`);
    const encoded = dataUrl.split(",")[1];
    await writeFile(`${outDir}/${id}.webp`, Buffer.from(encoded, "base64"));
    console.log("wrote", id, Buffer.byteLength(encoded, "base64"));
  }
} finally {
  await browser.close();
}
