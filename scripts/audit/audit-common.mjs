#!/usr/bin/env node
/**
 * 功能审查流水线共享工具。
 *
 * 约束：
 * - 只读仓库文件，不修改 apps/、packages/ 下的业务源码；
 * - 不启动浏览器、不启动 dev server、不执行测试用例；
 * - 测试名称用静态语法掩码解析（不依赖运行时），矩阵证据统一按 repo 相对 `path:line` 校验；
 * - 所有路径输出使用 `/`，便于 JSON/CSV 跨平台复核。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = path.resolve(SCRIPT_DIR, '..', '..');
export const AUDIT_REL = 'docs/progress/functional-audit';
export const INVENTORY_REL = `${AUDIT_REL}/inventory`;
export const MATRIX_REL = `${AUDIT_REL}/matrix`;
export const STATUSES = ['OK', 'PARTIAL', 'BROKEN', 'P1', 'UNCHECKED'];
export const STATUS_SET = new Set(STATUSES);
export const UI_PREFIX = 'UI-';
export const REQ_PREFIX = 'REQ-';

const WALK_EXCLUDE_DIRS = new Set(['node_modules', 'dist', 'coverage', '.git', '.dsh-stratch']);
const lineCountCache = new Map();
const testTitleCache = new Map();

export function toPosix(value) {
  return String(value).replace(/\\/gu, '/');
}

export function relativePath(root, absolute) {
  const rel = path.relative(root, absolute);
  return rel === '' ? '.' : toPosix(rel);
}

export function isInside(root, absolute) {
  const rel = path.relative(root, absolute);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

export function resolveInside(root, rawPath) {
  const raw = String(rawPath ?? '').trim().replace(/^`|`$/gu, '');
  if (!raw) return { ok: false, reason: '空路径' };
  if (/^[a-z]+:\/\//iu.test(raw)) return { ok: false, reason: `不支持 URL：${raw}` };
  const normalized = toPosix(raw).replace(/^\.\//u, '');
  const absolute = path.isAbsolute(normalized) || /^[A-Za-z]:\//u.test(normalized)
    ? path.resolve(normalized)
    : path.resolve(root, normalized);
  if (!isInside(root, absolute)) return { ok: false, reason: `路径越出仓库：${raw}` };
  return { ok: true, absolute, relative: relativePath(root, absolute) };
}

export function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
}

export function writeJson(file, value) {
  ensureDir(path.dirname(file));
  fs.writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
}

export function writeText(file, value) {
  ensureDir(path.dirname(file));
  fs.writeFileSync(file, value.endsWith('\n') ? value : `${value}\n`, 'utf8');
}

export function readJsonFile(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

export function walkFiles(root, options = {}) {
  const {
    match = () => true,
    excludeDirs = WALK_EXCLUDE_DIRS,
    maxDepth = 20,
  } = options;
  const results = [];
  if (!fs.existsSync(root)) return results;
  const visit = (dir, depth) => {
    if (depth > maxDepth) return;
    const entries = fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      const absolute = path.join(dir, entry.name);
      if (entry.isSymbolicLink()) continue;
      if (entry.isDirectory()) {
        if (excludeDirs.has(entry.name)) continue;
        visit(absolute, depth + 1);
      } else if (entry.isFile()) {
        if (match(absolute)) results.push(absolute);
      }
    }
  };
  visit(root, 0);
  return results.sort((a, b) => a.localeCompare(b));
}

export function parseCliArgs(argv) {
  const options = { _: [] };
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument === '--') {
      options._.push(...argv.slice(index + 1));
      break;
    }
    if (!argument.startsWith('--')) {
      options._.push(argument);
      continue;
    }
    const equals = argument.indexOf('=');
    if (equals >= 0) {
      options[argument.slice(2, equals)] = argument.slice(equals + 1);
      continue;
    }
    const key = argument.slice(2);
    const next = argv[index + 1];
    if (next !== undefined && !next.startsWith('--')) {
      options[key] = next;
      index += 1;
    } else {
      options[key] = true;
    }
  }
  return options;
}

export function resolveRootOption(options, fallback = REPO_ROOT) {
  if (!options.root || options.root === true) return fallback;
  return path.resolve(process.cwd(), options.root);
}

export function nowIso() {
  return new Date().toISOString();
}

export function lineCountOfFile(absolute) {
  if (lineCountCache.has(absolute)) return lineCountCache.get(absolute);
  let count = 0;
  try {
    const text = fs.readFileSync(absolute, 'utf8');
    if (text.length > 0) {
      let newlines = 0;
      for (let index = 0; index < text.length; index += 1) {
        if (text[index] === '\n') newlines += 1;
      }
      count = newlines + (text.endsWith('\n') ? 0 : 1);
    }
  } catch {
    count = null;
  }
  lineCountCache.set(absolute, count);
  return count;
}

/** 只保留代码位置的掩码：字符串与注释为 0，代码为 1。用于避免把字符串/注释里的 it(...) 当测试。 */
export function buildCodeMask(text) {
  const mask = new Uint8Array(text.length);
  let index = 0;
  while (index < text.length) {
    const char = text[index];
    if (char === '"' || char === "'" || char === '`') {
      const quote = char;
      index += 1;
      while (index < text.length) {
        if (text[index] === '\\') {
          index += 2;
          continue;
        }
        if (text[index] === quote) {
          index += 1;
          break;
        }
        index += 1;
      }
      continue;
    }
    if (char === '/' && text[index + 1] === '/') {
      index += 2;
      while (index < text.length && text[index] !== '\n') index += 1;
      continue;
    }
    if (char === '/' && text[index + 1] === '*') {
      index += 2;
      while (index < text.length && !(text[index] === '*' && text[index + 1] === '/')) index += 1;
      index += 2;
      continue;
    }
    mask[index] = 1;
    index += 1;
  }
  return mask;
}

export function lineStartsOf(text) {
  const starts = [0];
  for (let index = 0; index < text.length; index += 1) {
    if (text[index] === '\n') starts.push(index + 1);
  }
  return starts;
}

export function lineAt(starts, offset) {
  let low = 0;
  let high = starts.length - 1;
  while (low <= high) {
    const middle = (low + high) >> 1;
    if (starts[middle] <= offset) low = middle + 1;
    else high = middle - 1;
  }
  return high + 1;
}

function skipWhitespace(text, index) {
  let cursor = index;
  while (cursor < text.length && /\s/u.test(text[cursor])) cursor += 1;
  return cursor;
}

function unescapeLiteral(raw) {
  let output = '';
  for (let index = 0; index < raw.length; index += 1) {
    const char = raw[index];
    if (char !== '\\') {
      output += char;
      continue;
    }
    const next = raw[index + 1];
    if (next === undefined) break;
    if (next === 'n') output += '\n';
    else if (next === 'r') output += '\r';
    else if (next === 't') output += '\t';
    else if (next === 'u' && /^[0-9a-fA-F]{4}$/u.test(raw.slice(index + 2, index + 6))) {
      output += String.fromCharCode(Number.parseInt(raw.slice(index + 2, index + 6), 16));
      index += 4;
    } else {
      output += next;
    }
    index += 1;
  }
  return output;
}

function readStringLiteral(text, index) {
  const start = skipWhitespace(text, index);
  const quote = text[start];
  if (quote !== '"' && quote !== "'" && quote !== '`') return null;
  let cursor = start + 1;
  let raw = '';
  while (cursor < text.length) {
    const char = text[cursor];
    if (char === '\\') {
      if (cursor + 1 >= text.length) break;
      raw += char + text[cursor + 1];
      cursor += 2;
      continue;
    }
    if (char === quote) {
      return {
        value: unescapeLiteral(raw),
        dynamic: quote === '`' && raw.includes('${'),
      };
    }
    raw += char;
    cursor += 1;
  }
  return null;
}

function findMatchingParen(text, openIndex, mask) {
  let depth = 0;
  for (let index = openIndex; index < text.length; index += 1) {
    if (!mask[index]) continue;
    if (text[index] === '(') depth += 1;
    else if (text[index] === ')') {
      depth -= 1;
      if (depth === 0) return index;
    }
  }
  return -1;
}

const CALL_PATTERN = /(?<![\w.$])(it|test|describe)((?:\.(?:skip|only|todo|concurrent|each|for|fails|runIf|skipIf))*)\s*\(/gu;

/**
 * 静态解析 test()/it() 声明。
 * 不展开 it.each / 动态循环；动态标题记为 dynamic=true，不伪造具体用例名。
 */
export function extractTestDeclarations(text) {
  const mask = buildCodeMask(text);
  const starts = lineStartsOf(text);
  const tests = [];
  const describes = [];
  CALL_PATTERN.lastIndex = 0;
  let match;
  while ((match = CALL_PATTERN.exec(text)) !== null) {
    if (!mask[match.index]) continue;
    const callee = match[1];
    const modifiers = match[2] ?? '';
    let argsOpen = match.index + match[0].length - 1;
    if (modifiers.includes('.each') || modifiers.includes('.for')) {
      const tableClose = findMatchingParen(text, argsOpen, mask);
      if (tableClose < 0) continue;
      const nextOpen = skipWhitespace(text, tableClose + 1);
      if (text[nextOpen] !== '(') continue;
      argsOpen = nextOpen;
    }
    const literal = readStringLiteral(text, argsOpen + 1);
    const record = {
      name: literal?.value ?? null,
      line: lineAt(starts, match.index),
      callee,
      modifiers,
      todo: modifiers.includes('.todo'),
      skip: modifiers.includes('.skip'),
      only: modifiers.includes('.only'),
      dynamic: literal ? literal.dynamic : true,
    };
    if (callee === 'describe') describes.push(record);
    else tests.push(record);
  }
  tests.sort((a, b) => a.line - b.line);
  describes.sort((a, b) => a.line - b.line);
  return { tests, describes };
}

function normalizeWhitespace(value) {
  return String(value ?? '').replace(/\s+/gu, ' ').trim();
}

/** 测试名称是否真实出现在测试文件中（先精确匹配静态标题，再退化为原文包含）。 */
export function testTitleAppears(text, testName) {
  const needle = normalizeWhitespace(testName);
  if (!needle) return false;
  const cached = testTitleCache.get(text);
  const declarations = cached ?? extractTestDeclarations(text);
  if (!cached) testTitleCache.set(text, declarations);
  if (declarations.tests.some((test) => test.name && normalizeWhitespace(test.name) === needle)) return true;
  return normalizeWhitespace(text).includes(needle);
}

export function isTestFile(relative) {
  return /\.(?:test|spec)\.(?:[cm]?[jt]sx?)$/iu.test(toPosix(relative));
}

export function isPngPath(relative) {
  return /\.png$/iu.test(toPosix(relative));
}

function firstDefined(...values) {
  for (const value of values) {
    if (value !== undefined && value !== null && value !== '') return value;
  }
  return undefined;
}

function makeRef(pathValue, line, endLine, testName, screenshot, raw) {
  return {
    raw: raw ?? String(pathValue ?? ''),
    path: pathValue === undefined || pathValue === null ? null : String(pathValue),
    line: line === undefined || line === null || line === '' ? null : Number(line),
    endLine: endLine === undefined || endLine === null || endLine === '' ? null : Number(endLine),
    testName: testName ? String(testName) : null,
    screenshot: Boolean(screenshot),
  };
}

export function parseRefString(rawValue, options = {}) {
  let raw = String(rawValue ?? '').trim();
  raw = raw.replace(/^`|`$/gu, '').replace(/^[-*]\s+/u, '').trim();
  if (!raw) return makeRef(null, null, null, null, false, rawValue);
  if (options.screenshot || isPngPath(raw)) return makeRef(raw, null, null, null, true, raw);
  const testPair = raw.match(/^(.*?)::(.+)$/u);
  if (testPair) {
    const left = testPair[1].trim();
    const testName = testPair[2].trim();
    const hash = left.match(/^(.*?)#L(\d+)(?:-L?(\d+))?$/u);
    if (hash) return makeRef(hash[1], hash[2], hash[3], testName, false, raw);
    const line = left.match(/^(.*):(\d+)(?:-(\d+))?$/u);
    if (line) return makeRef(line[1], line[2], line[3], testName, false, raw);
    return makeRef(left, null, null, testName, false, raw);
  }
  const hashMatch = raw.match(/^(.*?)#L(\d+)(?:-L?(\d+))?$/u);
  if (hashMatch) return makeRef(hashMatch[1], hashMatch[2], hashMatch[3], null, false, raw);
  const lineMatch = raw.match(/^(.*):(\d+)(?:-(\d+))?$/u);
  if (lineMatch) return makeRef(lineMatch[1], lineMatch[2], lineMatch[3], null, false, raw);
  return makeRef(raw, null, null, null, false, raw);
}

/**
 * 显式“不适用”语义。只有这些标记才算 N/A；普通说明文字仍按引用解析，
 * 避免把任意字符串静默当成有效证据，也避免把带说明的路径误判为文件缺失。
 */
export function naReason(rawValue) {
  if (rawValue === undefined || rawValue === null) return null;
  const text = String(rawValue).trim();
  if (!text) return null;
  if (/^N\/A(?:\s|[（(]|$)/iu.test(text)) return 'N/A';
  if (/^(?:NA|NONE|N\.A\.)$/iu.test(text)) return 'NA';
  if (/^不适用(?:\s|[（(]|$)/u.test(text)) return '不适用';
  if (/^无(?:\s|[（(]|$)/u.test(text)) return '无';
  if (/^无(?:网络|端点|接口|数据|事件|行为|引用|证据)/u.test(text)) return '无';
  if (/^[—–-]$/u.test(text)) return '—';
  return null;
}

/**
 * 从带注记的字符串中提取 path:line。
 * 兼容矩阵作者在证据后追加中文说明（如 `apps/web/src/App.tsx:92（onSwitch）`）和用 `；` 分隔的多条证据；
 * 只把真实存在的 `path:line` 片段作为证据，注记不参与文件校验。
 */
const EMBEDDED_REF_PATTERN = /(?:^|[\s（(【[；;、,，`])((?:\.\/)?(?:[\w@.~-]+\/)*[\w@.~-]+\.(?:tsx|ts|mts|cts|jsx|json|js|mjs|cjs|mdx|md|css|scss|html|ya?ml|sql|prisma|sh|ps1|png|template|example|env|toml|ini|conf|lock|txt|csv))(?::(\d+)(?:-(\d+))?|#L(\d+)(?:-L?(\d+))?)?/gu;

export function parseRefsFromText(rawValue, options = {}) {
  const raw = String(rawValue ?? '').trim();
  if (!raw) return [makeRef(null, null, null, null, false, rawValue)];
  if (options.screenshot || isPngPath(raw)) return [makeRef(raw, null, null, null, true, raw)];
  // `测试文件::用例名`：测试名是证据的一部分，不能按普通路径截断。
  if (raw.includes('::')) {
    const parts = raw.split(/[；;]/u).map((part) => part.trim()).filter(Boolean);
    if (parts.length > 0 && parts.every((part) => part.includes('::'))) {
      const parsedParts = parts.map((part) => parseRefString(part, options));
      return options.firstOnly ? [parsedParts[0]] : parsedParts;
    }
    const parsed = parseRefString(raw, options);
    if (parsed.testName) return [parsed];
  }
  const refs = [];
  const seen = new Set();
  EMBEDDED_REF_PATTERN.lastIndex = 0;
  let match;
  while ((match = EMBEDDED_REF_PATTERN.exec(raw)) !== null) {
    const refPath = match[1];
    const line = match[2] ?? match[4] ?? null;
    const endLine = match[3] ?? match[5] ?? null;
    const key = `${refPath}:${line}:${endLine}`;
    if (seen.has(key)) continue;
    seen.add(key);
    refs.push(makeRef(refPath, line, endLine, null, false, match[0].trim()));
    // 字段字符串只取第一个 `path:line`；后续说明/次要引用不参与文件校验。
    if (options.firstOnly) break;
  }
  if (refs.length > 0) return refs;
  // 兜底：无扩展名配置文件或根文件后的 `:line（说明）`。
  const generic = raw.match(/^((?:\.\/)?[^\s:：（）()]+):(\d+)(?:-(\d+))?(?=[（(\s]|$)/u);
  if (generic) return [makeRef(generic[1], generic[2], generic[3], null, false, generic[0])];
  return [parseRefString(raw, options)];
}

/** 把字符串/对象/数组统一成证据引用列表；对象允许 path/file/testFile/testName/screenshot 等字段。 */
export function refsFromValue(value, options = {}) {
  if (value === undefined || value === null) return [];
  if (Array.isArray(value)) return value.flatMap((entry) => refsFromValue(entry, options));
  if (typeof value === 'string') return parseRefsFromText(value, options);
  if (typeof value !== 'object') return [];
  if (Array.isArray(value.refs)) return refsFromValue(value.refs, options);
  if (value.screenshot !== undefined) {
    return refsFromValue(value.screenshot, { screenshot: true });
  }
  if (value.screenshots !== undefined) {
    return refsFromValue(value.screenshots, { screenshot: true });
  }
  const testPath = firstDefined(value.testFile, value.specFile, value.testPath, value.test);
  const line = firstDefined(value.line, value.sourceLine, value.handlerLine, value.startLine);
  const endLine = firstDefined(value.endLine, value.lineEnd);
  const testName = firstDefined(value.testName, value.name, value.title);
  if (typeof testPath === 'string') {
    return parseRefsFromText(testPath, options).map((parsed) =>
      makeRef(parsed.path, line ?? parsed.line, endLine ?? parsed.endLine, testName, false, testPath),
    );
  }
  const pathValue = firstDefined(
    value.sourceFile,
    value.handlerFile,
    value.handlerPath,
    value.file,
    value.path,
    value.source,
  );
  if (typeof pathValue === 'string') {
    return parseRefsFromText(pathValue).map((parsed) => {
      const screenshot = options.screenshot || isPngPath(parsed.path);
      return makeRef(parsed.path, line ?? parsed.line, endLine ?? parsed.endLine, testName, screenshot, pathValue);
    });
  }
  if (typeof value.evidence === 'string' || Array.isArray(value.evidence)) {
    return refsFromValue(value.evidence, options);
  }
  return [];
}

export function inspectRef(refValue, root, options = {}) {
  const { requireLine = true } = options;
  // 字符串入口也走“提取第一个引用”的解析，避免 `path:line（说明）` 被整段当成路径。
  const ref = typeof refValue === 'string' ? parseRefsFromText(refValue, { firstOnly: true })[0] : refValue;
  if (!ref || (!ref.path && !ref.screenshot)) {
    return { ok: false, code: 'evidence.path-missing', message: '证据缺少文件路径', ref: ref?.raw ?? String(refValue) };
  }
  if (ref.screenshot) {
    const resolved = resolveInside(root, ref.path);
    if (!resolved.ok) return { ok: false, code: 'evidence.path-outside', message: resolved.reason, ref: ref.raw };
    if (!fs.existsSync(resolved.absolute) || !fs.statSync(resolved.absolute).isFile()) {
      return { ok: false, code: 'evidence.file-missing', message: `截图不存在：${resolved.relative}`, ref: ref.raw };
    }
    return { ok: true, ref: ref.raw, path: resolved.relative, line: null, screenshot: true };
  }
  const resolved = resolveInside(root, ref.path);
  if (!resolved.ok) return { ok: false, code: 'evidence.path-outside', message: resolved.reason, ref: ref.raw };
  if (!fs.existsSync(resolved.absolute)) {
    return { ok: false, code: 'evidence.file-missing', message: `文件不存在：${resolved.relative}`, ref: ref.raw };
  }
  if (!fs.statSync(resolved.absolute).isFile()) {
    return { ok: false, code: 'evidence.not-file', message: `不是文件：${resolved.relative}`, ref: ref.raw };
  }
  const lineCount = lineCountOfFile(resolved.absolute);
  // `testfile::testName` 允许不写行号：只要测试文件存在且用例名真实出现即可。
  if (requireLine && !ref.testName && (!Number.isInteger(ref.line) || ref.line < 1)) {
    return { ok: false, code: 'evidence.line-missing', message: `缺少合法行号：${resolved.relative}`, ref: ref.raw };
  }
  if (ref.line !== null && (!Number.isInteger(ref.line) || ref.line < 1 || ref.line > (lineCount ?? 0))) {
    return {
      ok: false,
      code: 'evidence.line-out-of-range',
      message: `行号 ${ref.line} 超出 ${resolved.relative}（共 ${lineCount ?? 0} 行）`,
      ref: ref.raw,
    };
  }
  if (ref.endLine !== null && (!Number.isInteger(ref.endLine) || ref.endLine < ref.line || ref.endLine > (lineCount ?? 0))) {
    return {
      ok: false,
      code: 'evidence.line-out-of-range',
      message: `结束行号 ${ref.endLine} 非法（${resolved.relative} 共 ${lineCount ?? 0} 行）`,
      ref: ref.raw,
    };
  }
  if (ref.testName) {
    if (!isTestFile(resolved.relative)) {
      return {
        ok: false,
        code: 'evidence.test-file-invalid',
        message: `testName 必须指向测试文件：${resolved.relative}`,
        ref: ref.raw,
      };
    }
    const text = fs.readFileSync(resolved.absolute, 'utf8');
    if (!testTitleAppears(text, ref.testName)) {
      return {
        ok: false,
        code: 'evidence.test-name-missing',
        message: `测试名未找到：${ref.testName}（${resolved.relative}）`,
        ref: ref.raw,
      };
    }
  }
  return {
    ok: true,
    ref: ref.raw,
    path: resolved.relative,
    line: ref.line,
    endLine: ref.endLine,
    testName: ref.testName,
    screenshot: false,
  };
}

export function normalizeId(rawId) {
  const raw = String(rawId ?? '').trim();
  if (!raw) return null;
  const ui = raw.match(/^ui[-_]?(\d+)$/iu);
  if (ui) return `${UI_PREFIX}${ui[1].padStart(4, '0')}`;
  const req = raw.match(/^req[-_]?(\d+)$/iu);
  if (req) return `${REQ_PREFIX}${req[1].padStart(4, '0')}`;
  return raw;
}

export function inferKind(rawId) {
  const id = normalizeId(rawId);
  if (!id) return null;
  if (id.startsWith(UI_PREFIX)) return 'ui';
  if (id.startsWith(REQ_PREFIX)) return 'req';
  return null;
}

export function normalizeKind(value) {
  const raw = String(value ?? '').trim().toLowerCase();
  if (['ui', 'ui-element', 'element', 'uielement', 'screen'].includes(raw)) return 'ui';
  if (['req', 'requirement', 'requirements', 'functional', 'feature', 'backend', 'api'].includes(raw)) return 'req';
  return null;
}

export const HANDLER_KEYS = ['handlerApi', 'handlerAPI', 'handler', 'apiHandler', 'api', 'handlerEvidence', 'implementation'];
export const BACKEND_KEYS = ['backend', 'backendEvidence', 'backendApi', 'server', 'deployEvidence'];
export const FUNCTIONAL_KEYS = ['functionalEvidence', 'functional', 'evidenceFunctional', 'evidence', 'tests', 'testEvidence'];
const UI_KEYS = ['uiEvidence', 'uiRefs', 'ui'];
const BOUNDARY_KEYS = ['boundarySource', 'p1Boundary', 'p1BoundarySource', 'boundary'];
const SCREENSHOT_KEYS = ['screenshots', 'screenshot', 'shots', 'screenshotPaths', 'screenshotEvidence'];
const UI_NOTE_KEYS = ['uiEvidenceNote', 'uiNote', 'explanation', 'note', 'notes', 'reason'];

function evidenceContainers(row) {
  const containers = [row];
  if (row && typeof row.evidence === 'object' && !Array.isArray(row.evidence)) containers.push(row.evidence);
  return containers;
}

export function collectEvidence(row, keys) {
  const refs = [];
  for (const container of evidenceContainers(row)) {
    if (!container) continue;
    for (const key of keys) {
      if (container[key] !== undefined && container[key] !== null) {
        refs.push(...refsFromValue(container[key]));
      }
    }
  }
  return refs;
}

export function hasEvidenceField(row, keys) {
  for (const container of evidenceContainers(row)) {
    if (!container) continue;
    for (const key of keys) {
      if (container[key] !== undefined && container[key] !== null) return true;
    }
  }
  return false;
}

export function collectScreenshots(row) {
  const refs = [];
  for (const container of evidenceContainers(row)) {
    if (!container) continue;
    for (const key of SCREENSHOT_KEYS) {
      if (container[key] !== undefined && container[key] !== null) {
        refs.push(...refsFromValue(container[key], { screenshot: true }));
      }
    }
  }
  // 证据对象里显式给出 screenshot 字段时也算截图。
  for (const key of [...HANDLER_KEYS, ...BACKEND_KEYS, ...FUNCTIONAL_KEYS, ...UI_KEYS, ...BOUNDARY_KEYS]) {
    for (const container of evidenceContainers(row)) {
      if (!container || container[key] === undefined) continue;
      refs.push(...refsFromValue(container[key]).filter((ref) => ref.screenshot || isPngPath(ref.path ?? '')));
    }
  }
  const seen = new Set();
  return refs.filter((ref) => {
    const key = `${ref.path}:${ref.raw}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export function uiNoteFor(row) {
  for (const container of evidenceContainers(row)) {
    if (!container) continue;
    for (const key of UI_NOTE_KEYS) {
      const value = container[key];
      if (typeof value === 'string' && value.trim()) return value.trim();
    }
  }
  return null;
}

export function boundaryRefs(row) {
  return collectEvidence(row, BOUNDARY_KEYS);
}

export function handlerRefs(row) {
  return collectEvidence(row, HANDLER_KEYS).filter((ref) => {
    const text = String(ref.raw ?? ref.path ?? '').trim();
    // `api` 字段可能写 HTTP 端点而不是文件证据；端点不能替代 handlerApi 的 path:line。
    return !/^(?:GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\s+\//iu.test(text) && !text.startsWith('/api/');
  });
}

export function backendRefs(row) {
  return collectEvidence(row, BACKEND_KEYS);
}

export function functionalRefs(row) {
  return collectEvidence(row, FUNCTIONAL_KEYS);
}

export function uiRefs(row) {
  return collectEvidence(row, UI_KEYS).filter((ref) => !/^(?:UI|REQ)-\d+$/u.test(String(ref.path ?? ref.raw ?? '').trim()));
}

export function countBy(items, keyFn) {
  const counts = {};
  for (const item of items) {
    const key = keyFn(item) ?? '未分组';
    counts[key] = (counts[key] ?? 0) + 1;
  }
  return counts;
}

export function emptyStatusCounts() {
  return { OK: 0, PARTIAL: 0, BROKEN: 0, P1: 0, UNCHECKED: 0 };
}

export function mdCell(value, options = {}) {
  const { empty = '—', maxLength = 240 } = options;
  if (value === undefined || value === null || value === '') return empty;
  let text = String(value).replace(/\r?\n/gu, '<br>').replace(/\|/gu, '\\|').trim();
  if (text.length > maxLength) text = `${text.slice(0, maxLength - 1)}…`;
  return text || empty;
}

export function summarizeRefs(refs, limit = 3) {
  if (!refs || refs.length === 0) return '—';
  const parts = refs.slice(0, limit).map((ref) => {
    const base = ref.path ?? ref.raw;
    const line = ref.line !== null && ref.line !== undefined ? `:${ref.line}` : '';
    const name = ref.testName ? `（${ref.testName}）` : '';
    return `${base}${line}${name}`;
  });
  if (refs.length > limit) parts.push(`等 ${refs.length} 条`);
  return parts.join('<br>');
}

export function csvEscape(value) {
  const text = String(value ?? '');
  if (/[",\r\n]/u.test(text)) return `"${text.replace(/"/gu, '""')}"`;
  return text;
}

export function writeCsv(file, header, rows) {
  const lines = [header, ...rows].map((row) => row.map(csvEscape).join(','));
  writeText(file, lines.join('\n'));
}

export function pngDimensions(absolute) {
  try {
    const buffer = fs.readFileSync(absolute);
    if (buffer.length >= 24 && buffer.toString('ascii', 1, 4) === 'PNG') {
      return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) };
    }
  } catch {
    // 忽略坏图，清单仍保留路径。
  }
  return { width: null, height: null };
}

const ANSI_PATTERN = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*m`, 'gu');

export function stripAnsi(value) {
  return String(value ?? '').replace(ANSI_PATTERN, '');
}

export function formatIdRanges(ids, perLine = 10) {
  const sorted = [...ids].sort();
  const lines = [];
  for (let index = 0; index < sorted.length; index += perLine) {
    lines.push(sorted.slice(index, index + perLine).join(', '));
  }
  return lines.join('\n');
}
