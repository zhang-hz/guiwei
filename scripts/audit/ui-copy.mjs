#!/usr/bin/env node
/**
 * UI 文案术语静态扫描（只读）。
 *
 * 职责：按 `apps/web/src/copy/lexicon.ts` 的唯二词表（普通页面禁止词 + 平台专名），
 * 扫描客户端与管理台普通页面渲染到界面的文案，找出开发术语与 HTTP 状态码直出，
 * 与棘轮基线比较后决定退出码；同时输出可归档的 JSON 报告。
 *
 * 边界：
 * - 只读 `apps/web/src` 源码，不启动浏览器/dev server、不执行测试、不修改业务代码；
 * - 只扫描“会显示给用户”的文本：JSX 文本节点 + 含中文的字符串/模板字面量；
 * - 专业面板（`lexicon.PROFESSIONAL_PATH_PREFIXES`，含运维面板白名单）与内部实现
 *   路径不参与禁止词拦截，只在报告中计数，供对应专业面板做“术语需解释”检查；
 * - 不检查英文代码标识符、注释、错误码常量本身，避免把实现细节误报成文案。
 *
 * 依赖方向：Node 内置模块 + `./ui-inventory-source.mjs`（文件发现与 TS Compiler
 * 加载）+ `apps/web/src/copy/lexicon.ts`（Node 24 原生类型剥离直接导入，单一词表）。
 *
 * 关键不变量：
 * - 词表与扫描规则只在 lexicon.ts 维护，脚本不复制词表；
 * - 基线只降不升：文件命中数或总数超过基线即失败，新增页面不得再写入禁止词；
 * - 公开入口只允许 `ops test --profile docs`（本脚本经 docs 适配器接入），
 *   手动运行只用于生成证据，不作为通过凭证。
 *
 * 用法：
 *   node scripts/audit/ui-copy.mjs                        # 与基线比较，超基线失败
 *   node scripts/audit/ui-copy.mjs --report <file.json>   # 同时写 JSON 报告
 *   node scripts/audit/ui-copy.mjs --strict               # 任何普通页面命中即失败
 *   node scripts/audit/ui-copy.mjs --update-baseline      # 重新生成棘轮基线
 *   node scripts/audit/ui-copy.mjs --verbose              # 打印每条命中
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { discoverFiles, loadTypeScriptCompiler } from "./ui-inventory-source.mjs";

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(SCRIPT_DIR, "..", "..");
const LEXICON_URL = new URL("../../apps/web/src/copy/lexicon.ts", import.meta.url);
const DEFAULT_BASELINE = path.join(SCRIPT_DIR, "ui-copy.baseline.json");

/** 中文（CJK 统一表意文字）判定：只有含中文的普通字符串才按用户文案扫描。 */
const CJK_PATTERN = /[\u3400-\u4dbf\u4e00-\u9fff]/u;

/** HTTP 状态码直出模式：`（403）` / `(503)` 这类排障信息不应出现在普通页面。 */
const HTTP_STATUS_PATTERN = /[（(]\s*[45]\d{2}\s*[)）]/u;

/**
 * 解析命令行参数。
 *
 * @param {string[]} argv `process.argv.slice(2)`。
 * @returns {{report: string|null, baseline: string, strict: boolean, updateBaseline: boolean, verbose: boolean, help: boolean}}
 * 解析后的选项；未知参数抛错，避免拼错选项时静默通过。
 */
function parseArgs(argv) {
  const options = {
    report: null,
    baseline: DEFAULT_BASELINE,
    strict: false,
    updateBaseline: false,
    verbose: false,
    help: false,
  };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--report") {
      options.report = argv[index + 1];
      if (!options.report) throw new Error("--report 缺少文件路径");
      index += 1;
    } else if (arg === "--baseline") {
      options.baseline = path.resolve(REPO_ROOT, argv[index + 1] ?? "");
      if (!argv[index + 1]) throw new Error("--baseline 缺少文件路径");
      index += 1;
    } else if (arg === "--strict") {
      options.strict = true;
    } else if (arg === "--update-baseline") {
      options.updateBaseline = true;
    } else if (arg === "--verbose") {
      options.verbose = true;
    } else if (arg === "--help" || arg === "-h") {
      options.help = true;
    } else {
      throw new Error(`未知参数：${arg}`);
    }
  }
  return options;
}

/**
 * 取节点在源文件中的 1-based 行号。
 *
 * @param {object} ts TypeScript Compiler API。
 * @param {object} node AST 节点。
 * @param {object} sourceFile 源文件。
 * @returns {number} 1-based 行号。
 */
function lineOf(ts, node, sourceFile) {
  return sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1;
}

/**
 * 归一化一段用户可见文本：折叠空白并裁掉首尾空白。
 *
 * @param {string} value 原始文本。
 * @returns {string} 归一化后的文本。
 */
function normalizeText(value) {
  return value.replace(/\s+/gu, " ").trim();
}

/**
 * 收集一个 TSX 文件中会渲染给用户的文本。
 *
 * 口径：JSX 文本节点全部收集（英文状态词也属于界面文案）；字符串与无插值模板
 * 只收集含中文的（避免把类名、URL、错误码常量误报成文案）；模板表达式逐段收集
 * 含中文的静态文本，跳过插值表达式本身。
 *
 * @param {object} ts TypeScript Compiler API。
 * @param {object} sourceFile 已解析的 TSX 源文件。
 * @returns {Array<{text: string, line: number}>} 用户可见文本及其行号。
 */
function collectFacingTexts(ts, sourceFile) {
  const records = [];
  const pushIfFacing = (text, node) => {
    const normalized = normalizeText(text);
    if (!normalized) return;
    records.push({ text: normalized, line: lineOf(ts, node, sourceFile) });
  };

  const visit = (node) => {
    if (ts.isJsxText(node)) {
      pushIfFacing(node.text, node);
    } else if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
      if (CJK_PATTERN.test(node.text)) pushIfFacing(node.text, node);
    } else if (ts.isTemplateExpression(node)) {
      const parts = [node.head, ...node.templateSpans.map((span) => span.literal)];
      for (const part of parts) {
        const raw = part.text ?? part.rawText ?? "";
        if (CJK_PATTERN.test(raw)) pushIfFacing(raw, part);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return records;
}

/**
 * 扫描单个文件里的普通页面文案违规。
 *
 * @param {object} ts TypeScript Compiler API。
 * @param {import("../../apps/web/src/copy/lexicon.ts")} lexicon 词表模块。
 * @param {{file: string, absolute: string, relativePath: string}} file 文件描述。
 * @returns {Array<{file: string, line: number, kind: "term"|"http-status", term: string, replacement: string, text: string}>}
 * 违规明细；`file` 为相对 `apps/web/src` 的路径。
 */
function scanFile(ts, lexicon, file) {
  const source = fs.readFileSync(file.absolute, "utf8");
  const sourceFile = ts.createSourceFile(
    file.file,
    source,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX,
  );
  const scope = lexicon.scopeOfPath(file.relativePath);
  const violations = [];
  for (const facing of collectFacingTexts(ts, sourceFile)) {
    for (const { rule, matched } of lexicon.findDevTerms(facing.text, scope)) {
      violations.push({
        file: file.relativePath,
        line: facing.line,
        kind: "term",
        term: matched,
        replacement: rule.replacement,
        text: facing.text,
      });
    }
    const statusMatch = HTTP_STATUS_PATTERN.exec(facing.text);
    if (statusMatch) {
      violations.push({
        file: file.relativePath,
        line: facing.line,
        kind: "http-status",
        term: statusMatch[0],
        replacement: "问题编号",
        text: facing.text,
      });
    }
  }
  return violations;
}

/**
 * 读取棘轮基线。
 *
 * @param {string} file 基线 JSON 路径。
 * @returns {{total: number, files: Record<string, number>}} 基线；缺失时视为空基线（总量 0）。
 */
function readBaseline(file) {
  if (!fs.existsSync(file)) return { total: 0, files: {} };
  const parsed = JSON.parse(fs.readFileSync(file, "utf8"));
  if (!parsed || typeof parsed.total !== "number" || typeof parsed.files !== "object") {
    throw new Error(`基线格式不符：${path.relative(REPO_ROOT, file)}`);
  }
  return parsed;
}

/**
 * 按文件聚合违规计数，生成与基线同形的结构。
 *
 * @param {Array<{file: string}>} violations 违规明细。
 * @returns {{total: number, files: Record<string, number>}} 当前计数。
 */
function countByFile(violations) {
  /** @type {Record<string, number>} */
  const files = {};
  for (const violation of violations) {
    files[violation.file] = (files[violation.file] ?? 0) + 1;
  }
  const sorted = Object.fromEntries(Object.entries(files).sort(([a], [b]) => a.localeCompare(b)));
  return { total: violations.length, files: sorted };
}

/**
 * 格式化一条命中为 `file:line:term:文案`。
 *
 * @param {{file: string, line: number, term: string, text: string}} violation 违规明细。
 * @returns {string} 单行报告文本。
 */
function formatViolation(violation) {
  return `${violation.file}:${violation.line}:${violation.term}:${violation.text}`;
}

/**
 * 比较基线与当前计数，返回棘轮回归清单。
 *
 * @param {{total: number, files: Record<string, number>}} baseline 基线。
 * @param {{total: number, files: Record<string, number>}} current 当前计数。
 * @returns {string[]} 回归条目；空数组表示不高于基线。
 */
function findRegressions(baseline, current) {
  const regressions = [];
  for (const [file, count] of Object.entries(current.files)) {
    const allowed = baseline.files[file] ?? 0;
    if (count > allowed) regressions.push(`${file} ${allowed} → ${count}`);
  }
  if (current.total > baseline.total) {
    regressions.push(`总命中 ${baseline.total} → ${current.total}`);
  }
  return regressions;
}

/**
 * 主流程：解析参数 → 加载词表与编译器 → 扫描/比较/写报告 → 返回退出码。
 *
 * @returns {Promise<number>} 0 表示通过（或基线已更新），1 表示发现回归。
 */
async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    process.stdout.write(
      [
        "UI 文案术语扫描（只读，公开入口应为 ops test --profile docs）",
        "  node scripts/audit/ui-copy.mjs [--report file.json] [--baseline file.json]",
        "       [--strict] [--update-baseline] [--verbose]",
        "",
      ].join("\n"),
    );
    return 0;
  }

  const lexicon = await import(LEXICON_URL.href);
  const { ts } = loadTypeScriptCompiler();
  const files = discoverFiles();

  /** @type {Array<object>} */
  const violations = [];
  const professionalFiles = [];
  let internalSkipped = 0;
  let scannableFiles = 0;

  for (const file of files) {
    // 词表自身是规则数据、不是渲染文案，扫描它没有意义（否则禁止词会命中自己的定义）。
    if (file.relativePath === "copy/lexicon.ts") {
      internalSkipped += 1;
      continue;
    }
    const scope = lexicon.scopeOfPath(file.relativePath);
    if (scope === "internal") {
      internalSkipped += 1;
      continue;
    }
    if (scope === "professional") {
      professionalFiles.push(file.relativePath);
      continue;
    }
    scannableFiles += 1;
    violations.push(...scanFile(ts, lexicon, file));
  }

  violations.sort((left, right) => {
    if (left.file !== right.file) return left.file.localeCompare(right.file);
    if (left.line !== right.line) return left.line - right.line;
    return left.term.localeCompare(right.term);
  });

  const current = countByFile(violations);
  const previous = readBaseline(options.baseline);
  const regressions = options.strict
    ? current.total > 0
      ? [...Object.keys(current.files).map((file) => `${file} × ${current.files[file]}`), `总命中 ${current.total}`]
      : []
    : findRegressions(previous, current);

  const report = {
    scanner: "scripts/audit/ui-copy.mjs",
    lexicon: "apps/web/src/copy/lexicon.ts",
    scannableFiles,
    professionalFiles,
    internalSkipped,
    totals: {
      violations: current.total,
      files: Object.keys(current.files).length,
      byScope: violationCountsByScope(violations),
    },
    baseline: { total: previous.total, files: previous.files },
    regressions,
    violations,
  };

  if (options.report) {
    const reportPath = path.resolve(REPO_ROOT, options.report);
    fs.mkdirSync(path.dirname(reportPath), { recursive: true });
    fs.writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`, "utf8");
  }

  if (options.updateBaseline) {
    fs.mkdirSync(path.dirname(options.baseline), { recursive: true });
    fs.writeFileSync(
      options.baseline,
      `${JSON.stringify({ total: current.total, files: current.files }, null, 2)}\n`,
      "utf8",
    );
    process.stdout.write(
      `已更新文案基线：${path.relative(REPO_ROOT, options.baseline)}（${current.total} 条 / ${Object.keys(current.files).length} 个文件）\n`,
    );
  }

  process.stdout.write(
    [
      `UI 文案扫描：普通页面 ${scannableFiles} 个文件，命中 ${current.total} 条 / ${Object.keys(current.files).length} 个文件；` +
        `专业面板跳过 ${professionalFiles.length} 个文件，内部实现跳过 ${internalSkipped} 个文件。`,
      `基线：${previous.total} 条（${path.relative(REPO_ROOT, options.baseline)}）。`,
      ...(options.verbose ? violations.map((violation) => `  ${formatViolation(violation)}`) : []),
      ...(regressions.length > 0
        ? ["高于基线（需替换文案或经评审更新基线）：", ...regressions.map((entry) => `  ${entry}`)]
        : ["未超过基线。"]),
      "",
    ].join("\n"),
  );

  return regressions.length > 0 ? 1 : 0;
}

/**
 * 按普通页面作用域统计违规数（client / admin），用于报告归档。
 *
 * @param {Array<{file: string}>} violations 违规明细。
 * @returns {Record<string, number>} 各作用域命中数。
 */
function violationCountsByScope(violations) {
  const counts = { client: 0, admin: 0 };
  for (const violation of violations) {
    counts[violation.file.startsWith("admin/") ? "admin" : "client"] += 1;
  }
  return counts;
}

const exitCode = await main().catch((error) => {
  process.stderr.write(`ui-copy 扫描失败：${error instanceof Error ? error.message : String(error)}\n`);
  return 1;
});
process.exitCode = exitCode;
