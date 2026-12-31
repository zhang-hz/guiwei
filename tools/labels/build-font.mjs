/**
 * 标签服务端字体资产生成（GB2312 静态子集 + 位置分隔符 + mono 归档）。
 *
 * 职责：从仓库 pinned 的可变源字体（`tools/fonts/source-font.json`）生成标签渲染使用的
 * GB2312+ASCII+位置分隔符静态 TTF（把可变轴显式钉在 wght=400），并归档 Noto Sans Mono Regular；
 * 输出 `packages/backend/src/modules/labels/render/assets/` 下的字体、字体许可与
 * `fonts.manifest.json`（字节数/SHA-256/覆盖统计/源 pin），供渲染器启动时校验与登记。
 *
 * 边界：只消费 `tools/fonts` 的源字体 pin 与 `tools/labels/gb2312.txt` 字符集；
 * 不改 Web 字体、不改渲染代码、不联网（源字体必须已在 `.cache/` 或显式 MONO_FONT_SOURCE）、
 * 不生成任何带日期/轮次的内容（保证同输入逐字节可复现）。
 *
 * 依赖方向：node 标准库 + `subset-font`（根 devDependency）+ `fontkit`（根 devDependency）；
 * 不经 `@guiwei/backend` 运行时依赖，避免生成资产依赖服务端构建产物。
 *
 * 关键不变量：
 * - 产物字符集 = GB2312 全量 7445 字（6763 汉字 + 682 符号）+ 可打印 ASCII 95 字 +
 *   标签位置分隔符 U+00B7（`gb2312.txt` 保持纯 GB2312，不混入该分隔符）；
 * - 可变源字体必须钉到 wght=400 生成静态实例，注册时仍显式传 `{weight:400}`；
 * - 缺字必须是 0（源字体对 GB2312 全覆盖）；缺字时构建失败而不是静默产出；
 * - manifest 与字体字节一一对应：渲染器启动时重算 SHA-256 不一致即拒绝渲染。
 *
 * 运行方式：
 *   node tools/labels/build-font.mjs            # 生成/覆盖资产
 *   node tools/labels/build-font.mjs --check    # 只校验现有资产与 manifest 一致
 *   MONO_FONT_SOURCE=/path/NotoSansMono-Regular.ttf node tools/labels/build-font.mjs
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import * as fontkit from 'fontkit';
import subsetFont from 'subset-font';

/** 工具根目录（`tools/labels`）。 */
const TOOL_DIR = path.dirname(fileURLToPath(import.meta.url));
/** 仓库根目录。 */
const REPO_ROOT = path.resolve(TOOL_DIR, '../..');
/** 生成物目录（渲染器运行时按相对路径加载）。 */
const ASSET_DIR = path.join(REPO_ROOT, 'packages/backend/src/modules/labels/render/assets');
/** 字体源 pin/配置。 */
const SOURCE_CONFIG_PATH = path.join(TOOL_DIR, 'font-sources.json');
/** 字符集数据文件。 */
const CHARSET_PATH = path.join(TOOL_DIR, 'gb2312.txt');

/** ASCII 可打印字符（0x20–0x7E）；短码/数字/域名/文件名都依赖它。 */
const ASCII_PRINTABLE = Array.from({ length: 0x7e - 0x20 + 1 }, (_, index) => String.fromCharCode(0x20 + index)).join('');

/**
 * 标签位置分隔符（U+00B7）：位置短路径与格位文案的分隔符，随 CJK 字体分发；
 * 不计入 GB2312 字符集，避免把标签排版符号混入 GB2312 的全量语义。
 */
const LABEL_LOCATION_SEPARATOR = '\u00b7';

/** 计算 SHA-256（小写十六进制）。 */
function sha256(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

/** 读取并解析 JSON 文件。 */
function readJson(filePath) {
  return JSON.parse(readFileSync(filePath, 'utf8'));
}

/**
 * 解析 GB2312 字符集数据文件。
 *
 * @param filePath `gb2312.txt`：`#` 开头为注释，其余行按 UTF-8 逐字符拼接。
 * @returns 去重后的字符数组（保持文件顺序）。
 */
function readCharset(filePath) {
  const text = readFileSync(filePath, 'utf8');
  const seen = new Set();
  const characters = [];
  for (const line of text.split('\n')) {
    if (line.startsWith('#') || line.length === 0) continue;
    for (const character of line) {
      if (seen.has(character)) continue;
      seen.add(character);
      characters.push(character);
    }
  }
  return characters;
}

/** 判断字体对码位是否有真实字形（cmap；不含系统回退）。 */
function glyphExists(font, codePoint) {
  try {
    return font.glyphForCodePoint(codePoint).id !== 0;
  } catch {
    return false;
  }
}

/**
 * 统计字体对字符集的覆盖情况。
 *
 * @param font fontkit 字体对象。
 * @param text 目标字符集。
 * @returns 总数/缺失字符/缺失码位。
 */
function coverageOf(font, text) {
  const codePoints = new Set();
  for (const character of text) {
    codePoints.add(character.codePointAt(0));
  }
  const missing = [];
  for (const codePoint of codePoints) {
    if (!glyphExists(font, codePoint)) missing.push(String.fromCodePoint(codePoint));
  }
  return { total: codePoints.size, missing, missingCodePoints: missing.map((character) => character.codePointAt(0)) };
}

/**
 * 解析 mono 源字体路径：显式环境变量优先，其次配置里的候选路径。
 *
 * @param config `font-sources.json` 的 mono 段。
 * @returns 存在的源文件绝对路径。
 * @throws Error 所有候选都不存在时抛出（不联网下载）。
 */
function resolveMonoSource(config) {
  const candidates = [];
  if (process.env.MONO_FONT_SOURCE) candidates.push(process.env.MONO_FONT_SOURCE);
  for (const candidate of config.sourceCandidates) candidates.push(path.resolve(REPO_ROOT, candidate));
  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate;
  }
  throw new Error(`找不到 mono 源字体；候选：${candidates.join(', ')}`);
}

/** 读取并校验 CJK 可变源字体 pin（版本/字节/SHA-256 必须匹配）。 */
function loadCjkSource(config) {
  const pin = readJson(path.resolve(TOOL_DIR, config.sourcePinFile));
  const sourcePath = path.join(REPO_ROOT, 'tools/fonts/.cache', pin.file);
  if (!existsSync(sourcePath)) {
    throw new Error(`缺少 CJK 源字体缓存：${sourcePath}（先运行 tools/fonts/README.md 记录的下载流程）`);
  }
  const bytes = readFileSync(sourcePath);
  const actualSha = sha256(bytes);
  if (bytes.length !== pin.bytes || actualSha !== pin.sha256) {
    throw new Error(`CJK 源字体与 pin 不一致：bytes=${bytes.length} sha256=${actualSha}`);
  }
  return { pin, sourcePath, bytes };
}

/** 把 manifest 序列化为稳定格式（2 空格缩进 + 末尾换行；不含时间戳）。 */
function stableJson(value) {
  return `${JSON.stringify(value, null, 2)}\n`;
}

/**
 * 生成字体资产（写入 assets 目录）。
 *
 * @param config `font-sources.json`。
 * @param cjkSource 可变源字体与 pin。
 * @param charset GB2312 字符数组。
 * @returns manifest 对象与统计信息。
 */
async function buildAssets(config, cjkSource, charset) {
  mkdirSync(ASSET_DIR, { recursive: true });
  const targetChars = [...new Set([...charset, ...ASCII_PRINTABLE, LABEL_LOCATION_SEPARATOR])].join('');

  // 1) 生成标签 CJK 静态子集（GB2312+ASCII+位置分隔符）：显式 variationAxes 把可变字体钉到 400，避免默认命名实例 Thin。
  const cjkBytes = Buffer.from(
    await subsetFont(cjkSource.bytes, targetChars, {
      targetFormat: 'sfnt',
      variationAxes: { wght: config.cjk.variationWeight },
      noHinting: true,
      preserveNameIds: [0, 1, 2, 3, 4, 5, 6, 13, 14],
    }),
  );
  const cjkFont = fontkit.create(cjkBytes);
  const cjkCoverage = coverageOf(cjkFont, targetChars);
  if (cjkCoverage.missing.length > 0) {
    throw new Error(`标签 CJK 子集缺字 ${cjkCoverage.missing.length} 个：${cjkCoverage.missing.slice(0, 20).join('')}`);
  }
  const cjkFile = config.cjk.targetFile;
  writeFileSync(path.join(ASSET_DIR, cjkFile), cjkBytes);

  // 2) 归档 mono 静态 TTF（不子集化：短码只需要 ASCII，保留完整字体便于未来扩展）。
  const monoSourcePath = resolveMonoSource(config.mono);
  const monoBytes = readFileSync(monoSourcePath);
  const monoSourceSha = sha256(monoBytes);
  if (monoBytes.length !== config.mono.bytes || monoSourceSha !== config.mono.sha256) {
    throw new Error(`mono 源字体与 pin 不一致：bytes=${monoBytes.length} sha256=${monoSourceSha}`);
  }
  const monoFont = fontkit.create(monoBytes);
  const monoCoverage = coverageOf(monoFont, ASCII_PRINTABLE);
  if (monoCoverage.missing.length > 0) {
    throw new Error(`mono 字体缺 ASCII 字符：${monoCoverage.missing.join('')}`);
  }
  const monoFile = config.mono.targetFile;
  writeFileSync(path.join(ASSET_DIR, monoFile), monoBytes);

  // 3) 许可正文随资产入库（OFL-1.1 要求：字体分发须附带许可与版权声明）。
  const licenseFiles = [];
  for (const licenseFile of [config.cjk.licenseFile, config.mono.licenseFile]) {
    const bytes = readFileSync(path.resolve(TOOL_DIR, licenseFile));
    const fileName = path.basename(licenseFile);
    writeFileSync(path.join(ASSET_DIR, fileName), bytes);
    licenseFiles.push({ file: fileName, bytes: bytes.length, sha256: sha256(bytes) });
  }

  const manifest = {
    format: 1,
    generator: 'tools/labels/build-font.mjs',
    dpi: 203,
    cjk: {
      file: cjkFile,
      family: config.cjk.targetFamily,
      bytes: cjkBytes.length,
      sha256: sha256(cjkBytes),
      variationWeight: config.cjk.variationWeight,
      coverage: {
        gb2312: charset.length,
        asciiPrintable: ASCII_PRINTABLE.length,
        locationSeparator: LABEL_LOCATION_SEPARATOR.length,
        totalCodePoints: cjkCoverage.total,
        missing: cjkCoverage.missing,
      },
      source: {
        name: cjkSource.pin.name,
        version: cjkSource.pin.version,
        url: cjkSource.pin.url,
        sha256: cjkSource.pin.sha256,
        bytes: cjkSource.pin.bytes,
        license: cjkSource.pin.license,
        licenseUrl: cjkSource.pin.licenseUrl,
      },
    },
    mono: {
      file: monoFile,
      family: config.mono.targetFamily,
      bytes: monoBytes.length,
      sha256: monoSourceSha,
      version: config.mono.version,
      coverage: { asciiPrintable: monoCoverage.total, missing: monoCoverage.missing },
      source: {
        name: config.mono.name,
        version: config.mono.version,
        sha256: config.mono.sha256,
        bytes: config.mono.bytes,
        license: config.mono.license,
        provenance: config.mono.provenance,
      },
    },
    license: {
      spdx: 'OFL-1.1',
      files: licenseFiles,
    },
    /** 渲染器字体资产组合 SHA-256（= sha256(`cjk:${sha}|mono:${sha}`)），参与 renderKey。 */
    fontSha256: sha256(`cjk:${sha256(cjkBytes)}|mono:${monoSourceSha}`),
  };
  writeFileSync(path.join(ASSET_DIR, 'fonts.manifest.json'), stableJson(manifest));
  return manifest;
}

/**
 * 校验现有字体资产与 manifest 一致（不写文件）。
 *
 * @returns 校验结果摘要。
 * @throws Error 资产缺失/字节或 SHA-256 不一致/覆盖不完整/manifest 组合哈希不一致。
 */
function checkAssets() {
  const manifestPath = path.join(ASSET_DIR, 'fonts.manifest.json');
  if (!existsSync(manifestPath)) throw new Error(`缺少字体 manifest：${manifestPath}`);
  const manifest = readJson(manifestPath);
  const checks = [];
  for (const entry of [manifest.cjk, manifest.mono]) {
    const filePath = path.join(ASSET_DIR, entry.file);
    if (!existsSync(filePath)) throw new Error(`缺少字体文件：${filePath}`);
    const bytes = readFileSync(filePath);
    const actual = sha256(bytes);
    if (bytes.length !== entry.bytes || actual !== entry.sha256) {
      throw new Error(`字体资产不一致：${entry.file} bytes=${bytes.length} sha256=${actual}`);
    }
    checks.push({ file: entry.file, bytes: bytes.length, sha256: actual });
  }
  const combined = sha256(`cjk:${manifest.cjk.sha256}|mono:${manifest.mono.sha256}`);
  if (combined !== manifest.fontSha256) {
    throw new Error(`字体组合 SHA-256 不一致：manifest=${manifest.fontSha256} actual=${combined}`);
  }
  for (const license of manifest.license.files) {
    const licensePath = path.join(ASSET_DIR, license.file);
    if (!existsSync(licensePath)) throw new Error(`缺少字体许可：${licensePath}`);
    const bytes = readFileSync(licensePath);
    if (sha256(bytes) !== license.sha256) throw new Error(`字体许可不一致：${license.file}`);
  }
  return { manifest, checks, fontSha256: combined };
}

/** CLI 主流程。 */
async function main() {
  const config = readJson(SOURCE_CONFIG_PATH);
  const checkOnly = process.argv.includes('--check');
  if (checkOnly) {
    const { manifest, checks, fontSha256 } = checkAssets();
    console.log(`[labels-font] check ok fontSha256=${fontSha256}`);
    for (const check of checks) console.log(`[labels-font] ${check.file} bytes=${check.bytes} sha256=${check.sha256}`);
    console.log(
      `[labels-font] cjk=${manifest.cjk.bytes}B coverage=${manifest.cjk.coverage.totalCodePoints} mono=${manifest.mono.bytes}B`,
    );
    return;
  }
  const cjkSource = loadCjkSource(config.cjk);
  const charset = readCharset(CHARSET_PATH);
  if (charset.length !== 7445) {
    throw new Error(`GB2312 字符集应为 7445 字，实际 ${charset.length}（检查 tools/labels/gb2312.txt）`);
  }
  if (charset.includes(LABEL_LOCATION_SEPARATOR)) {
    throw new Error('GB2312 字符集不得包含标签位置分隔符 U+00B7（保持纯 GB2312，分隔符只由生成器额外加入）');
  }
  const manifest = await buildAssets(config, cjkSource, charset);
  console.log(
    `[labels-font] cjk=${manifest.cjk.file} bytes=${manifest.cjk.bytes} coverage=${manifest.cjk.coverage.totalCodePoints}`,
  );
  console.log(
    `[labels-font] mono=${manifest.mono.file} bytes=${manifest.mono.bytes} coverage=${manifest.mono.coverage.asciiPrintable}`,
  );
  console.log(`[labels-font] fontSha256=${manifest.fontSha256}`);
  console.log(`[labels-font] assets=${ASSET_DIR}`);
}

main().catch((error) => {
  console.error(`[labels-font] FAILED: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
});
