#!/usr/bin/env node
/**
 * 代码文档生成编排。
 *
 * 职责：按代码文档目标（packages/*、apps/api 与 apps/cli）逐个调用 `tools/docs` 包内的 TypeDoc，
 * 把中文 TSDoc 生成为 Markdown（`docs/reference/<目标>/`）与供覆盖率检查使用的 TypeDoc JSON
 * （`tools/docs/.cache/typedoc/`，不提交）。
 *
 * 设计约束：
 * - 工具链隔离：TypeDoc 与 TypeScript 6 只安装在 `tools/docs` 包内，本脚本以该包为工作目录调用
 *   TypeDoc，既解析仓库源码，又不改变应用构建使用的 TypeScript 7。
 * - 入口集合一次转换：库包以入口文件（`index.ts`）为唯一入口；应用与命令入口可用多个入口文件
 *   （如 CLI 的命令模块），项目仍输出到 `docs/reference/<目标>/index.md` 作为 VitePress 侧栏着陆页，
 *   成员页由 TypeDoc 按类型/模块分目录生成。
 * - 生成自 openapi-typescript 的内部契约类型（`paths`/`components`）在目标元数据中登记为「有意不导出」，
 *   避免 TypeDoc 的「被引用但未收录」校验告警；它们不属于代码参考的公开导出面。
 * - Markdown 关闭源码链接：仓库未配置可解析的公开 Git 远端，源码链接会指向不存在的地址；
 *   JSON 保留源码位置，供覆盖率报告给出缺失注释的文件与行号。
 * - 生成物不手改。`--check` 在重新生成后要求 `docs/reference` 在 Git 中无差异，用于文档漂移门禁。
 *
 * 用法：
 *   node scripts/docs/generate.mjs           # 生成代码文档
 *   node scripts/docs/generate.mjs --check   # 生成后校验生成物与已提交内容一致
 */
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, rmSync, statSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { DOC_TARGETS } from './targets.mjs'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..')
const TOOL_DIR = join(ROOT, 'tools', 'docs')
const TYPEDOC_BIN = join(TOOL_DIR, 'node_modules', 'typedoc', 'bin', 'typedoc')
const TSCONFIG = join(TOOL_DIR, 'tsconfig.docs.json')
const MARKDOWN_OPTIONS = join(TOOL_DIR, 'typedoc.markdown.json')
const REFERENCE_DIR = join(ROOT, 'docs', 'reference')
const CACHE_DIR = join(TOOL_DIR, '.cache', 'typedoc')

/**
 * TypeDoc 的 `intentionallyNotExported` 为数组选项，CLI 需逐项传参。
 * 只把目标自己声明的登记项传给该目标：TypeDoc 会校验「登记但未引用」并告警，
 * 因此不能在所有目标间共享同一份清单（例如只有 shared 的 `ApiPaths` 引用生成契约类型）。
 *
 * 登记项格式为 `包内相对路径:符号名`；若对应文件在当前源码中不存在（例如按 HEAD 已提交内容生成、
 * 而该文件仍是其他成员的未提交工作），则跳过该登记，避免产生「登记但未引用」告警。
 */
function intentionallyNotExportedArgs(target) {
  const packageRoot = target.entry.split('/src/')[0]
  return (target.intentionallyNotExported ?? [])
    .filter((entry) => {
      const [filePath] = entry.split(':')
      return existsSync(join(ROOT, packageRoot, filePath))
    })
    .flatMap((entry) => ['--intentionallyNotExported', entry])
}

/**
 * 目标级校验开关：个别目标的注释大量引用 TypeScript 内建或 `import()` 表达式链接，
 * TypeDoc 0.28 无法解析；按 targets.mjs 的 `disableLinkValidation` 暂停该目标的链接校验。
 */
function targetValidationArgs(target) {
  return target.disableLinkValidation ? ['--validation.invalidLink', 'false'] : []
}

/** TypeDoc 的 entryPoints 与 out/json 参数不接受 Windows 反斜杠（会被当作 glob 转义），统一转 POSIX。 */
function toPosix(filePath) {
  return filePath.replaceAll('\\', '/')
}

function fail(message) {
  process.stderr.write(`${message}\n`)
  process.exit(1)
}

function ensureToolchain() {
  if (!existsSync(TYPEDOC_BIN)) {
    fail(
      '未找到 tools/docs 的 TypeDoc：请先在仓库根目录运行 pnpm install，' +
        '文档工具链的依赖只安装在 tools/docs 包内，缺失时本脚本无法生成文档。',
    )
  }
}

/** 调用 TypeDoc 二进制；失败时把 stdout/stderr 原样抛出，便于定位注释或配置问题。 */
function runTypedoc(args) {
  const result = spawnSync(process.execPath, [TYPEDOC_BIN, ...args], {
    cwd: TOOL_DIR,
    encoding: 'utf8',
  })
  if (result.error) {
    fail(`无法启动 TypeDoc：${result.error.message}`)
  }
  if (result.status !== 0) {
    const output = `${result.stdout ?? ''}${result.stderr ?? ''}`.trim()
    fail(`TypeDoc 执行失败（退出码 ${result.status}）：\n${output}`)
  }
  return result.stdout + result.stderr
}

function countMarkdownFiles(directory) {
  let count = 0
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const fullPath = join(directory, entry.name)
    if (entry.isDirectory()) {
      count += countMarkdownFiles(fullPath)
    } else if (entry.name.endsWith('.md')) {
      count += 1
    }
  }
  return count
}

/**
 * 生成单个目标的文档：先 Markdown 后 JSON。
 * 两次转换共享同一 tsconfig 与入口集合，保证「生成的文档」与「覆盖率统计的导出集合」来自同一份解析结果。
 */
function generateTarget(target) {
  const entries = target.entries ?? [target.entry]
  const entryPaths = entries.map((entry) => join(ROOT, entry))
  for (const [index, entryPath] of entryPaths.entries()) {
    if (!existsSync(entryPath)) {
      fail(`代码文档入口不存在：${entries[index]}（目标：${target.key}）`)
    }
  }
  const entryArgs = entryPaths.flatMap((entryPath) => ['--entryPoints', toPosix(entryPath)])

  const outDir = join(REFERENCE_DIR, target.key)
  const jsonPath = join(CACHE_DIR, `${target.key}.json`)
  rmSync(outDir, { recursive: true, force: true })
  mkdirSync(outDir, { recursive: true })
  mkdirSync(CACHE_DIR, { recursive: true })

  runTypedoc([
    '--options',
    MARKDOWN_OPTIONS,
    ...entryArgs,
    '--out',
    toPosix(outDir),
    '--name',
    target.title,
    '--tsconfig',
    toPosix(TSCONFIG),
    '--treatWarningsAsErrors',
    '--excludeInternal',
    ...targetValidationArgs(target),
    ...intentionallyNotExportedArgs(target),
  ])

  const indexPage = join(outDir, 'index.md')
  if (!existsSync(indexPage) || statSync(indexPage).size === 0) {
    fail(`TypeDoc 未生成 ${target.key} 的着陆页（index.md），请检查入口注释与 typedoc.markdown.json`)
  }

  // JSON 输出保留源码位置；disableGit 与占位 sourceLinkTemplate 让 TypeDoc 跳过 Git 远端解析，
  // 否则仓库无 origin 时会产生「Source links will be broken」警告并触发 0 警告门禁。
  // excludeExternals：node_modules 中的外部符号（如 pg 的 Pool）只作为类型名出现，不在本仓文档内展开，
  // 避免外部声明的注释链接被校验后产生无关警告；skipErrorChecking：文档生成不做类型检查
  //（类型正确性由 `pnpm -w typecheck` 的 TS7 门禁负责），避免文档门禁被并行未完成代码的 TS6 诊断阻塞。
  runTypedoc([
    ...entryArgs,
    '--json',
    toPosix(jsonPath),
    '--name',
    target.title,
    '--tsconfig',
    toPosix(TSCONFIG),
    '--excludeExternals',
    '--skipErrorChecking',
    '--disableGit',
    '--sourceLinkTemplate',
    '{path}#L{line}',
    '--treatWarningsAsErrors',
    '--excludeInternal',
    ...targetValidationArgs(target),
    ...intentionallyNotExportedArgs(target),
  ])

  return { pages: countMarkdownFiles(outDir), outDir }
}

/** `--check`：生成后要求 docs/reference 在 Git 中无差异（含新增文件），否则视为生成物与源码不同步。 */
function checkGeneratedIsCommitted() {
  const result = spawnSync('git', ['status', '--porcelain', '--', 'docs/reference'], {
    cwd: ROOT,
    encoding: 'utf8',
  })
  if (result.error) {
    fail(`无法运行 git status 校验生成物：${result.error.message}`)
  }
  if (result.status !== 0) {
    fail(`git status 执行失败：${(result.stderr ?? '').trim()}`)
  }
  if ((result.stdout ?? '').trim() !== '') {
    process.stderr.write(
      '生成物与已提交内容不一致（docs/reference 存在 Git 变更）：\n' +
        `${result.stdout.trimEnd()}\n` +
        '请运行 pnpm -w docs:code 生成并提交 docs/reference，禁止手改生成物。\n',
    )
    process.exit(1)
  }
}

function main() {
  const checkMode = process.argv.includes('--check')
  ensureToolchain()

  // 清空旧缓存：目标集合变化时避免覆盖率统计到已移除目标的历史 JSON。
  rmSync(CACHE_DIR, { recursive: true, force: true })

  const summaries = []
  for (const target of DOC_TARGETS) {
    const result = generateTarget(target)
    summaries.push({ target, ...result })
  }

  const totalPages = summaries.reduce((sum, item) => sum + item.pages, 0)
  process.stdout.write('代码文档生成完成：\n')
  for (const { target, pages } of summaries) {
    process.stdout.write(`  ${target.title}（${target.key}）：${pages} 页 → docs/reference/${target.key}/\n`)
  }
  process.stdout.write(`  合计：${totalPages} 页\n`)

  if (checkMode) {
    checkGeneratedIsCommitted()
    process.stdout.write('生成物与 Git 记录一致（docs/reference 无变更）。\n')
  }
}

main()
