/**
 * 字体子集生成器：从固定的 Noto Sans SC 可变字体源文件生成三层受控 woff2、清单与 `fonts.css`。
 *
 * 职责：
 * - 校验并缓存源字体（pinned URL + SHA-256；支持 `--source <path>` 复用本地副本）；
 * - 从产品构建产物（dist 字符串）、seed 数据、首屏源码与许可频率表推导 core/ui/ext 字符集；
 * - 用 `subset-font` 做可变字体子集化（wght 400–700 轴收缩、去 hinting、只保留 ccmp/locl/kern），
 *   再用 SFNT 输出解析真实 cmap，写出精确 `unicode-range`；
 * - 写 `apps/web/src/assets/fonts/`（3 个 woff2 + `fonts.manifest.json`）与 `apps/web/src/styles/fonts.css`；
 * - 在写出前执行文件数/字节预算断言，超预算直接失败（fail-loud），不产出半成品。
 *
 * 边界：只在开发/发布准备阶段手工或预发布运行（`pnpm fonts:build`），不进入 `vite build`
 * 路径；不做部署、不触碰生产环境、不修改 token 字号/字重角色；源字体与频率原始数据只进
 * 本机缓存（gitignore），不进仓库。
 *
 * 依赖方向：Node 内置模块 + `subset-font`（devDependency）+ `./fonts-lib.mjs`；
 * 不依赖 Vite 与应用运行时代码。
 *
 * 关键不变量：
 * - 同一源字体、同一输入数据、同一参数必然生成逐字节相同的 woff2（不写时间戳）；
 * - 三层字符集互补且顺序稳定（core 按 latin → 频率 → 首屏；ui 按码位；ext 按频率）；
 * - 生成物入库、源字体不入库：构建与发布不需要字体工具或网络；
 * - `unicode-range` 只包含子集字体真实存在的码位（由 SFNT cmap 实测，不靠假设）。
 */
import { existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import {
  ASSETS_FONT_DIR,
  CACHE_DIR,
  FONTS_CSS_PATH,
  FONTS_MANIFEST_PATH,
  FONTS_TOOL_DIR,
  REPO_ROOT,
  WEB_DIST_DIR,
  formatUnicodeRange,
  hanFromDist,
  hanFromSeed,
  hanFromSourceFiles,
  parseUnicodeRange,
  readCmapCodePoints,
  readJson,
  readText,
  resolveSourceEntries,
  sha256,
} from './fonts-lib.mjs'

const SCHEMA_VERSION = 1
const require = createRequire(import.meta.url)

/**
 * 解析命令行参数。
 *
 * @param {string[]} argv `process.argv.slice(2)`。
 * @returns {{ source: string | null }} `--source` 指定的本地源字体路径（可选）。
 * @throws {Error} 出现未知参数或 `--source` 缺少取值时抛出。
 */
function parseArgs(argv) {
  let source = null
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index]
    if (argument === '--source') {
      source = argv[index + 1] ?? null
      if (!source) throw new Error('[fonts] --source 需要文件路径')
      index += 1
      continue
    }
    if (argument === '--help' || argument === '-h') {
      console.log('用法：node tools/fonts/build-fonts.mjs [--source <NotoSansSC[wght].ttf>]')
      process.exit(0)
    }
    throw new Error(`[fonts] 未知参数：${argument}`)
  }
  return { source }
}

/**
 * 读取并校验 JSON 配置；类型不符合预期时 fail-loud。
 *
 * @param {string} filePath JSON 绝对路径。
 * @param {string} label 错误信息中的配置名。
 * @returns {Record<string, any>} 配置对象。
 */
function loadConfig(filePath, label) {
  const config = readJson(filePath)
  if (typeof config !== 'object' || config === null || Array.isArray(config)) {
    throw new Error(`[fonts] ${label} 必须是 JSON 对象：${filePath}`)
  }
  return config
}

/**
 * 解析源字体：优先 `--source`，其次生成缓存，最后按 pinned URL 下载并校验 SHA-256。
 *
 * @param {string | null} sourceArg `--source` 参数值。
 * @param {Record<string, any>} sourceConfig `source-font.json` 内容。
 * @returns {Promise<Buffer>} 校验通过的源字体字节。
 */
async function resolveSourceFont(sourceArg, sourceConfig) {
  const expectedBytes = Number(sourceConfig.bytes)
  const expectedSha256 = String(sourceConfig.sha256)
  const cachePath = path.join(CACHE_DIR, String(sourceConfig.file))

  /** @param {string} filePath @returns {Buffer | null} */
  const readVerified = (filePath) => {
    if (!existsSync(filePath)) return null
    const buffer = readFileSync(filePath)
    if (buffer.byteLength !== expectedBytes) return null
    if (sha256(buffer) !== expectedSha256) return null
    return buffer
  }

  if (sourceArg) {
    const buffer = readVerified(path.resolve(sourceArg))
    if (!buffer) {
      throw new Error(
        `[fonts] --source 字体与 source-font.json 不一致（期望 ${expectedBytes} B / SHA-256 ${expectedSha256}）`,
      )
    }
    console.log(`[fonts] 源字体：使用 --source ${sourceArg}`)
    return buffer
  }

  const cached = readVerified(cachePath)
  if (cached) {
    console.log(`[fonts] 源字体：命中缓存 ${path.relative(REPO_ROOT, cachePath)}`)
    return cached
  }

  const urls = [String(sourceConfig.url), sourceConfig.mirrorUrl].filter(Boolean)
  let lastError = null
  for (const url of urls) {
    try {
      console.log(`[fonts] 源字体：下载 ${url}`)
      const response = await fetch(url, { signal: AbortSignal.timeout(180_000) })
      if (!response.ok) throw new Error(`HTTP ${response.status}`)
      const buffer = Buffer.from(await response.arrayBuffer())
      if (buffer.byteLength !== expectedBytes || sha256(buffer) !== expectedSha256) {
        throw new Error(
          `内容校验失败（实际 ${buffer.byteLength} B / ${sha256(buffer)}，期望 ${expectedBytes} B / ${expectedSha256}）；上游可能已升级字体版本`,
        )
      }
      mkdirSync(CACHE_DIR, { recursive: true })
      const temporaryPath = `${cachePath}.tmp`
      writeFileSync(temporaryPath, buffer)
      renameSync(temporaryPath, cachePath)
      console.log(`[fonts] 源字体：已校验并缓存 ${path.relative(REPO_ROOT, cachePath)}`)
      return buffer
    } catch (error) {
      lastError = error
      console.warn(`[fonts] 下载失败：${url} → ${String(error)}`)
    }
  }
  throw new Error(
    `[fonts] 无法获取源字体（${lastError ? String(lastError) : '无可用 URL'}）；` +
      `可手动下载后使用 --source <path>，或放入缓存 ${path.relative(REPO_ROOT, cachePath)}`,
  )
}

/**
 * 读取子集化工具版本，写入清单用于复现。
 *
 * @returns {string} `subset-font` 包版本号。
 */
function readSubsetFontVersion() {
  const packagePath = require.resolve('subset-font/package.json')
  return String(JSON.parse(readFileSync(packagePath, 'utf8')).version)
}

/**
 * 计算三层字符集：core = latin + 频率前 coreTop + 首屏源；ui = 产品文案 + seed − core；
 * ext = 频率 coreTop..extTop − core − ui。
 *
 * @param {Record<string, any>} tiers `tiers.json` 内容。
 * @param {string[]} latinCharacters `latin.txt` 字符（顺序即文件顺序）。
 * @param {string[]} frequencyCharacters `frequency.txt` 字符（按频率降序）。
 * @returns {{
 *   layers: Record<string, string[]>,
 *   stats: { latin: number, frequency: number, firstScreen: number, product: number, seed: number }
 * }} 各层字符数组与来源统计。
 */
function deriveLayers(tiers, latinCharacters, frequencyCharacters) {
  const productHan = hanFromDist(WEB_DIST_DIR, tiers.productText.extensions)
  const seedHan = hanFromSeed(tiers.seed.dirs, tiers.seed.extensions)
  const firstScreenFiles = resolveSourceEntries(tiers.firstScreen.entries)
  const firstScreenHan = hanFromSourceFiles(firstScreenFiles)

  const coreTop = Number(tiers.frequency.coreTop)
  const extTop = Number(tiers.frequency.extTop)
  const core = new Set()
  for (const character of latinCharacters) core.add(character)
  for (const character of frequencyCharacters.slice(0, coreTop)) core.add(character)
  for (const character of firstScreenHan) core.add(character)

  const ui = new Set()
  for (const character of [...productHan, ...seedHan]) if (!core.has(character)) ui.add(character)

  const ext = []
  for (const character of frequencyCharacters.slice(coreTop, extTop)) {
    if (core.has(character) || ui.has(character)) continue
    ext.push(character)
  }

  return {
    layers: {
      core: [...core],
      ui: [...ui].sort((left, right) => left.codePointAt(0) - right.codePointAt(0)),
      ext,
    },
    stats: {
      latin: latinCharacters.length,
      frequency: frequencyCharacters.length,
      firstScreen: firstScreenHan.size,
      product: productHan.size,
      seed: seedHan.size,
    },
  }
}

/**
 * 对一层字符做子集化，并解析子集字体真实 cmap 生成 unicode-range。
 *
 * @param {typeof import('subset-font')['default']} subsetFont `subset-font` 默认导出。
 * @param {Buffer} sourceFont 源字体字节。
 * @param {string[]} characters 该层字符数组（顺序只影响内部去重，不影响输出字节）。
 * @param {Record<string, any>} subsetOptions `tiers.json` 的 subsetOptions。
 * @param {Record<string, any>} variationAxes 轴收缩配置。
 * @returns {Promise<{
 *   woff2: Buffer, bytes: number, sha256: string, characters: number,
 *   missingCharacters: string[], unicodeRange: string[], segments: number,
 *   woff2Ms: number, sfntMs: number
 * }>} 子集产物与范围信息。
 */
async function subsetLayer(subsetFont, sourceFont, characters, subsetOptions, variationAxes) {
  const text = characters.join('')
  const baseOptions = {
    noHinting: Boolean(subsetOptions.noHinting),
    keepFeatures: subsetOptions.keepFeatures,
    preserveNameIds: subsetOptions.preserveNameIds,
    variationAxes,
  }
  const woff2Start = performance.now()
  const woff2 = await subsetFont(sourceFont, text, { ...baseOptions, targetFormat: 'woff2' })
  const woff2Ms = Math.round(performance.now() - woff2Start)
  const sfntStart = performance.now()
  const sfnt = await subsetFont(sourceFont, text, { ...baseOptions, targetFormat: 'sfnt' })
  const sfntMs = Math.round(performance.now() - sfntStart)

  const covered = readCmapCodePoints(sfnt)
  const requested = new Set([...text].map((character) => character.codePointAt(0)))
  const missingCharacters = [...requested]
    .filter((codePoint) => !covered.has(codePoint))
    .sort((left, right) => left - right)
    .map((codePoint) => String.fromCodePoint(codePoint))
  const unicodeRange = formatUnicodeRange(covered)
  return {
    woff2,
    bytes: woff2.byteLength,
    sha256: sha256(woff2),
    characters: covered.size,
    missingCharacters,
    unicodeRange,
    segments: unicodeRange.length,
    woff2Ms,
    sfntMs,
  }
}

/**
 * 校验并写出 `fonts.css`。
 *
 * @param {Record<string, any>} tiers `tiers.json` 内容。
 * @param {Record<string, any>} sourceFont `source-font.json` 内容。
 * @param {Record<string, any>} manifest 待写清单（用于取字节/范围）。
 * @returns {string} CSS 文本。
 */
function writeFontsCss(tiers, sourceFont, manifest) {
  const lines = [
    '/**',
    ' * 生成文件，请勿手改。',
    ` * 生成器：tools/fonts/build-fonts.mjs；源字体：${sourceFont.name} ${sourceFont.version}（${sourceFont.license}）。`,
    ' * 单字体族、三层受控加载：core（preload/swap）→ ui（swap）→ ext（optional）；',
    ' * unicode-range 按各层子集真实 cmap 逐码位生成，范围外字符回退系统 CJK/emoji/等宽栈。',
    ' */',
  ]
  for (const layerId of ['core', 'ui', 'ext']) {
    const layerConfig = tiers.layers[layerId]
    const layer = manifest.layers.find((item) => item.id === layerId)
    lines.push(
      `/* ${layerId}：${layer.characters} 字符 / ${layer.segments} 段 / ${layer.bytes} B */`,
      '@font-face {',
      `  font-family: "${tiers.fontFamily}";`,
      `  font-style: ${tiers.fontStyle};`,
      `  font-weight: ${tiers.weightRange};`,
      `  font-display: ${layerConfig.fontDisplay};`,
      `  src: url("../assets/fonts/${layer.file}") format("woff2");`,
      `  unicode-range: ${layer.unicodeRange.join(', ')};`,
      '}',
    )
  }
  const css = `${lines.join('\n')}\n`
  writeFileSync(FONTS_CSS_PATH, css)
  return css
}

/**
 * 入口：生成三层字体产物、清单与样式，并执行预算断言。
 *
 * 失败方式：任何输入缺失、源字体校验失败、子集化失败、预算越界都抛出异常并以非 0 退出；
 * 不写“部分成功”的产物（woff2 在预算检查通过后才落盘）。
 */
async function main() {
  const { source } = parseArgs(process.argv.slice(2))
  const tiers = loadConfig(path.join(FONTS_TOOL_DIR, 'tiers.json'), 'tiers.json')
  const sourceFontConfig = loadConfig(path.join(FONTS_TOOL_DIR, 'source-font.json'), 'source-font.json')
  const latinCharacters = [
    ...new Set(readText(path.join(FONTS_TOOL_DIR, tiers.latin.file)).replace(/\r?\n+$/u, '')),
  ]
  const frequencyCharacters = readText(path.join(FONTS_TOOL_DIR, tiers.frequency.file))
    .split(/\r?\n/u)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => [...line][0])
  if (latinCharacters.some((character) => /\p{Script=Han}/u.test(character))) {
    throw new Error('[fonts] latin.txt 不应包含汉字')
  }
  if (frequencyCharacters.some((character) => !/\p{Script=Han}/u.test(character))) {
    throw new Error('[fonts] frequency.txt 只允许汉字，每行一个字符')
  }
  if (frequencyCharacters.length < Number(tiers.frequency.extTop)) {
    throw new Error(
      `[fonts] frequency.txt 只有 ${frequencyCharacters.length} 个字符，少于 extTop=${tiers.frequency.extTop}`,
    )
  }

  const sourceFont = await resolveSourceFont(source, sourceFontConfig)
  const { default: subsetFont } = await import('subset-font')
  console.log(`[fonts] subset-font ${readSubsetFontVersion()}；源字体 ${sourceFontConfig.version}（${sourceFont.byteLength} B）`)

  const derived = deriveLayers(tiers, latinCharacters, frequencyCharacters)
  console.log(
    `[fonts] 字符来源：latin=${derived.stats.latin}，频率=${derived.stats.frequency}，` +
      `首屏源=${derived.stats.firstScreen}，产品文案=${derived.stats.product}，seed=${derived.stats.seed}`,
  )

  const layerResults = {}
  const fontMissing = new Set()
  for (const layerId of ['core', 'ui', 'ext']) {
    const result = await subsetLayer(
      subsetFont,
      sourceFont,
      derived.layers[layerId],
      tiers.subsetOptions,
      tiers.variationAxes,
    )
    for (const character of result.missingCharacters) fontMissing.add(character)
    if (result.missingCharacters.length > 0) {
      console.warn(
        `[fonts] ${layerId}：${result.missingCharacters.length} 个请求字符在源字体中无字形，已从 unicode-range 排除：` +
          result.missingCharacters.join(''),
      )
    }
    layerResults[layerId] = result
    console.log(
      `[fonts] ${layerId}：${result.characters} 字符 → ${result.bytes} B（${(result.bytes / 1024).toFixed(1)} KiB），` +
        `${result.segments} 段 unicode-range（woff2 ${result.woff2Ms}ms / sfnt ${result.sfntMs}ms）`,
    )
  }

  const budgets = tiers.budgets
  const totalBytes = Object.values(layerResults).reduce((sum, layer) => sum + layer.bytes, 0)
  const fileCount = Object.keys(layerResults).length
  if (fileCount > Number(budgets.maxFiles)) {
    throw new Error(`[fonts] 字体文件数 ${fileCount} 超过预算 ${budgets.maxFiles}`)
  }
  if (totalBytes > Number(budgets.maxTotalBytes)) {
    throw new Error(
      `[fonts] 字体总字节 ${totalBytes} 超过预算 ${budgets.maxTotalBytes}；` +
        `请缩减频率层或调整分层（不允许静默超预算入库）`,
    )
  }
  if (layerResults.core.bytes > Number(budgets.maxCoreBytes)) {
    throw new Error(
      `[fonts] core 首屏字体 ${layerResults.core.bytes} B 超过预算 ${budgets.maxCoreBytes} B`,
    )
  }
  const maxSegments = Number(budgets.maxUnicodeRangeSegments)
  for (const layerId of ['core', 'ui', 'ext']) {
    if (layerResults[layerId].segments > maxSegments) {
      throw new Error(`[fonts] ${layerId} unicode-range 段数 ${layerResults[layerId].segments} 超过 ${maxSegments}`)
    }
  }

  mkdirSync(ASSETS_FONT_DIR, { recursive: true })
  const layers = []
  for (const layerId of ['core', 'ui', 'ext']) {
    const config = tiers.layers[layerId]
    const result = layerResults[layerId]
    const file = String(config.file)
    writeFileSync(path.join(ASSETS_FONT_DIR, file), result.woff2)
    layers.push({
      id: layerId,
      file,
      purpose: config.purpose,
      fontDisplay: config.fontDisplay,
      preload: Boolean(config.preload),
      weight: tiers.weightRange,
      bytes: result.bytes,
      sha256: result.sha256,
      requestedChars: derived.layers[layerId].length,
      characters: result.characters,
      segments: result.segments,
      unicodeRange: result.unicodeRange,
      fontMissingCharacters: result.missingCharacters,
    })
  }

  const manifest = {
    schemaVersion: SCHEMA_VERSION,
    fontFamily: tiers.fontFamily,
    fontStyle: tiers.fontStyle,
    weightRange: tiers.weightRange,
    source: {
      name: sourceFontConfig.name,
      version: sourceFontConfig.version,
      file: sourceFontConfig.file,
      url: sourceFontConfig.url,
      bytes: sourceFontConfig.bytes,
      sha256: sourceFontConfig.sha256,
      license: sourceFontConfig.license,
      copyright: sourceFontConfig.copyright,
      licenseFile: 'apps/web/public/licenses/OFL-NotoSansSC.txt',
    },
    generator: {
      tool: 'subset-font',
      version: readSubsetFontVersion(),
      command: 'pnpm fonts:build',
      options: { ...tiers.subsetOptions, variationAxes: tiers.variationAxes },
    },
    frequency: {
      file: `tools/fonts/${tiers.frequency.file}`,
      source: 'jieba dict.txt（MIT）',
      top: Number(tiers.frequency.extTop),
      coreTop: Number(tiers.frequency.coreTop),
    },
    layers,
    totals: {
      files: layers.length,
      bytes: totalBytes,
      characters: layers.reduce((sum, layer) => sum + layer.characters, 0),
    },
    coverage: {
      firstScreenCharacters: derived.stats.firstScreen,
      productHanCharacters: derived.stats.product,
      seedHanCharacters: derived.stats.seed,
      frequencyCharacters: derived.stats.frequency,
      fontMissingCharacters: [...fontMissing].sort((left, right) =>
        (left.codePointAt(0) ?? 0) - (right.codePointAt(0) ?? 0),
      ),
    },
    budgets: {
      maxFiles: Number(budgets.maxFiles),
      maxTotalBytes: Number(budgets.maxTotalBytes),
      maxCoreBytes: Number(budgets.maxCoreBytes),
      maxFirstScreenFontRequests: Number(budgets.maxFirstScreenFontRequests),
    },
  }
  writeFileSync(
    path.join(ASSETS_FONT_DIR, 'fonts.manifest.json'),
    `${JSON.stringify(manifest, null, 2)}\n`,
  )
  writeFontsCss(tiers, sourceFontConfig, manifest)

  // 回读校验：清单范围必须能被解析，且与集合一致；防止写出内部不一致的产物。
  for (const layer of layers) {
    const parsed = parseUnicodeRange(layer.unicodeRange)
    if (parsed.size !== layer.characters) {
      throw new Error(`[fonts] ${layer.id} 清单码位数与 unicode-range 解析结果不一致`)
    }
  }

  const manifestPath = path.relative(REPO_ROOT, FONTS_MANIFEST_PATH)
  const cssStats = statSync(FONTS_CSS_PATH)
  console.log(
    `[fonts] 完成：${layers.length} 个文件 / ${totalBytes} B（${(totalBytes / 1024).toFixed(1)} KiB）` +
      `；core ${(layerResults.core.bytes / 1024).toFixed(1)} KiB ≤ ` +
      `${(Number(budgets.maxCoreBytes) / 1024).toFixed(0)} KiB；manifest=${manifestPath}`,
  )
  console.log(
    `[fonts] fonts.css ${cssStats.size} B；首屏预载仅 core；源字体缺失字形 ${fontMissing.size} 个`,
  )
}

main().catch((error) => {
  console.error(String(error instanceof Error ? error.message : error))
  process.exitCode = 1
})
