/**
 * 预构建渲染页面运行时（供 `apps/renderer` 通过 `createRequire.resolve('@guiwei/clay-render/page')`
 * 读取后 `page.addScriptTag({content})` 注入）。
 *
 * 产物：`dist/page/clay-render.page.js`（IIFE，内含 three 0.187.0 + three-stdlib 的
 * toCreasedNormals，无外部依赖、无网络请求）+ `dist/page/manifest.json`（bytes/sha256/版本）。
 */

import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { build } from "esbuild";

const here = dirname(fileURLToPath(import.meta.url));
const packageRoot = resolve(here, "..");
const outfile = resolve(packageRoot, "dist/page/clay-render.page.js");

await mkdir(dirname(outfile), { recursive: true });

const result = await build({
  entryPoints: [resolve(packageRoot, "src/page.ts")],
  outfile,
  bundle: true,
  format: "iife",
  globalName: "__guiweiClayPage",
  platform: "browser",
  target: ["safari17"],
  minify: true,
  sourcemap: false,
  legalComments: "none",
  logLevel: "info",
  define: { "process.env.NODE_ENV": '"production"' },
  banner: {
    js: "/* @guiwei/clay-render page runtime — 预构建产物，禁止手改（scripts/build-page.mjs） */",
  },
});

if (result.errors.length > 0) {
  throw new Error(`clay-render 页面产物构建失败：${result.errors.map((error) => error.text).join("; ")}`);
}

const bytes = await readFile(outfile);
const manifest = {
  package: "@guiwei/clay-render",
  entry: "dist/page/clay-render.page.js",
  bytes: bytes.byteLength,
  sha256: createHash("sha256").update(bytes).digest("hex"),
  builtAt: new Date().toISOString(),
};
await writeFile(
  resolve(packageRoot, "dist/page/manifest.json"),
  `${JSON.stringify(manifest, null, 2)}\n`,
  "utf8",
);
console.log(
  `[clay-render] page runtime: ${outfile} (${manifest.bytes} bytes, sha256=${manifest.sha256.slice(0, 12)}…)`,
);
