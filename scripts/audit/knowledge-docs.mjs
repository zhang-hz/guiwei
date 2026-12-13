#!/usr/bin/env node
/**
 * 知识文档审计：相对链接与时效/进度措辞。
 *
 * 职责：扫描 `docs/architecture`、`docs/design`、`docs/research` 下的 Markdown 文件，
 * 报告两类问题：
 * 1. 相对链接断链：解析 `[text](target)`（含图片链接），跳过 http(s)、mailto 与纯锚点；
 *    去掉 `#anchor` 后按文件所在目录解析，根路径（以 `/` 开头）按 VitePress 站点根（`docs/`）解析。
 * 2. 禁用词：轮次、进度状态、日期与版本代号等时效内容（清单见 `BANNED_TERMS`）；
 *    覆盖 AGENTS §9 列举的状态词（含待办、改进后）、轮次（大小写）与日期版本代号。
 *
 * 边界：不检查外部 URL 可达性、锚点是否存在、`docs/reference` 生成物、
 * `docs/progress` 进度记录与 `docs/.vitepress` 站点配置；不自动修复文件。
 *
 * 依赖方向：只使用 Node 内置模块 `node:fs`、`node:path`、`node:url`；
 * 禁止引入第三方依赖，禁止读取网络、环境变量或仓库外路径。
 *
 * 关键不变量：
 * - 断链定位到 `file:line`，同一目标多次出现逐条报告；
 * - 围栏代码块与行内代码中的示例链接不参与断链检查，避免把文档示例误报为真实链接；
 * - 有任一问题 exit 1，全部通过 exit 0；参数非法 exit 2；
 * - `--json` 与人类可读输出取自同一份结果，不维护两套判断；
 * - 禁用词按原始行匹配（含行内代码），知识文档不保留这类措辞的举例。
 *
 * 用法：
 *   node scripts/audit/knowledge-docs.mjs
 *   node scripts/audit/knowledge-docs.mjs --json
 */
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, extname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..')
const DOCS_ROOT = join(ROOT, 'docs')
const SCAN_ROOTS = ['docs/architecture', 'docs/design', 'docs/research']
const EXCLUDED_DIRS = new Set(
  ['docs/reference', 'docs/progress', 'docs/.vitepress'].map((item) => join(ROOT, item)),
)

/** 知识型文档禁止出现时效内容：轮次、进度状态、日期与版本代号。 */
const BANNED_TERMS = [
  { label: 'Round N', pattern: /\bround\s*\d+/gi },
  { label: '本次', pattern: /本次/g },
  { label: '改前', pattern: /(?<!修)改前/g },
  { label: '改后', pattern: /(?<!修)改后/g },
  { label: '改进后', pattern: /改进后/g },
  { label: '已完成', pattern: /已完成/g },
  { label: '待完成', pattern: /待完成/g },
  { label: '待办', pattern: /待办/g },
  { label: '最新', pattern: /最新/g },
  { label: '临时', pattern: /临时/g },
  { label: 'v2-final', pattern: /v2-final/g },
  { label: '第 N 轮', pattern: /第\s*\d+\s*轮/g },
  { label: '日期版本代号', pattern: /20\d\d-\d\d-fix/g },
  { label: 'ISO 日期', pattern: /20\d\d-\d\d-\d\d/g },
]

const LINK_PATTERN = /!?\[[^\]\n]*\]\(\s*(<[^>\n]+>|[^)\s]+)(?:\s+["'][^"'\n]*["'])?\s*\)/g
const FENCE_PATTERN = /^\s*(```|~~~)/

/** 递归收集扫描根下的 Markdown 文件，跳过生成物与进度目录。 */
function collectMarkdownFiles(directory) {
  const files = []
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const fullPath = join(directory, entry.name)
    if (entry.isDirectory()) {
      if (entry.name === 'node_modules' || entry.name === '.git') continue
      if (EXCLUDED_DIRS.has(fullPath)) continue
      files.push(...collectMarkdownFiles(fullPath))
    } else if (entry.isFile() && entry.name.endsWith('.md')) {
      files.push(fullPath)
    }
  }
  return files
}

/** 把围栏代码块与行内代码替换为等长空白（保留换行与行号），只对链接检查生效。 */
function maskCode(markdown) {
  const lines = markdown.split('\n')
  let inFence = false
  const masked = lines.map((line) => {
    if (FENCE_PATTERN.test(line)) {
      inFence = !inFence
      return ''
    }
    if (inFence) return ''
    return line.replace(/`[^`\n]*`/g, (segment) => ' '.repeat(segment.length))
  })
  return masked
}

/** 判断链接目标是否存在；无扩展名时兼容 VitePress 的 `.md` 与目录着陆页。 */
function targetExists(targetPath) {
  try {
    if (statSync(targetPath).isFile()) return true
    if (statSync(join(targetPath, 'index.md')).isFile()) return true
  } catch {
    // 继续尝试补全扩展名。
  }
  if (extname(targetPath) !== '') return false
  try {
    if (statSync(`${targetPath}.md`).isFile()) return true
    if (statSync(join(targetPath, 'index.md')).isFile()) return true
  } catch {
    return false
  }
  return false
}

/** 解析单个链接目标；返回 null 表示按规则跳过（外部链接、锚点、空目标）。 */
function resolveLinkTarget(rawTarget, sourceFile) {
  const withoutAngles = rawTarget.replace(/^<|>$/g, '').trim()
  if (withoutAngles === '' || withoutAngles.startsWith('#')) return null
  if (/^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(withoutAngles)) return null

  const hashIndex = withoutAngles.indexOf('#')
  const queryIndex = withoutAngles.indexOf('?')
  let cut = withoutAngles.length
  if (hashIndex >= 0) cut = Math.min(cut, hashIndex)
  if (queryIndex >= 0) cut = Math.min(cut, queryIndex)
  let target = withoutAngles.slice(0, cut)
  if (target === '') return null
  try {
    target = decodeURIComponent(target)
  } catch {
    // 非法百分号编码按原样解析，交由存在性检查报告。
  }

  if (isAbsolute(target)) {
    return { display: withoutAngles, path: join(DOCS_ROOT, target) }
  }
  return { display: withoutAngles, path: resolve(dirname(sourceFile), target) }
}

/** 扫描单个文件，返回断链与禁用词问题。 */
function auditFile(filePath) {
  const markdown = readFileSync(filePath, 'utf8')
  const rawLines = markdown.split('\n')
  const maskedLines = maskCode(markdown)
  const relativePath = relative(ROOT, filePath).split(sep).join('/')
  const brokenLinks = []
  const bannedTerms = []

  for (const [index, rawLine] of rawLines.entries()) {
    const lineNumber = index + 1
    for (const term of BANNED_TERMS) {
      term.pattern.lastIndex = 0
      for (const match of rawLine.matchAll(term.pattern)) {
        bannedTerms.push({
          file: relativePath,
          line: lineNumber,
          term: term.label,
          match: match[0],
        })
      }
    }

    const maskedLine = maskedLines[index] ?? ''
    for (const match of maskedLine.matchAll(LINK_PATTERN)) {
      const resolved = resolveLinkTarget(match[1], filePath)
      if (resolved === null) continue
      if (!targetExists(resolved.path)) {
        brokenLinks.push({
          file: relativePath,
          line: lineNumber,
          target: resolved.display,
        })
      }
    }
  }

  return { brokenLinks, bannedTerms }
}

function printHuman(result) {
  const { brokenLinks, bannedTerms, scannedFiles } = result
  process.stdout.write(`知识文档审计：扫描 ${scannedFiles} 个 Markdown 文件\n`)
  if (brokenLinks.length === 0) {
    process.stdout.write('断链：0\n')
  } else {
    process.stdout.write(`断链：${brokenLinks.length}\n`)
    for (const item of brokenLinks) {
      process.stdout.write(`  ${item.file}:${item.line} → ${item.target}\n`)
    }
  }
  if (bannedTerms.length === 0) {
    process.stdout.write('禁用词：0\n')
  } else {
    process.stdout.write(`禁用词：${bannedTerms.length}\n`)
    for (const item of bannedTerms) {
      process.stdout.write(`  ${item.file}:${item.line} 「${item.match}」(${item.term})\n`)
    }
  }
  process.stdout.write(
    brokenLinks.length === 0 && bannedTerms.length === 0
      ? '结论：通过\n'
      : '结论：未通过（修复断链与时效/进度措辞后重跑）\n',
  )
}

function main() {
  const args = process.argv.slice(2)
  const unknown = args.filter((arg) => arg !== '--json' && arg !== '--help')
  if (unknown.length > 0) {
    process.stderr.write(`未知参数：${unknown.join(' ')}\n用法：node scripts/audit/knowledge-docs.mjs [--json]\n`)
    process.exit(2)
  }
  if (args.includes('--help')) {
    process.stdout.write('用法：node scripts/audit/knowledge-docs.mjs [--json]\n')
    process.exit(0)
  }

  const files = SCAN_ROOTS.flatMap((root) => collectMarkdownFiles(join(ROOT, root))).sort()
  const brokenLinks = []
  const bannedTerms = []
  for (const file of files) {
    const result = auditFile(file)
    brokenLinks.push(...result.brokenLinks)
    bannedTerms.push(...result.bannedTerms)
  }

  const result = {
    ok: brokenLinks.length === 0 && bannedTerms.length === 0,
    scannedFiles: files.length,
    brokenLinks,
    bannedTerms,
  }

  if (args.includes('--json')) {
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`)
  } else {
    printHuman(result)
  }
  process.exit(result.ok ? 0 : 1)
}

main()
