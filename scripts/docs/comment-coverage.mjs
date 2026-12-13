#!/usr/bin/env node
/**
 * 公开导出注释覆盖率检查（代码文档门禁）。
 *
 * 职责：读取 `scripts/docs/generate.mjs` 产出的 TypeDoc JSON，统计每个代码文档目标的
 * 公开导出注释覆盖率与模块头注释，输出缺失清单；覆盖率不足 100% 时以非零码退出。
 *
 * 判定口径（与 `docs/architecture/implementation/code-documentation.md` 一致）：
 * - 分母：包入口的公开导出声明（函数、类、接口、类型别名、枚举、变量）；
 * - 分子：声明带非空摘要注释（`@remarks` 等标签不能替代「一句话职责」）；函数/方法的 TSDoc
 *   挂在 TypeDoc 的签名反射上，变量/类/接口/类型别名/枚举挂在声明反射上；
 * - 模块头：入口文件必须有 `@packageDocumentation` 注释且摘要非空；
 * - `@internal` 导出由 TypeDoc 的 excludeInternal 过滤，不进入分母；重新导出的别名不重复计数。
 *
 * 用法：
 *   node scripts/docs/comment-coverage.mjs             # 统计并门禁检查
 *   node scripts/docs/comment-coverage.mjs --self-test # 负向自测：夹具缺少注释时必须报错
 */
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { DOC_TARGETS } from './targets.mjs'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..')
const TOOL_DIR = join(ROOT, 'tools', 'docs')
const TYPEDOC_BIN = join(TOOL_DIR, 'node_modules', 'typedoc', 'bin', 'typedoc')
const CACHE_DIR = join(TOOL_DIR, '.cache', 'typedoc')
const FIXTURE_DIR = join(ROOT, 'scripts', 'docs', 'fixtures', 'coverage')

/**
 * TypeDoc 的 ReflectionKind 数值。tools/docs 固定 TypeDoc 0.28.20，升级 TypeDoc 时必须同步本表
 * 并运行 `--self-test`；数值来自 TypeDoc 公开的 ReflectionKind 枚举，不是文档格式的私有约定。
 */
const KIND = {
  Module: 2,
  Enum: 8,
  Variable: 32,
  Function: 64,
  Class: 128,
  Interface: 256,
  TypeAlias: 2097152,
  Signature: 4096,
}

/** 需要注释的公开导出种类；方法/属性等成员不在入口覆盖率分母内，列入注释质量审查清单。 */
const DOCUMENTABLE_KINDS = new Set([
  KIND.Enum,
  KIND.Variable,
  KIND.Function,
  KIND.Class,
  KIND.Interface,
  KIND.TypeAlias,
])

const KIND_LABELS = new Map([
  [KIND.Enum, '枚举'],
  [KIND.Variable, '变量'],
  [KIND.Function, '函数'],
  [KIND.Class, '类'],
  [KIND.Interface, '接口'],
  [KIND.TypeAlias, '类型别名'],
])

const PACKAGE_DOC_TAG = '@packageDocumentation'

function fail(message) {
  process.stderr.write(`${message}\n`)
  process.exit(2)
}

/** TypeDoc 的 entryPoints 不接受 Windows 反斜杠，统一转 POSIX。 */
function toPosix(filePath) {
  return filePath.replaceAll('\\', '/')
}

/** 取注释摘要（不含 @remarks 等块标签）的纯文本；空摘要视为未注释。 */
function summaryText(comment) {
  if (!comment || !Array.isArray(comment.summary)) {
    return ''
  }
  return comment.summary
    .map((part) => (typeof part.text === 'string' ? part.text : ''))
    .join('')
    .trim()
}

/**
 * 判断一个反射是否有注释。
 * 函数/方法/访问器的 TSDoc 由 TypeDoc 挂到签名反射上，声明反射本身通常没有 comment，
 * 因此必须检查签名；变量/类/接口/类型别名/枚举的注释挂在声明反射上。
 */
function isDocumented(reflection) {
  if (summaryText(reflection.comment) !== '') {
    return true
  }
  if (Array.isArray(reflection.signatures)) {
    return reflection.signatures.some((signature) => summaryText(signature.comment) !== '')
  }
  return false
}

/** 入口文件的模块头：TypeDoc 把 `@packageDocumentation` 注释提升为项目根注释。 */
function hasPackageDoc(project) {
  const comment = project.comment
  if (!comment) {
    return false
  }
  const hasTag = Array.isArray(comment.blockTags)
    ? comment.blockTags.some((tag) => tag.tag === PACKAGE_DOC_TAG)
    : false
  return (hasTag || summaryText(comment) !== '') && summaryText(comment) !== ''
}

/**
 * 应用/命令入口（如 CLI 的 `main.ts`）没有公开导出面，TypeDoc 不会为其生成项目根注释；
 * 这类目标按源码模块头检查：入口文件顶部 JSDoc 必须说明「职责」并给出「权威文档」。
 */
function hasSourceDocModuleHeader(target) {
  const filePath = join(ROOT, target.entry)
  if (!existsSync(filePath)) {
    return false
  }
  const text = readFileSync(filePath, 'utf8')
  const match = /\/\*\*([\s\S]*?)\*\//.exec(text)
  if (!match) {
    return false
  }
  const body = match[1]
  return body.includes('职责') && body.includes('权威文档')
}

/** 收集公开导出：单入口转换时项目子节点即入口导出；多入口/模块结构时下钻一层模块。 */
function collectExports(project) {
  const exports = []
  const visit = (children) => {
    for (const child of children ?? []) {
      if (child.kind === KIND.Module) {
        visit(child.children)
      } else {
        exports.push(child)
      }
    }
  }
  visit(project.children)
  return exports.filter(
    (reflection) => DOCUMENTABLE_KINDS.has(reflection.kind) && reflection.flags?.isExternal !== true,
  )
}

/** 评估一个 TypeDoc 项目 JSON，返回覆盖率与缺失清单（不打印、不退出，供自测复用）。 */
function evaluateProject(project) {
  const exports = collectExports(project)
  const missing = exports.filter((reflection) => !isDocumented(reflection))
  return {
    name: project.name,
    packageName: project.packageName,
    total: exports.length,
    documented: exports.length - missing.length,
    missing,
    hasPackageDoc: hasPackageDoc(project),
  }
}

function formatPercent(documented, total) {
  if (total === 0) {
    return '100.0%'
  }
  return `${((documented / total) * 100).toFixed(1)}%`
}

function formatMissing(reflection) {
  const kind = KIND_LABELS.get(reflection.kind) ?? `未知种类(${reflection.kind})`
  const source = Array.isArray(reflection.sources) ? reflection.sources[0] : undefined
  const location = source ? `（${source.fileName}:${source.line}）` : ''
  return `  - ${reflection.name}（${kind}）${location}`
}

function printReport(reports) {
  process.stdout.write('公开导出注释覆盖率：\n')
  let total = 0
  let documented = 0
  let packageDocPassed = 0
  const missing = []
  for (const report of reports) {
    total += report.total
    documented += report.documented
    if (report.hasPackageDoc) {
      packageDocPassed += 1
    }
    const packageLabel = report.packageName ? `（${report.packageName}）` : ''
    const headerLabel = report.headerRule === 'sourceDoc' ? '源码模块头' : '模块头注释'
    process.stdout.write(
      `  ${report.name}${packageLabel}：公开导出 ${report.total} 个，` +
        `已注释 ${report.documented} 个，覆盖率 ${formatPercent(report.documented, report.total)}` +
        `；${headerLabel}${report.hasPackageDoc ? '通过' : '缺失'}\n`,
    )
    for (const reflection of report.missing) {
      missing.push(`${report.name}：${reflection.name}`)
    }
  }
  process.stdout.write(
    `合计：公开导出 ${total} 个，已注释 ${documented} 个，` +
      `覆盖率 ${formatPercent(documented, total)}；模块头注释 ${packageDocPassed}/${reports.length} 通过\n`,
  )

  if (missing.length > 0) {
    process.stdout.write('\n缺失注释的公开导出：\n')
    for (const report of reports) {
      for (const reflection of report.missing) {
        process.stdout.write(`${report.name}：\n${formatMissing(reflection)}\n`)
      }
    }
  }

  return { total, documented, missing, packageDocPassed, projectCount: reports.length }
}

function loadReports() {
  if (!existsSync(CACHE_DIR)) {
    fail(
      '未找到 TypeDoc JSON 报告：请先运行 pnpm -w docs:code 生成代码文档与覆盖率数据。\n' +
        '覆盖率门禁读取 tools/docs/.cache/typedoc/*.json，该缓存不进入版本库。',
    )
  }
  const files = readdirSync(CACHE_DIR)
    .filter((file) => file.endsWith('.json'))
    .sort()
  const expectedFiles = DOC_TARGETS.map((target) => `${target.key}.json`)
  const missingFiles = expectedFiles.filter((file) => !files.includes(file))
  if (missingFiles.length > 0) {
    fail(
      `缺少 TypeDoc JSON 报告（${missingFiles.join('、')}）：请重新运行 pnpm -w docs:code。\n` +
        '覆盖率门禁要求目标清单中的每个包都有对应报告，避免只统计到部分包。',
    )
  }
  const unexpectedFiles = files.filter((file) => !expectedFiles.includes(file))
  if (unexpectedFiles.length > 0) {
    fail(
      `发现未登记的 TypeDoc JSON 报告（${unexpectedFiles.join('、')}）：目标清单变更后请重新运行 pnpm -w docs:code。`,
    )
  }
  return DOC_TARGETS.map((target) => {
    const file = join(CACHE_DIR, `${target.key}.json`)
    try {
      return { target, project: JSON.parse(readFileSync(file, 'utf8')) }
    } catch (error) {
      return fail(`无法解析 TypeDoc JSON（${target.key}.json）：${error.message}`)
    }
  })
}

function main() {
  const reports = loadReports().map(({ target, project }) => {
    const report = evaluateProject(project)
    if (target.headerCheck === 'sourceDoc') {
      report.hasPackageDoc = hasSourceDocModuleHeader(target)
      report.headerRule = 'sourceDoc'
    } else {
      report.headerRule = 'packageDocumentation'
    }
    return report
  })
  const result = printReport(reports)

  const coverageIncomplete = result.documented !== result.total
  const packageDocIncomplete = result.packageDocPassed !== result.projectCount
  if (coverageIncomplete || packageDocIncomplete) {
    process.stderr.write(
      '\n文档门禁失败：公开导出注释覆盖率必须为 100%；库包入口必须有 @packageDocumentation 模块头注释，' +
        '应用/命令入口的源码模块头必须含「职责」与「权威文档」。' +
        '注解规范见 docs/architecture/implementation/code-documentation.md。\n',
    )
    process.exit(1)
  }
  process.stdout.write('\n门禁通过：全部公开导出均有中文 TSDoc，模块头注释齐全。\n')
}

/** 用 TypeDoc 解析夹具入口，返回项目 JSON；fixtures 不参与应用构建，仅用于覆盖率负向自测。 */
function convertFixture(entryPath, jsonPath) {
  if (!existsSync(TYPEDOC_BIN)) {
    fail('未找到 tools/docs 的 TypeDoc：请先在仓库根目录运行 pnpm install。')
  }
  const result = spawnSync(
    process.execPath,
    [
      TYPEDOC_BIN,
      '--entryPoints',
      toPosix(entryPath),
      '--json',
      toPosix(jsonPath),
      '--tsconfig',
      toPosix(join(FIXTURE_DIR, 'tsconfig.json')),
      // 夹具自测与仓库 README 解耦：否则 TypeDoc 会向上找到仓库 README 并校验其相对链接，
      // 让自测结果依赖文档链接状态，失去「只测覆盖率判定」的隔离性。
      '--readme',
      'none',
      '--disableGit',
      '--sourceLinkTemplate',
      '{path}#L{line}',
      '--treatWarningsAsErrors',
    ],
    { cwd: TOOL_DIR, encoding: 'utf8' },
  )
  if (result.error) {
    fail(`无法启动 TypeDoc：${result.error.message}`)
  }
  if (result.status !== 0) {
    fail(`夹具 TypeDoc 执行失败：\n${`${result.stdout ?? ''}${result.stderr ?? ''}`.trim()}`)
  }
  return JSON.parse(readFileSync(jsonPath, 'utf8'))
}

/**
 * 负向自测：三组夹具分别覆盖「全部合格」「缺少导出注释」「缺少模块头注释」，
 * 断言脚本能通过合格夹具并准确报出不合格夹具的问题。自测证明覆盖率门禁不是恒真。
 */
function selfTest() {
  const fixtureRoot = FIXTURE_DIR
  const tempDir = mkdtempSync(join(tmpdir(), 'guiwei-comment-coverage-'))
  const failures = []
  try {
    const documented = evaluateProject(
      convertFixture(join(fixtureRoot, 'documented', 'index.ts'), join(tempDir, 'documented.json')),
    )
    const undocumented = evaluateProject(
      convertFixture(join(fixtureRoot, 'undocumented', 'index.ts'), join(tempDir, 'undocumented.json')),
    )
    const noPackageDoc = evaluateProject(
      convertFixture(join(fixtureRoot, 'no-package-doc', 'index.ts'), join(tempDir, 'no-package-doc.json')),
    )

    process.stdout.write('覆盖率脚本负向自测：\n')
    if (documented.missing.length === 0 && documented.hasPackageDoc) {
      process.stdout.write(
        `  合格夹具：通过（公开导出 ${documented.total} 个，覆盖率 ${formatPercent(
          documented.documented,
          documented.total,
        )}）\n`,
      )
    } else {
      failures.push('合格夹具被误判为不合格')
    }

    const missingNames = undocumented.missing.map((reflection) => reflection.name)
    if (missingNames.length === 1 && missingNames[0] === 'missingCommentFunction' && undocumented.hasPackageDoc) {
      process.stdout.write(
        `  缺失导出夹具：按预期报错（${formatMissing(undocumented.missing[0]).trim()}）\n`,
      )
    } else {
      failures.push(`缺失导出夹具未按预期报错，实际缺失：${missingNames.join('、') || '无'}`)
    }

    if (!noPackageDoc.hasPackageDoc && noPackageDoc.missing.length === 0) {
      process.stdout.write('  缺失模块头夹具：按预期报错（入口文件没有 @packageDocumentation）\n')
    } else {
      failures.push('缺失模块头夹具未按预期报错')
    }
  } finally {
    rmSync(tempDir, { recursive: true, force: true })
  }

  if (failures.length > 0) {
    process.stderr.write(`\n负向自测失败：\n${failures.map((item) => `  - ${item}`).join('\n')}\n`)
    process.exit(1)
  }
  process.stdout.write('\n负向自测通过：覆盖率脚本能发现缺少注释的公开导出与缺失的模块头注释。\n')
}

if (process.argv.includes('--self-test')) {
  selfTest()
} else {
  main()
}
