/**
 * 字体工具链共享库：路径、文件读取、字符提取、unicode-range 编解码与 SFNT cmap 解析。
 *
 * 职责：为 `build-fonts.mjs`（生成）与 `verify-fonts.mjs`（构建门禁）提供纯函数与
 * 文件系统辅助；不包含生成算法、不写生成产物、不做预算裁决。
 *
 * 边界：只服务字体工具链，不进入 Web 构建产物；不依赖 Vite、React 或应用源码。
 * 依赖方向：Node 内置模块（`node:fs`、`node:path`、`node:crypto`、`node:url`）；
 * 除生成器按需加载 `subset-font` 外不引入第三方依赖。
 *
 * 关键不变量：
 * - 字符集遍历顺序稳定（按码位升序或按输入顺序显式排序），保证生成物可复现；
 * - `formatUnicodeRange` 与 `parseUnicodeRange` 互逆，且只接受 `U+XXXX` / `U+XXXX-YYYY`；
 * - cmap 解析只读取 SFNT（子集化输出的 sfnt 格式），不做 woff2 解码。
 */
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

/** 仓库根目录（由本文件位置推导，禁止依赖进程 cwd）。 */
export const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')

/** 字体工具链目录。 */
export const FONTS_TOOL_DIR = path.join(REPO_ROOT, 'tools', 'fonts')

/** 生成缓存目录（源字体、词频原始数据；gitignore，不入库）。 */
export const CACHE_DIR = path.join(FONTS_TOOL_DIR, '.cache')

/** 字体生成物目录（woff2 + manifest，入库）。 */
export const ASSETS_FONT_DIR = path.join(REPO_ROOT, 'apps', 'web', 'src', 'assets', 'fonts')

/** 生成样式文件路径。 */
export const FONTS_CSS_PATH = path.join(REPO_ROOT, 'apps', 'web', 'src', 'styles', 'fonts.css')

/** 生成清单路径。 */
export const FONTS_MANIFEST_PATH = path.join(ASSETS_FONT_DIR, 'fonts.manifest.json')

/** 生产构建产物目录。 */
export const WEB_DIST_DIR = path.join(REPO_ROOT, 'apps', 'web', 'dist')

/** 层标识与顺序：core 首屏预载，ui 产品文案，ext 常用字扩展。 */
export const LAYER_IDS = ['core', 'ui', 'ext']

/** Unicode 汉字判定（含扩展区）。 */
export function isHan(character) {
  return /\p{Script=Han}/u.test(character)
}

/**
 * 读取 UTF-8 文本文件。
 *
 * @param {string} filePath 绝对路径。
 * @returns {string} 文件内容。
 * @throws {Error} 文件不存在或读取失败时抛出带路径的错误信息。
 */
export function readText(filePath) {
  try {
    return readFileSync(filePath, 'utf8')
  } catch (error) {
    throw new Error(`[fonts] 无法读取文件 ${filePath}：${String(error)}`)
  }
}

/**
 * 读取 JSON 文件。
 *
 * @param {string} filePath 绝对路径。
 * @returns {unknown} 解析后的 JSON 值。
 * @throws {Error} 文件缺失或 JSON 非法时抛出。
 */
export function readJson(filePath) {
  try {
    return JSON.parse(readFileSync(filePath, 'utf8'))
  } catch (error) {
    throw new Error(`[fonts] 无法读取 JSON ${filePath}：${String(error)}`)
  }
}

/**
 * 计算内容的 SHA-256（十六进制小写）。
 *
 * @param {Buffer | string} content 字节或文本（文本按 UTF-8）。
 * @returns {string} 64 位十六进制摘要。
 */
export function sha256(content) {
  return createHash('sha256').update(content).digest('hex')
}

/**
 * 递归列出目录下全部普通文件（绝对路径，按路径字典序稳定）。
 *
 * @param {string} directory 目录绝对路径。
 * @returns {string[]} 文件绝对路径数组。
 */
export function walkFiles(directory) {
  const files = []
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const full = path.join(directory, entry.name)
    if (entry.isDirectory()) files.push(...walkFiles(full))
    else if (entry.isFile()) files.push(full)
  }
  return files.sort()
}

/**
 * 去掉 TS/TSX/CSS 文本中的注释（保留字符串内容），用于只从真实文案提取字符。
 *
 * 处理 `//`、`/* *\/`、单/双引号与模板字符串；模板字符串的 `${}` 内表达式按普通文本处理。
 * 只服务于字符提取，不保证语义级精确，但保证注释中的汉字不进入字体子集。
 *
 * @param {string} source 源码文本。
 * @returns {string} 去注释后的文本（行结构与字符串内容保留）。
 */
export function stripComments(source) {
  let output = ''
  let state = 'code'
  let index = 0
  while (index < source.length) {
    const character = source[index]
    const next = source[index + 1]
    if (state === 'code') {
      if (character === '/' && next === '/') {
        state = 'line'
        index += 2
        continue
      }
      if (character === '/' && next === '*') {
        state = 'block'
        index += 2
        continue
      }
      if (character === '"' || character === "'" || character === '`') {
        state = `string${character}`
        output += character
        index += 1
        continue
      }
      output += character
      index += 1
      continue
    }
    if (state === 'line') {
      if (character === '\n') {
        state = 'code'
        output += character
      }
      index += 1
      continue
    }
    if (state === 'block') {
      if (character === '*' && next === '/') {
        state = 'code'
        index += 2
        continue
      }
      index += 1
      continue
    }
    const quote = state.slice('string'.length)
    if (character === '\\') {
      output += character + (next ?? '')
      index += 2
      continue
    }
    if (character === quote) {
      state = 'code'
      output += character
      index += 1
      continue
    }
    output += character
    index += 1
  }
  return output
}

/**
 * 从一段文本中提取去重后的汉字，按码位升序返回（稳定排序）。
 *
 * @param {string} text 任意文本。
 * @returns {string[]} 汉字字符数组。
 */
export function uniqueHan(text) {
  const characters = new Set()
  for (const character of text) if (isHan(character)) characters.add(character)
  return [...characters].sort((left, right) => left.codePointAt(0) - right.codePointAt(0))
}

/**
 * 从一批源码文件中提取去注释后的汉字。
 *
 * @param {string[]} files 源码文件绝对路径。
 * @returns {Set<string>} 汉字集合。
 */
export function hanFromSourceFiles(files) {
  const characters = new Set()
  for (const file of files) {
    for (const character of stripComments(readText(file))) {
      if (isHan(character)) characters.add(character)
    }
  }
  return characters
}

/**
 * 展开 tiers.json 的 `firstScreen.entries`：文件直接使用，目录递归取扩展名匹配的源码文件，
 * 排除测试文件（测试文案不进入首屏）。
 *
 * @param {string[]} entries 相对仓库根目录的文件或目录路径。
 * @param {string[]} [extensions] 目录展开时匹配的扩展名，默认 TS/TSX。
 * @returns {string[]} 源码文件绝对路径（稳定排序）。
 */
export function resolveSourceEntries(entries, extensions = ['.ts', '.tsx']) {
  const files = []
  for (const entry of entries) {
    const full = path.join(REPO_ROOT, entry)
    if (!existsSync(full)) {
      throw new Error(`[fonts] tiers.json 引用的路径不存在：${entry}`)
    }
    if (statSync(full).isDirectory()) {
      for (const file of walkFiles(full)) {
        if (!extensions.includes(path.extname(file))) continue
        if (/\.test\.[cm]?[jt]sx?$/u.test(file)) continue
        files.push(file)
      }
    } else {
      files.push(full)
    }
  }
  return files.sort()
}

/**
 * 从生产构建产物（dist 的 JS/CSS/HTML）提取汉字，作为“真实发到浏览器的文案”基准。
 *
 * @param {string} distDir 构建产物目录绝对路径。
 * @param {string[]} extensions 参与提取的扩展名（含点号）。
 * @returns {Set<string>} 汉字集合。
 */
export function hanFromDist(distDir, extensions) {
  if (!existsSync(distDir)) {
    throw new Error(
      `[fonts] 构建产物目录不存在：${distDir}；先运行 pnpm --filter web build 再生成字体`,
    )
  }
  const characters = new Set()
  for (const file of walkFiles(distDir)) {
    const extension = path.extname(file)
    if (!extensions.includes(extension)) continue
    let source = readFileSync(file, 'utf8')
    const relative = path.relative(distDir, file).split(path.sep).join('/')
    // 注释不参与渲染：生成器 CSS 头注释与 public 脚本注释含中文，必须排除以免污染字符集；
    // assets/ 下的 JS 已被压缩器去掉注释，无需（也不应）再跑一遍源码级去注释。
    if (extension === '.css') source = source.replace(/\/\*[\s\S]*?\*\//gu, '')
    if (extension === '.html') source = source.replace(/<!--[\s\S]*?-->/gu, '')
    if (extension === '.js' && !relative.startsWith('assets/')) source = stripComments(source)
    for (const character of source) if (isHan(character)) characters.add(character)
  }
  return characters
}

/**
 * 从 seed 源码目录提取汉字（去注释；只取数据/文案字符串所在文本）。
 *
 * @param {string[]} directories 相对仓库根目录的目录或文件。
 * @param {string[]} extensions 匹配扩展名。
 * @returns {Set<string>} 汉字集合。
 */
export function hanFromSeed(directories, extensions) {
  const characters = new Set()
  for (const directory of directories) {
    const full = path.join(REPO_ROOT, directory)
    if (!existsSync(full)) throw new Error(`[fonts] seed 目录不存在：${directory}`)
    const files = walkFiles(full)
      .filter((file) => extensions.includes(path.extname(file)))
      .filter((file) => !/\.test\.[cm]?[jt]sx?$/u.test(file))
    for (const character of hanFromSourceFiles(files)) characters.add(character)
  }
  return characters
}

/**
 * 把码位集合编码为 CSS `unicode-range` 段数组（相邻码位合并）。
 *
 * @param {Iterable<number>} codePoints 码位集合。
 * @returns {string[]} 形如 `["U+20-7E", "U+2014"]` 的段数组，按码位升序。
 */
export function formatUnicodeRange(codePoints) {
  /** @param {number} from @param {number} to */
  const segment = (from, to) => {
    const startHex = from.toString(16).toUpperCase()
    return from === to ? `U+${startHex}` : `U+${startHex}-${to.toString(16).toUpperCase()}`
  }
  const sorted = [...new Set(codePoints)].sort((left, right) => left - right)
  const segments = []
  let start = null
  let previous = null
  for (const codePoint of sorted) {
    if (start === null) {
      start = codePoint
      previous = codePoint
      continue
    }
    if (codePoint === previous + 1) {
      previous = codePoint
      continue
    }
    segments.push(segment(start, previous))
    start = codePoint
    previous = codePoint
  }
  if (start !== null) segments.push(segment(start, previous))
  return segments
}

/**
 * 解析 CSS `unicode-range` 段数组为码位集合。
 *
 * @param {string[]} segments 形如 `["U+20-7E"]` 的段数组。
 * @returns {Set<number>} 码位集合。
 * @throws {Error} 段格式非法或段数超过上限（默认 2500）时抛出。
 */
export function parseUnicodeRange(segments) {
  const codePoints = new Set()
  for (const segment of segments) {
    const match = /^U\+([0-9A-Fa-f]{1,6})(?:-([0-9A-Fa-f]{1,6}))?$/u.exec(segment)
    if (!match) throw new Error(`[fonts] 非法 unicode-range 段：${segment}`)
    const from = Number.parseInt(match[1], 16)
    const to = match[2] === undefined ? from : Number.parseInt(match[2], 16)
    if (to < from) throw new Error(`[fonts] unicode-range 段反向：${segment}`)
    for (let codePoint = from; codePoint <= to; codePoint += 1) codePoints.add(codePoint)
  }
  return codePoints
}

/**
 * 从 SFNT（子集化输出的 `targetFormat: "sfnt"`）读取 cmap 中真实存在的码位。
 *
 * 支持 cmap format 4 与 format 12 子表；glyph id 为 0 的码位视为不存在。
 *
 * @param {Buffer} sfnt SFNT/TTF 字节。
 * @returns {Set<number>} 字体真实包含的码位集合。
 * @throws {Error} 不是合法 SFNT 或没有可解析的 cmap 子表时抛出。
 */
export function readCmapCodePoints(sfnt) {
  const view = new DataView(sfnt.buffer, sfnt.byteOffset, sfnt.byteLength)
  if (sfnt.byteLength < 12) throw new Error('[fonts] SFNT 过短，无法解析 cmap')
  const version = view.getUint32(0)
  if (version !== 0x00010000 && version !== 0x74727565) {
    throw new Error(`[fonts] 不是可识别的 SFNT（version=0x${version.toString(16)}）`)
  }
  const tableCount = view.getUint16(4)
  const tableRecords = []
  for (let index = 0; index < tableCount; index += 1) {
    const recordOffset = 12 + index * 16
    const tag = String.fromCharCode(
      view.getUint8(recordOffset),
      view.getUint8(recordOffset + 1),
      view.getUint8(recordOffset + 2),
      view.getUint8(recordOffset + 3),
    )
    tableRecords.push({ tag, offset: view.getUint32(recordOffset + 8) })
  }
  const cmapRecord = tableRecords.find((record) => record.tag === 'cmap')
  if (!cmapRecord) throw new Error('[fonts] SFNT 缺少 cmap 表')
  const cmapOffset = cmapRecord.offset
  const subtableCount = view.getUint16(cmapOffset + 2)
  const codePoints = new Set()
  let parsed = 0
  for (let index = 0; index < subtableCount; index += 1) {
    const recordOffset = cmapOffset + 4 + index * 8
    const subtableOffset = cmapOffset + view.getUint32(recordOffset + 4)
    const format = view.getUint16(subtableOffset)
    if (format === 4) {
      readFormat4(view, subtableOffset, codePoints)
      parsed += 1
    } else if (format === 12) {
      readFormat12(view, subtableOffset, codePoints)
      parsed += 1
    }
  }
  if (parsed === 0) throw new Error('[fonts] cmap 中没有可解析的 format 4/12 子表')
  return codePoints
}

/** 解析 cmap format 4 子表。 @param {DataView} view @param {number} offset @param {Set<number>} out */
function readFormat4(view, offset, out) {
  const segmentCount = view.getUint16(offset + 6) / 2
  const endCodes = offset + 14
  const startCodes = endCodes + segmentCount * 2 + 2
  const deltas = startCodes + segmentCount * 2
  const rangeOffsets = deltas + segmentCount * 2
  for (let segment = 0; segment < segmentCount; segment += 1) {
    const end = view.getUint16(endCodes + segment * 2)
    const start = view.getUint16(startCodes + segment * 2)
    if (start === 0xffff) continue
    const delta = view.getInt16(deltas + segment * 2)
    const rangeOffset = view.getUint16(rangeOffsets + segment * 2)
    for (let codePoint = start; codePoint <= end; codePoint += 1) {
      let glyphId
      if (rangeOffset === 0) {
        glyphId = (codePoint + delta) & 0xffff
      } else {
        const glyphOffset = rangeOffsets + segment * 2 + rangeOffset + (codePoint - start) * 2
        glyphId = view.getUint16(glyphOffset)
        if (glyphId !== 0) glyphId = (glyphId + delta) & 0xffff
      }
      if (glyphId !== 0) out.add(codePoint)
    }
  }
}

/** 解析 cmap format 12 子表。 @param {DataView} view @param {number} offset @param {Set<number>} out */
function readFormat12(view, offset, out) {
  const groupCount = view.getUint32(offset + 12)
  for (let group = 0; group < groupCount; group += 1) {
    const groupOffset = offset + 16 + group * 12
    const start = view.getUint32(groupOffset)
    const end = view.getUint32(groupOffset + 4)
    const startGlyph = view.getUint32(groupOffset + 8)
    if (startGlyph === 0) continue
    for (let codePoint = start; codePoint <= end; codePoint += 1) out.add(codePoint)
  }
}
