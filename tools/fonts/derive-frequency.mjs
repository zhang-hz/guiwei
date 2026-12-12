/**
 * 常用汉字频率表生成器：从许可明确的外部词表推导 `frequency.txt`。
 *
 * 职责：
 * - 读取/下载 `source-frequency.json` 固定的词表（pinned URL + SHA-256，缓存于 `tools/fonts/.cache/`）；
 * - 按词频累加词内每个汉字的出现次数得到汉字频率排序，取前 N 个汉字写入 `tools/fonts/frequency.txt`；
 * - 输出确定性文本（按频率降序、每行一个汉字），供 `build-fonts.mjs` 划分 core/ext 层。
 *
 * 边界：不作为构建步骤运行；只在更换词表或调整常用字规模时手工运行。只处理汉字，
 * 不处理拉丁/标点/emoji；不修改 `latin.txt` 或其它生成物。
 *
 * 依赖方向：Node 内置模块 + `./fonts-lib.mjs`；不引入第三方依赖。
 *
 * 关键不变量：
 * - 输入词表按 SHA-256 固定，内容变化必须 fail-loud 而不是静默换数据；
 * - 排序稳定（累计频次降序，同频按首次出现顺序），同样输入必然产出同样文件。
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import {
  CACHE_DIR,
  FONTS_TOOL_DIR,
  REPO_ROOT,
  isHan,
  readJson,
  sha256,
} from './fonts-lib.mjs'

/**
 * 读取或下载固定的词表文件。
 *
 * @param {Record<string, any>} source `source-frequency.json` 内容。
 * @returns {Promise<Buffer>} 校验通过的词表字节。
 */
async function resolveDict(source) {
  const cachePath = path.join(CACHE_DIR, 'jieba-dict.txt')
  const expectedSha256 = String(source.sha256)
  const expectedBytes = Number(source.bytes)
  const verify = (buffer) => {
    if (buffer.byteLength !== expectedBytes) return false
    return sha256(buffer) === expectedSha256
  }

  if (existsSync(cachePath)) {
    const buffer = readFileSync(cachePath)
    if (verify(buffer)) {
      console.log(`[fonts] 词表：命中缓存 ${path.relative(REPO_ROOT, cachePath)}`)
      return buffer
    }
    console.warn('[fonts] 词表缓存校验失败，重新下载')
  }

  console.log(`[fonts] 词表：下载 ${source.url}`)
  const response = await fetch(String(source.url), { signal: AbortSignal.timeout(120_000) })
  if (!response.ok) throw new Error(`[fonts] 词表下载失败：HTTP ${response.status}`)
  const buffer = Buffer.from(await response.arrayBuffer())
  if (!verify(buffer)) {
    throw new Error(
      `[fonts] 词表内容与 source-frequency.json 不一致（实际 ${buffer.byteLength} B / ${sha256(buffer)}）`,
    )
  }
  mkdirSync(CACHE_DIR, { recursive: true })
  const temporaryPath = `${cachePath}.tmp`
  writeFileSync(temporaryPath, buffer)
  renameSync(temporaryPath, cachePath)
  return buffer
}

/**
 * 从词表推导汉字频率排序。
 *
 * @param {Buffer} dictBytes 词表字节（每行 `词 频次 [词性]`）。
 * @returns {string[]} 汉字数组，按累计词频降序。
 */
function deriveFrequencyOrder(dictBytes) {
  const cumulative = new Map()
  for (const line of dictBytes.toString('utf8').split(/\r?\n/u)) {
    const match = /^(\S+)\s+(\d+)/u.exec(line)
    if (!match) continue
    const word = match[1]
    const frequency = Number(match[2])
    if (!Number.isFinite(frequency) || frequency <= 0) continue
    for (const character of word) {
      if (!isHan(character)) continue
      cumulative.set(character, (cumulative.get(character) ?? 0) + frequency)
    }
  }
  const firstSeen = new Map()
  for (const line of dictBytes.toString('utf8').split(/\r?\n/u)) {
    const match = /^(\S+)\s+(\d+)/u.exec(line)
    if (!match) continue
    for (const character of match[1]) {
      if (isHan(character) && !firstSeen.has(character)) firstSeen.set(character, firstSeen.size)
    }
  }
  return [...cumulative.entries()]
    .sort((left, right) => {
      if (right[1] !== left[1]) return right[1] - left[1]
      return (firstSeen.get(left[0]) ?? 0) - (firstSeen.get(right[0]) ?? 0)
    })
    .map(([character]) => character)
}

/**
 * 入口：生成 `tools/fonts/frequency.txt`。
 *
 * 失败方式：词表缺失/校验失败、可用汉字不足 topN 时抛出异常并以非 0 退出。
 */
async function main() {
  const source = readJson(path.join(FONTS_TOOL_DIR, 'source-frequency.json'))
  if (typeof source !== 'object' || source === null || Array.isArray(source)) {
    throw new Error('[fonts] source-frequency.json 必须是对象')
  }
  const topN = Number(source.topN)
  if (!Number.isInteger(topN) || topN <= 0) throw new Error('[fonts] source-frequency.json 缺少合法 topN')
  const dict = await resolveDict(source)
  const order = deriveFrequencyOrder(dict)
  if (order.length < topN) {
    throw new Error(`[fonts] 词表只推导出 ${order.length} 个汉字，少于 topN=${topN}`)
  }
  const selected = order.slice(0, topN)
  const outputPath = path.join(FONTS_TOOL_DIR, 'frequency.txt')
  writeFileSync(outputPath, `${selected.join('\n')}\n`)
  console.log(
    `[fonts] frequency.txt：${selected.length} 个汉字（TOP ${topN}），` +
      `前 20：${selected.slice(0, 20).join('')}；词表 ${source.name}（${source.license}）`,
  )
}

main().catch((error) => {
  console.error(String(error instanceof Error ? error.message : error))
  process.exitCode = 1
})
