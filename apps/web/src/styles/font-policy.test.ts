/// <reference types="node" />
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

import { describe, expect, it } from "vitest";

import { tokenValue } from "./token-source";

/**
 * 字体交付策略的静态契约：三层受控加载、单字体族、预算与许可固定点。
 *
 * 生成物由 `tools/fonts/build-fonts.mjs` 产出（源字体 + 字符集 + 固定参数可复现）；
 * 构建期门禁（`tools/fonts/verify-fonts.mjs`）在 `vite build` 的 closeBundle 中校验
 * dist 产物、首屏 preload 与文案漂移，这里只锁仓库内源码层的约定，不依赖构建产物。
 */
const SRC = resolve(import.meta.dirname, "..");
const WEB = resolve(SRC, "..");
const REPO = resolve(WEB, "..", "..");
const FONT_DIR = resolve(SRC, "assets", "fonts");

/** 源字体固定点：版本与 SHA-256 变化必须显式更新本测试，防止静默换字体。 */
const SOURCE_FONT_VERSION = "2.004-H2";
const SOURCE_FONT_SHA256 = "a3041811a78c361b1de50f953c805e0244951c21c5bd412f7232ef0d899af0da";

function read(absolutePath: string): string {
  return readFileSync(absolutePath, "utf8");
}

function readJson<T>(absolutePath: string): T {
  return JSON.parse(read(absolutePath)) as T;
}

function sha256(content: Buffer): string {
  return createHash("sha256").update(content).digest("hex");
}

/** 解析 `unicode-range` 段数组为码位集合。 */
function parseRange(segments: string[]): Set<number> {
  const codePoints = new Set<number>();
  for (const segment of segments) {
    const match = /^U\+([0-9A-Fa-f]{1,6})(?:-([0-9A-Fa-f]{1,6}))?$/u.exec(segment);
    if (!match) throw new Error(`非法 unicode-range 段：${segment}`);
    const from = Number.parseInt(match[1], 16);
    const to = match[2] === undefined ? from : Number.parseInt(match[2], 16);
    for (let codePoint = from; codePoint <= to; codePoint += 1) codePoints.add(codePoint);
  }
  return codePoints;
}

interface ManifestLayer {
  id: string;
  file: string;
  fontDisplay: string;
  preload: boolean;
  bytes: number;
  sha256: string;
  characters: number;
  unicodeRange: string[];
}

interface FontManifest {
  schemaVersion: number;
  fontFamily: string;
  weightRange: string;
  source: { version: string; sha256: string; license: string };
  layers: ManifestLayer[];
  totals: { files: number; bytes: number };
  budgets: { maxFiles: number; maxTotalBytes: number; maxCoreBytes: number };
}

const manifest = readJson<FontManifest>(resolve(FONT_DIR, "fonts.manifest.json"));
const fontsCss = read(resolve(SRC, "styles", "fonts.css"));

describe("字体交付：三层受控加载", () => {
  it("恰有 3 个 @font-face，且只声明一个字体族", () => {
    const blocks = fontsCss.match(/@font-face\s*\{[\s\S]*?\}/gu) ?? [];
    expect(blocks).toHaveLength(3);
    const families = new Set(
      blocks.map((block) => /font-family:\s*"([^"]+)"/u.exec(block)?.[1] ?? ""),
    );
    expect(families).toEqual(new Set([manifest.fontFamily]));
    expect(manifest.fontFamily).toBe("Noto Sans SC");
  });

  it("层顺序固定为 core → ui → ext，display 分层符合策略", () => {
    expect(manifest.layers.map((layer) => layer.id)).toEqual(["core", "ui", "ext"]);
    expect(manifest.layers.map((layer) => layer.fontDisplay)).toEqual([
      "swap",
      "swap",
      "optional",
    ]);
    expect(manifest.layers.filter((layer) => layer.preload)).toHaveLength(1);
    expect(manifest.layers[0]?.preload).toBe(true);
  });

  it("每个 @font-face 只带一条 unicode-range，且与清单逐段一致", () => {
    for (const layer of manifest.layers) {
      const block = (fontsCss.match(/@font-face\s*\{[\s\S]*?\}/gu) ?? []).find((candidate) =>
        candidate.includes(layer.file),
      );
      expect(block, `${layer.id} 缺少 @font-face`).toBeTruthy();
      const rangeDeclaration = /unicode-range:\s*([^;]+);/u.exec(block ?? "")?.[1]?.trim();
      expect(rangeDeclaration, `${layer.id} 缺少 unicode-range`).toBeTruthy();
      expect((rangeDeclaration ?? "").split(",").map((segment) => segment.trim())).toEqual(
        layer.unicodeRange,
      );
      expect(parseRange(layer.unicodeRange).size).toBe(layer.characters);
    }
  });

  it("字体声明不引用远程字体且字重为可变区间 400 700", () => {
    expect(fontsCss).not.toMatch(/url\(\s*["']?https?:\/\//u);
    for (const layer of manifest.layers) {
      expect(layer.unicodeRange.length).toBeGreaterThan(100);
    }
    expect(fontsCss.match(/font-weight:\s*400 700;/gu)).toHaveLength(3);
  });
});

describe("字体交付：生成物与预算", () => {
  it("3 个 woff2 与清单字节/SHA-256 一致，没有旧格式", () => {
    expect(existsSync(FONT_DIR)).toBe(true);
    let totalBytes = 0;
    for (const layer of manifest.layers) {
      const filePath = resolve(FONT_DIR, layer.file);
      expect(existsSync(filePath), `缺少 ${layer.file}`).toBe(true);
      const content = readFileSync(filePath);
      expect(content.byteLength).toBe(layer.bytes);
      expect(sha256(content)).toBe(layer.sha256);
      totalBytes += content.byteLength;
    }
    expect(totalBytes).toBe(manifest.totals.bytes);
    expect(manifest.totals.files).toBe(3);
    expect(totalBytes).toBeLessThanOrEqual(480 * 1024);
    expect(manifest.layers[0]?.bytes).toBeLessThanOrEqual(120 * 1024);
  });

  it("清单记录的源字体版本与许可不可静默漂移", () => {
    expect(manifest.source.version).toBe(SOURCE_FONT_VERSION);
    expect(manifest.source.sha256).toBe(SOURCE_FONT_SHA256);
    expect(manifest.source.license).toBe("OFL-1.1");
    expect(existsSync(resolve(WEB, "public", "licenses", "OFL-NotoSansSC.txt"))).toBe(true);
  });

  it("许可正文随站点包分发（public 目录）", () => {
    const license = read(resolve(WEB, "public", "licenses", "OFL-NotoSansSC.txt"));
    expect(license).toContain("SIL OPEN FONT LICENSE Version 1.1");
    expect(license).toContain("Reserved Font Name");
  });
});

describe("字体交付：消费方接入", () => {
  it("tokens 的三个正文/展示/数字 token 以品牌族打头，等宽保持系统栈", () => {
    for (const token of ["--font-ui", "--font-display", "--font-number"]) {
      expect(tokenValue(token).startsWith('"Noto Sans SC"'), `${token} 未以品牌族打头`).toBe(true);
    }
    expect(tokenValue("--font-mono")).not.toContain("Noto Sans SC");
  });

  it("入口声明层顺序在 token 内，字体声明在 token 之前", () => {
    const main = read(resolve(SRC, "main.tsx"));
    const styleImports = [...main.matchAll(/^import\s+"(\.\/styles\/[^"]+)";$/gmu)].map(
      (match) => match[1],
    );
    // 不新增顶层样式模块（避免构建期 CSS 模块顺序变化）：层声明经 tokens 入口 @import 引入。
    expect(styleImports[0]).toBe("./styles/fonts.css");
    expect(styleImports.indexOf("./styles/fonts.css")).toBeLessThan(
      styleImports.indexOf("./styles/tokens.css"),
    );
    const tokensEntry = read(resolve(SRC, "styles", "tokens.css"));
    expect(tokensEntry).toContain('@import "./layers.css";');
  });

  it("禁止回退到 fontsource：依赖与源码都不出现字体包", () => {
    for (const packagePath of [
      resolve(REPO, "package.json"),
      resolve(WEB, "package.json"),
    ]) {
      const packageJson = readJson<{
        dependencies?: Record<string, string>;
        devDependencies?: Record<string, string>;
      }>(packagePath);
      const names = Object.keys({
        ...packageJson.dependencies,
        ...packageJson.devDependencies,
      });
      expect(names.filter((name) => /@fontsource/u.test(name))).toEqual([]);
    }
    expect(read(resolve(SRC, "main.tsx"))).not.toContain("@fontsource");
    expect(fontsCss).not.toContain("@fontsource");
  });

  it("Service Worker 按 font destination 缓存字体（离线统一字形）", () => {
    const serviceWorker = read(resolve(WEB, "public", "sw.js"));
    expect(serviceWorker).toContain('request.destination === "font"');
    expect(serviceWorker).toMatch(/const CACHE_VERSION = "v3"/u);
  });
});
