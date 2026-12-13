/**
 * 字体构建门禁：校验生成物、构建产物与运行时接入的一致性，失败即以非 0 退出。
 *
 * 职责（只读，不修复、不重写产物）：
 * - 生成物一致性：`fonts.manifest.json` 与 `apps/web/src/assets/fonts/*.woff2` 的字节/SHA-256、
 *   `fonts.css` 的 `@font-face`（族名/字重/font-display/src/unicode-range）三者必须一致；
 * - 产物预算：dist 字体文件恰 3 个、无 woff/ttf/otf、总量与 core 单文件字节不超预算；
 * - 首屏时序：`dist/index.html` 恰 1 个字体 preload，指向 core、带 crossorigin 且为低优先级，
 *   ui/ext 不得 preload；
 * - 样式预算：合并后的主 CSS 恰 3 个 `@font-face`，raw/Brotli 不超预算；
 * - drift：dist 汉字 + seed 汉字 100% 落在三层 unicode-range 内（源字体确实缺字形的字符
 *   记录在 manifest 的 `fontMissingCharacters`，按显式系统回退放行），否则提示重新生成；
 * - 消费方约束：tokens 首族为品牌族、SW 含字体缓存分支、依赖中不得出现 fontsource。
 *
 * 边界：在 `apps/web` 生产构建之后运行（构建插件在 closeBundle 调用；site 适配器也会单独调用），
 * 不生成/修改字体文件，不联网，不启动服务。
 *
 * 依赖方向：Node 内置模块 + `./fonts-lib.mjs`；不导入 Vite/React 代码。
 *
 * 关键不变量：本脚本的结论必须可由“仓库内文件 + dist”完全重放，不读取时间/网络/环境变量；
 * 任一断言失败都输出可执行的修复提示（`pnpm fonts:build`）。
 */
import { existsSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import {
  ASSETS_FONT_DIR,
  FONTS_CSS_PATH,
  FONTS_MANIFEST_PATH,
  FONTS_TOOL_DIR,
  LAYER_IDS,
  REPO_ROOT,
  WEB_DIST_DIR,
  hanFromDist,
  hanFromSeed,
  parseUnicodeRange,
  readJson,
  readText,
  sha256,
  walkFiles,
} from './fonts-lib.mjs'

const failures = []
const notes = []

/**
 * 记录一条断言失败。
 *
 * @param {string} message 失败原因（含期望/实际值）。
 */
function fail(message) {
  failures.push(message)
}

/**
 * 记录一条可通过的检查摘要。
 *
 * @param {string} message 摘要文本。
 */
function note(message) {
  notes.push(message)
}

/**
 * 断言条件成立。
 *
 * @param {unknown} condition 条件。
 * @param {string} message 失败原因。
 */
function expect(condition, message) {
  if (!condition) fail(message)
}

/**
 * 解析命令行参数。
 *
 * @param {string[]} argv `process.argv.slice(2)`。
 * @returns {{ dist: string, root: string, assetBase: string }} 构建产物目录、仓库根目录（默认由本文件位置推导）与构建资源基址。
 */
function parseArgs(argv) {
  let dist = WEB_DIST_DIR
  let root = REPO_ROOT
  let assetBase = '/'
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index]
    if (argument === '--dist') {
      dist = path.resolve(argv[index + 1] ?? dist)
      index += 1
      continue
    }
    if (argument === '--root') {
      root = path.resolve(argv[index + 1] ?? root)
      index += 1
      continue
    }
    if (argument === '--asset-base') {
      assetBase = argv[index + 1] ?? assetBase
      index += 1
      continue
    }
    throw new Error(`[font-gate] 未知参数：${argument}`)
  }
  return { dist, root, assetBase }
}

/**
 * 从清单逐层解析码位集合。
 *
 * @param {Record<string, any>} manifest 字体清单。
 * @returns {Map<string, Set<number>>} 层 id → 码位集合。
 */
function layerCodePoints(manifest) {
  const byLayer = new Map()
  for (const layer of manifest.layers ?? []) {
    byLayer.set(layer.id, parseUnicodeRange(layer.unicodeRange ?? []))
  }
  return byLayer
}

/**
 * 校验 `fonts.css`：单一字体族、三层 `@font-face`、display/weight/src/unicode-range 与清单一致、
 * 不引用远程字体。
 *
 * @param {string} css `fonts.css` 内容。
 * @param {Record<string, any>} manifest 字体清单。
 */
function checkFontsCss(css, manifest) {
  const blocks = css.match(/@font-face\s*\{[\s\S]*?\}/gu) ?? []
  expect(blocks.length === LAYER_IDS.length, `fonts.css 必须恰有 ${LAYER_IDS.length} 个 @font-face，实际 ${blocks.length}`)
  const families = new Set()
  const declarations = new Map()
  for (const block of blocks) {
    const display = /font-display:\s*([^;]+);/u.exec(block)?.[1]?.trim()
    const family = /font-family:\s*"([^"]+)"/u.exec(block)?.[1]
    const file = /url\("([^"]+\.woff2)"\)/u.exec(block)?.[1]
    const weight = /font-weight:\s*([^;]+);/u.exec(block)?.[1]?.trim()
    const unicodeRange = /unicode-range:\s*([^;]+);/u.exec(block)?.[1]?.trim()
    if (family) families.add(family)
    if (!file) {
      fail('fonts.css 存在缺少 woff2 src 的 @font-face')
      continue
    }
    declarations.set(path.basename(file), { display, weight, unicodeRange })
  }
  expect(families.size === 1, `fonts.css 只允许一个字体族，实际 ${[...families].join(', ')}`)
  expect(families.has(manifest.fontFamily), `fonts.css 字体族应为 "${manifest.fontFamily}"`)
  for (const layer of manifest.layers ?? []) {
    const declaration = declarations.get(layer.file)
    if (!declaration) {
      fail(`fonts.css 缺少 ${layer.file} 的 @font-face`)
      continue
    }
    expect(
      declaration.display === layer.fontDisplay,
      `${layer.id} 的 font-display 应为 ${layer.fontDisplay}，实际 ${declaration.display}`,
    )
    expect(
      declaration.weight === manifest.weightRange,
      `${layer.id} 的 font-weight 应为 ${manifest.weightRange}，实际 ${declaration.weight}`,
    )
    expect(Boolean(declaration.unicodeRange), `${layer.id} 缺少 unicode-range`)
    if (declaration.unicodeRange) {
      const cssSegments = declaration.unicodeRange.split(',').map((segment) => segment.trim())
      expect(
        JSON.stringify(cssSegments) === JSON.stringify(layer.unicodeRange),
        `${layer.id} 的 unicode-range 与 manifest 不一致`,
      )
    }
  }
  expect(!/url\(\s*["']?https?:/u.test(css), 'fonts.css 不得引用远程字体（只允许自托管）')
  expect(!/@fontsource/iu.test(css), 'fonts.css 不得引入 @fontsource')
}

/**
 * 校验生成物与清单一致、总量预算。
 *
 * @param {Record<string, any>} manifest 字体清单。
 */
function checkGeneratedAssets(manifest) {
  const budgets = manifest.budgets ?? {}
  expect(Array.isArray(manifest.layers) && manifest.layers.length === LAYER_IDS.length, '清单必须恰有 3 层')
  const ids = (manifest.layers ?? []).map((layer) => layer.id).join(',')
  expect(ids === LAYER_IDS.join(','), `清单层顺序必须为 ${LAYER_IDS.join(',')}，实际 ${ids}`)
  let totalBytes = 0
  let coreBytes = 0
  for (const layer of manifest.layers ?? []) {
    const filePath = path.join(ASSETS_FONT_DIR, layer.file)
    if (!existsSync(filePath)) {
      fail(`缺少生成物 apps/web/src/assets/fonts/${layer.file}`)
      continue
    }
    const content = readFileSync(filePath)
    totalBytes += content.byteLength
    if (layer.id === 'core') coreBytes = content.byteLength
    expect(
      content.byteLength === layer.bytes,
      `${layer.file} 字节 ${content.byteLength} 与清单 ${layer.bytes} 不一致`,
    )
    expect(
      sha256(content) === layer.sha256,
      `${layer.file} SHA-256 与清单不一致（产物被手改或未重新生成？）`,
    )
    const segments = parseUnicodeRange(layer.unicodeRange ?? [])
    expect(segments.size === layer.characters, `${layer.id} unicode-range 码位数与 characters 不一致`)
  }
  expect(
    totalBytes === manifest.totals?.bytes,
    `清单总和 ${manifest.totals?.bytes} 与文件实际总字节 ${totalBytes} 不一致`,
  )
  expect(
    totalBytes <= Number(budgets.maxTotalBytes),
    `字体总字节 ${totalBytes} 超过预算 ${budgets.maxTotalBytes}`,
  )
  expect(
    coreBytes <= Number(budgets.maxCoreBytes),
    `core 首屏字体 ${coreBytes} B 超过预算 ${budgets.maxCoreBytes}`,
  )
  note(
    `生成物：${manifest.layers?.length} 个 woff2 / ${totalBytes} B；core ${coreBytes} B`,
  )
}

/**
 * 校验 dist 字体文件：数量、格式、命名、SHA-256 与预算。
 *
 * @param {string} distDir 构建产物目录。
 * @param {Record<string, any>} manifest 字体清单。
 * @returns {Map<string, string>} 层 id → dist 字体文件名。
 */
function checkDistFonts(distDir, manifest) {
  const budgets = manifest.budgets ?? {}
  const assetsDir = path.join(distDir, 'assets')
  const fontFiles = walkFiles(assetsDir).filter((file) => /\.(?:woff2?|ttf|otf)$/iu.test(file))
  const relative = (file) => path.relative(distDir, file).split(path.sep).join('/')
  const rejected = fontFiles.filter((file) => !file.endsWith('.woff2'))
  expect(rejected.length === 0, `dist 出现不允许的字体格式：${rejected.map(relative).join(', ')}`)
  const woff2Files = fontFiles.filter((file) => file.endsWith('.woff2'))
  expect(
    woff2Files.length === LAYER_IDS.length,
    `dist 字体文件必须恰为 ${LAYER_IDS.length} 个，实际 ${woff2Files.length}：${woff2Files.map(relative).join(', ')}`,
  )
  const byLayer = new Map()
  let totalBytes = 0
  let coreBytes = 0
  for (const layer of manifest.layers ?? []) {
    const pattern = new RegExp(`^noto-sans-sc-${layer.id}-[\\w-]+\\.woff2$`, 'u')
    const matches = woff2Files.filter((file) => pattern.test(path.basename(file)))
    expect(matches.length === 1, `dist 缺少 ${layer.id} 层字体或命名不符合 hash 规则`)
    if (matches.length !== 1) continue
    const fileName = path.basename(matches[0])
    byLayer.set(layer.id, fileName)
    const content = readFileSync(matches[0])
    totalBytes += content.byteLength
    if (layer.id === 'core') coreBytes = content.byteLength
    expect(
      sha256(content) === layer.sha256,
      `dist ${fileName} 与生成物 SHA-256 不一致（构建未重新打包？）`,
    )
    expect(
      content.byteLength === layer.bytes,
      `dist ${fileName} 字节 ${content.byteLength} 与清单 ${layer.bytes} 不一致`,
    )
  }
  expect(
    totalBytes <= Number(budgets.maxTotalBytes),
    `dist 字体总字节 ${totalBytes} 超过预算 ${budgets.maxTotalBytes}`,
  )
  expect(
    coreBytes <= Number(budgets.maxCoreBytes),
    `dist core 字体 ${coreBytes} B 超过预算 ${budgets.maxCoreBytes}`,
  )
  note(`dist 字体：${woff2Files.length} 个 / ${totalBytes} B（core ${coreBytes} B）`)
  return byLayer
}

/**
 * 校验首屏 HTML：字体 preload 恰 1 个且只指向 core。
 *
 * @param {string} distDir 构建产物目录。
 * @param {Map<string, string>} distFontFiles 层 id → dist 字体文件名。
 * @param {Record<string, any>} manifest 字体清单。
 */
function checkPreload(distDir, distFontFiles, manifest) {
  const indexPath = path.join(distDir, 'index.html')
  if (!existsSync(indexPath)) {
    fail('dist/index.html 不存在，无法校验字体 preload')
    return
  }
  const html = readFileSync(indexPath, 'utf8')
  const tags = [...html.matchAll(/<link\b[^>]*\bas="font"[^>]*>/gu)].map((match) => match[0])
  const budgetRequests = Number(manifest.budgets?.maxFirstScreenFontRequests ?? 1)
  expect(
    tags.length === budgetRequests,
    `首屏字体 preload 必须恰为 ${budgetRequests} 个，实际 ${tags.length} 个`,
  )
  const coreFile = distFontFiles.get('core')
  if (!coreFile) return
  for (const tag of tags) {
    const href = /href="([^"]+)"/u.exec(tag)?.[1] ?? ''
    expect(/rel="preload"/u.test(tag), `字体 preload 缺少 rel="preload"：${tag}`)
    expect(/type="font\/woff2"/u.test(tag), `字体 preload 缺少 type="font/woff2"：${tag}`)
    expect(/\bcrossorigin\b/u.test(tag), `字体 preload 缺少 crossorigin：${tag}`)
    expect(/fetchpriority="low"/u.test(tag), `字体 preload 应为 fetchpriority="low"：${tag}`)
    expect(href.endsWith(coreFile), `字体 preload 必须指向 core（${coreFile}），实际 ${href}`)
    for (const layer of manifest.layers ?? []) {
      if (layer.id === 'core') continue
      expect(
        !href.endsWith(String(distFontFiles.get(layer.id) ?? '')),
        `不得 preload ${layer.id} 层字体`,
      )
    }
  }
  note('首屏字体 preload：1 个 / core / crossorigin / fetchpriority=low')
  notes.push(`preload href：${(html.match(/<link\b[^>]*\bas="font"[^>]*>/u)?.[0] ?? '').trim()}`)
}

/**
 * 校验合并后的主 CSS 与字体相关的样式预算。
 *
 * @param {string} distDir 构建产物目录。
 * @param {Record<string, any>} manifest 字体清单。
 * @param {string} assetBase 构建资源基址（CDN 绝对 URL 或 `/`）。
 */
function checkDistCss(distDir, manifest, assetBase) {
  const cssFiles = walkFiles(path.join(distDir, 'assets')).filter((file) => file.endsWith('.css'))
  expect(cssFiles.length === 1, `dist 应恰有 1 个合并 CSS，实际 ${cssFiles.length}`)
  if (cssFiles.length === 0) return
  const css = readFileSync(cssFiles[0], 'utf8')
  const faceCount = (css.match(/@font-face/gu) ?? []).length
  expect(faceCount === LAYER_IDS.length, `主 CSS 必须恰有 ${LAYER_IDS.length} 个 @font-face，实际 ${faceCount}`)
  const rangeCount = (css.match(/unicode-range:/gu) ?? []).length
  expect(rangeCount === LAYER_IDS.length, `主 CSS 每个 @font-face 都必须带 unicode-range，实际 ${rangeCount} 段声明`)
  for (const layer of manifest.layers ?? []) {
    expect(
      new RegExp(`noto-sans-sc-${layer.id}-[\\w-]+\\.woff2`, 'u').test(css),
      `主 CSS 未引用 ${layer.id} 层字体`,
    )
  }
  // 字体只能来自构建资源基址（同源 `/` 或站点 CDN 源）；其它远程字体一律拒绝。
  const remoteUrls = [...css.matchAll(/url\(\s*["']?(https?:\/\/[^"')]+)/gu)].map(
    (match) => match[1],
  )
  const allowedAssetPrefix = /^https?:\/\//u.test(assetBase) ? assetBase : null
  const disallowedUrls = remoteUrls.filter(
    (url) => !(allowedAssetPrefix !== null && url.startsWith(allowedAssetPrefix)),
  )
  expect(
    disallowedUrls.length === 0,
    `主 CSS 出现构建资源基址之外的远程 URL：${disallowedUrls.slice(0, 3).join(', ')}`,
  )
  const budgets = manifest.budgets ?? {}
  const rawBytes = statSync(cssFiles[0]).size
  expect(rawBytes <= Number(budgets.maxCssRawBytes ?? Number.MAX_SAFE_INTEGER), `主 CSS raw ${rawBytes} B 超过预算`)
  const brotliPath = `${cssFiles[0]}.br`
  if (existsSync(brotliPath)) {
    const brotliBytes = statSync(brotliPath).size
    expect(
      brotliBytes <= Number(budgets.maxCssBrotliBytes ?? Number.MAX_SAFE_INTEGER),
      `主 CSS br ${brotliBytes} B 超过预算`,
    )
    note(`主 CSS：${rawBytes} B raw / ${brotliBytes} B br，@font-face ${faceCount} 个`)
  } else {
    note(`主 CSS：${rawBytes} B raw，@font-face ${faceCount} 个（未找到 .br 预压缩产物）`)
  }
}

/**
 * 校验文案覆盖（drift）：dist 汉字 + seed 汉字必须落在三层范围或源字体缺字边界内。
 *
 * @param {string} distDir 构建产物目录。
 * @param {Record<string, any>} manifest 字体清单。
 */
function checkCoverage(distDir, manifest) {
  const covered = new Set()
  for (const codePoints of layerCodePoints(manifest).values()) {
    for (const codePoint of codePoints) covered.add(codePoint)
  }
  const fontMissing = new Set(manifest.coverage?.fontMissingCharacters ?? [])
  // 与生成器共用同一份 tiers.json，避免门禁与生成器的字符来源配置漂移。
  const tiers = readJson(path.join(FONTS_TOOL_DIR, 'tiers.json'))
  const product = hanFromDist(distDir, tiers.productText.extensions)
  const seed = hanFromSeed(tiers.seed.dirs, tiers.seed.extensions)
  const uncovered = new Set()
  for (const character of [...product, ...seed]) {
    const codePoint = character.codePointAt(0) ?? 0
    if (covered.has(codePoint)) continue
    if (fontMissing.has(character)) continue
    uncovered.add(character)
  }
  if (uncovered.size > 0) {
    fail(
      `检测到 ${uncovered.size} 个文案汉字不在三层 unicode-range 中：${[...uncovered].join('')}；` +
        `请运行 pnpm fonts:build 重新生成字体后重新构建`,
    )
  }
  note(
    `文案覆盖：产品 ${product.size} 字 / seed ${seed.size} 字，未覆盖 ${uncovered.size}，` +
      `源字体缺字形 ${fontMissing.size}`,
  )
}

/**
 * 校验消费方接入：tokens 首族、SW 字体缓存、禁止 fontsource 依赖。
 *
 * @param {string} root 仓库根目录。
 */
function checkConsumers(root) {
  // token 四层拆分后，字体 token 在 primitives 里、语义别名在 semantic 里；按 var() 链解析后校验。
  const tokenFiles = ['primitives.css', 'semantic.css', 'themes.css', 'components.css'].map((file) =>
    readText(path.join(root, 'apps/web/src/styles/tokens', file)),
  )
  const declarations = new Map()
  for (const text of tokenFiles) {
    for (const match of text.replace(/\/\*[\s\S]*?\*\//gu, '').matchAll(/(--[\w-]+)\s*:\s*([^;]+);/gu)) {
      declarations.set(match[1], match[2].replace(/\s+/gu, ' ').trim())
    }
  }
  const resolve = (name, seen = new Set()) => {
    if (!declarations.has(name) || seen.has(name)) return undefined
    seen.add(name)
    return declarations
      .get(name)
      .replace(/var\(\s*(--[\w-]+)\s*(?:,([^)]*))?\)/gu, (_, ref, fallback) => resolve(ref, seen) ?? fallback ?? `var(${ref})`)
  }
  for (const token of ['--font-ui', '--font-display', '--font-number']) {
    expect(
      (resolve(token) ?? '').trimStart().startsWith(`"Noto Sans SC"`),
      `${token} 必须以 "Noto Sans SC" 打头`,
    )
  }
  expect(!(resolve('--font-mono') ?? '').includes('Noto Sans SC'), '--font-mono 保持系统等宽栈，不得使用品牌字体（显式不统一边界）')

  const serviceWorker = readText(path.join(root, 'apps/web/public/sw.js'))
  expect(
    /request\.destination\s*===\s*"font"/u.test(serviceWorker),
    'sw.js 必须按 request.destination === "font" 缓存字体（离线统一）',
  )

  for (const packagePath of ['package.json', 'apps/web/package.json']) {
    const packageJson = readJson(path.join(root, packagePath))
    const dependencies = {
      ...packageJson.dependencies,
      ...packageJson.devDependencies,
    }
    for (const name of Object.keys(dependencies)) {
      expect(!/@fontsource/u.test(name), `${packagePath} 不得依赖 ${name}（禁止回退到全量 fontsource）`)
    }
  }
}

const { dist, root, assetBase } = parseArgs(process.argv.slice(2))
try {
  if (!existsSync(FONTS_MANIFEST_PATH)) {
    fail(`缺少字体清单 ${path.relative(REPO_ROOT, FONTS_MANIFEST_PATH)}，先运行 pnpm fonts:build`)
  } else {
    const manifest = readJson(FONTS_MANIFEST_PATH)
    expect(manifest.schemaVersion === 1, `字体清单 schemaVersion 必须为 1，实际 ${manifest.schemaVersion}`)
    const fontsCss = readText(FONTS_CSS_PATH)
    checkGeneratedAssets(manifest)
    checkFontsCss(fontsCss, manifest)
    const distFontFiles = checkDistFonts(dist, manifest)
    checkPreload(dist, distFontFiles, manifest)
    checkDistCss(dist, manifest, assetBase)
    checkCoverage(dist, manifest)
    checkConsumers(root)
  }
} catch (error) {
  failures.push(String(error instanceof Error ? error.message : error))
}

if (failures.length > 0) {
  console.error(`[font-gate] 失败 ${failures.length} 项：`)
  for (const failure of failures) console.error(`  ✗ ${failure}`)
  process.exitCode = 1
} else {
  console.log('[font-gate] 通过：')
  for (const line of notes) console.log(`  ✓ ${line}`)
}
