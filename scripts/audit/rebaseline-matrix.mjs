#!/usr/bin/env node
/**
 * 功能审查复基线矩阵生成器。
 *
 * 输入：
 * - 旧快照 `315e377` 的清单与矩阵（旧 rowId 只用于追溯）；
 * - 当前 HEAD 的 `rebaseline/inventory/{ui,req}-inventory.json` 与 `test-inventory.json`。
 *
 * 输出：`docs/progress/functional-audit/rebaseline/matrix/*.json` 与 `mapping-report.json`。
 *
 * 原则：
 * - 旧证据只做“重锚定”：按旧行内容在当前文件里找同一行；找不到则记 line-only 或失效，不伪造。
 * - 旧结论标 reviewState=legacy-snapshot；仅对显式 override 的修复域行做语义复核。
 * - 新元素/新需求行单独生成，按 testid 命中、组件测试、E2E 引用判定；无证据则 UNCHECKED。
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { inspectRef, naReason, parseRefsFromText } from './audit-common.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const AUDIT = 'docs/progress/functional-audit';
const OUT = path.join(AUDIT, 'rebaseline');
const OLD_HEAD = '.tmp-rebaseline/old-head';
const OLD_MATRIX = path.join(AUDIT, 'matrix');
const OLD_INV = path.join(AUDIT, 'inventory');
const NEW_INV = path.join(OUT, 'inventory');
const OVERRIDES_FILE = path.join(OUT, 'overrides.json');

const readJson = (rel) => JSON.parse(fs.readFileSync(path.join(ROOT, rel), 'utf8'));
const writeJson = (rel, value) => {
  const file = path.join(ROOT, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
};
const posix = (value) => value.replace(/\\/g, '/');
const linesCache = new Map();
function linesOf(base, rel) {
  const key = `${base}:${rel}`;
  if (linesCache.has(key)) return linesCache.get(key);
  const file = path.join(ROOT, base, rel);
  let text = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null;
  if (text === null && base === OLD_HEAD) {
    // 未解包旧快照时，直接从 git 读取 315e377 的文件内容；失败则退化为行号-only。
    try {
      text = execFileSync('git', ['show', `315e377:${rel}`], { cwd: ROOT, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
    } catch {
      text = null;
    }
  }
  const lines = text === null ? null : text.split(/\r\n|\r|\n/u);
  linesCache.set(key, lines);
  return lines;
}
const currentLines = (rel) => linesOf('', rel);
const oldLines = (rel) => linesOf(OLD_HEAD, rel);
const normalizePath = (value) => posix(String(value ?? '').trim()).replace(/^\.\//u, '');

function parseOne(raw) {
  const refs = parseRefsFromText(String(raw ?? ''), { firstOnly: true });
  return refs[0] ?? null;
}

/** 旧证据重锚定：优先按旧行文本在当前文件找同一行，其次保留行号，失效返回 null。 */
function reanchor(raw, stats, options = {}) {
  const ref = parseOne(raw);
  if (!ref || !ref.path) return null;
  const rel = normalizePath(ref.path);
  const current = currentLines(rel);
  if (!current) return null;
  if (ref.testName) {
    const checked = inspectRef(`${rel}::${ref.testName}`, ROOT);
    stats.testRefs += 1;
    if (checked.ok) {
      stats.testRefsValid += 1;
      return `${rel}::${ref.testName}`;
    }
    stats.testRefsInvalid += 1;
    return null;
  }
  if (!Number.isInteger(ref.line)) return rel;
  const old = oldLines(rel);
  const needle = old?.[ref.line - 1]?.trim();
  if (needle) {
    const matches = [];
    current.forEach((line, index) => {
      if (line.trim() === needle) matches.push(index + 1);
    });
    if (matches.length > 0) {
      matches.sort((a, b) => Math.abs(a - ref.line) - Math.abs(b - ref.line));
      stats.reanchored += 1;
      return `${rel}:${matches[0]}`;
    }
  }
  if (options.headingFallback && old) {
    for (let index = ref.line - 1; index >= 0; index -= 1) {
      if (!/^#{1,6}\s/u.test(old[index] ?? '')) continue;
      const heading = old[index].trim();
      const currentIndex = current.findIndex((line) => line.trim() === heading);
      if (currentIndex >= 0) {
        stats.headingFallback += 1;
        return `${rel}:${currentIndex + 1}`;
      }
    }
  }
  if (ref.line >= 1 && ref.line <= current.length) {
    stats.lineOnly += 1;
    return `${rel}:${ref.line}`;
  }
  stats.invalid += 1;
  return null;
}

/** 字段内的多条证据逐条重锚定；N/A 与 HTTP 端点原样保留。 */
function reanchorField(value, stats, { allowNa = true, headingFallback = false } = {}) {
  if (value === undefined || value === null) return null;
  const raw = Array.isArray(value) ? value : [value];
  const output = [];
  for (const entry of raw) {
    if (typeof entry !== 'string' || !entry.trim()) continue;
    if (allowNa && naReason(entry)) {
      output.push(entry.trim());
      continue;
    }
    // 测试引用可能用 `；` 串联多个 `testfile::name`；先拆分再逐条处理，避免把整串当一个用例名。
    const parts = entry.split(/[；;]/u).map((part) => part.trim()).filter(Boolean);
    for (const part of parts) {
      const refs = parseRefsFromText(part, { firstOnly: false });
      for (const ref of refs) {
        const rebuilt = reanchor(
          ref.testName ? `${ref.path}::${ref.testName}` : `${ref.path}:${ref.line ?? 1}`,
          stats,
          { headingFallback },
        );
        if (rebuilt) output.push(rebuilt);
      }
    }
  }
  return output.length > 0 ? [...new Set(output)] : null;
}

function firstRef(value, stats) {
  return reanchorField(value, stats)?.find((entry) => !naReason(entry)) ?? null;
}

function noteJoin(...parts) {
  return parts.filter(Boolean).join('；');
}

function joinRefs(value) {
  if (!value) return null;
  if (Array.isArray(value)) return value.length > 0 ? value.join('；') : null;
  return String(value).trim() || null;
}

function currentLineOf(file, needle) {
  const lines = currentLines(file);
  if (!lines) return null;
  const index = lines.findIndex((line) => line.includes(needle));
  return index >= 0 ? index + 1 : null;
}

function fileLineRef(file, needle = '') {
  const line = needle ? currentLineOf(file, needle) : 1;
  return line ? `${file}:${line}` : null;
}

function screenshotExists(value) {
  const raw = String(value ?? '').trim();
  if (!raw) return null;
  const checked = inspectRef(raw, ROOT, { requireLine: false });
  return checked.ok ? normalizePath(checked.path) : null;
}

// ---------- 载入 ----------
const oldUiInv = readJson(path.join(OLD_INV, 'ui-inventory.json'));
const oldReqInv = readJson(path.join(OLD_INV, 'req-inventory.json'));
const newUiInv = readJson(path.join(NEW_INV, 'ui-inventory.json'));
const newReqInv = readJson(path.join(NEW_INV, 'req-inventory.json'));
const testInventory = readJson(path.join(NEW_INV, 'test-inventory.json'));
const overrides = fs.existsSync(path.join(ROOT, OVERRIDES_FILE)) ? readJson(OVERRIDES_FILE) : {};

const oldUiById = new Map(oldUiInv.elements.map((item) => [item.id, item]));
const oldReqById = new Map(oldReqInv.requirements.map((item) => [item.id, item]));
const newUi = newUiInv.elements;
const newReq = newReqInv.requirements;

const oldRows = [];
for (const file of fs.readdirSync(path.join(ROOT, OLD_MATRIX)).filter((name) => name.endsWith('.json')).sort()) {
  const rows = readJson(path.join(OLD_MATRIX, file));
  for (const row of rows) oldRows.push({ file, row });
}

function testCase(file, needle) {
  const entry = testInventory.tests.find((item) => item.file === file);
  if (!entry) return null;
  const cases = entry.cases ?? [];
  const match = needle ? cases.find((item) => item.name?.includes(needle)) : cases[0];
  const chosen = match ?? cases[0];
  return chosen ? `${file}::${chosen.name}` : null;
}

function resolveTest(spec) {
  if (!spec) return null;
  if (typeof spec === 'string') return testCase(spec, null);
  return testCase(spec[0], spec[1]);
}

// ---------- UI 映射 ----------
function textKey(value) {
  return String(value ?? '').replace(/\s+/g, '').toLowerCase();
}
function uiScore(oldEl, candidate) {
  if (candidate.elementName !== oldEl.elementName) return -1;
  let score = 0;
  if (candidate.kind === oldEl.kind) score += 1;
  if (oldEl.component && candidate.component === oldEl.component) score += 2;
  if (oldEl.text && textKey(candidate.text) === textKey(oldEl.text)) score += 5;
  else if (
    oldEl.text &&
    candidate.text &&
    (textKey(candidate.text).includes(textKey(oldEl.text)) || textKey(oldEl.text).includes(textKey(candidate.text)))
  ) {
    score += 2;
  }
  if (oldEl.testid && candidate.testid === oldEl.testid) score += 4;
  if (oldEl.aria && candidate.aria === oldEl.aria) score += 3;
  const overlap = (oldEl.handlerAttrs ?? []).filter((item) => (candidate.handlerAttrs ?? []).includes(item)).length;
  score += Math.min(overlap, 2) * 2;
  score += Math.max(0, 3 - Math.abs(oldEl.line - candidate.line) / 20);
  return score;
}
const uiPairs = [];
for (const { row } of oldRows) {
  const oldEl = row.uiId ? oldUiById.get(row.uiId) : null;
  if (!oldEl) continue;
  for (const candidate of newUi) {
    if (candidate.file !== oldEl.file) continue;
    const score = uiScore(oldEl, candidate);
    if (score >= 4) uiPairs.push({ oldId: row.uiId, newEl: candidate, score });
  }
}
uiPairs.sort((a, b) => b.score - a.score || a.oldId.localeCompare(b.oldId));
const uiOldToNew = new Map();
const uiUsed = new Set();
for (const pair of uiPairs) {
  if (uiOldToNew.has(pair.oldId) || uiUsed.has(pair.newEl.id)) continue;
  uiOldToNew.set(pair.oldId, pair);
  uiUsed.add(pair.newEl.id);
}

// ---------- REQ 映射 ----------
const newReqByRaw = new Map();
const newReqByTitle = new Map();
for (const item of newReq) {
  if (item.rawId) {
    const key = `${item.sourceFile}::${item.rawId}`;
    if (!newReqByRaw.has(key)) newReqByRaw.set(key, []);
    newReqByRaw.get(key).push(item);
  }
  const titleKey = `${item.sourceFile}::${textKey(item.title)}`;
  if (!newReqByTitle.has(titleKey)) newReqByTitle.set(titleKey, []);
  newReqByTitle.get(titleKey).push(item);
}
const reqUsed = new Set();
const reqOldToNew = new Map();
for (const { row } of oldRows) {
  if (!row.reqId) continue;
  const oldReq = oldReqById.get(row.reqId);
  if (!oldReq) continue;
  let candidates = oldReq.rawId ? (newReqByRaw.get(`${oldReq.sourceFile}::${oldReq.rawId}`) ?? []) : [];
  if (candidates.length !== 1) {
    candidates = newReqByTitle.get(`${oldReq.sourceFile}::${textKey(oldReq.title)}`) ?? [];
  }
  let chosen = candidates.length === 1 ? candidates[0] : null;
  if (!chosen) {
    const near = newReq
      .filter((item) => item.sourceFile === oldReq.sourceFile && item.category === oldReq.category)
      .filter((item) => Math.abs((item.sourceLine ?? 0) - (oldReq.sourceLine ?? 0)) <= 40)
      .sort(
        (a, b) =>
          Math.abs(a.sourceLine - oldReq.sourceLine) - Math.abs(b.sourceLine - oldReq.sourceLine),
      );
    chosen = near.find((item) => !reqUsed.has(item.id)) ?? null;
  }
  if (!chosen || reqUsed.has(chosen.id)) continue;
  reqUsed.add(chosen.id);
  reqOldToNew.set(row.reqId, chosen);
}

// ---------- 旧行构造 ----------
const stats = {
  reanchored: 0,
  headingFallback: 0,
  lineOnly: 0,
  invalid: 0,
  testRefs: 0,
  testRefsValid: 0,
  testRefsInvalid: 0,
};

function baseUiRow(row, newEl) {
  const status = String(row.status ?? '').toUpperCase();
  const handler =
    firstRef(row.handler ?? row.handlerApi ?? row.handlerEvidence, stats) ??
    `${newEl.file}:${newEl.componentLine ?? newEl.line}`;
  const functional = reanchorField(row.functionalEvidence ?? row.functional ?? row.evidence, stats) ?? [];
  const functionalRefs = functional.filter((entry) => !naReason(entry));
  const api = joinRefs(reanchorField(row.api, stats)) ?? (status === 'OK' ? null : 'N/A（API 不适用或旧证据失效）');
  const backend =
    joinRefs(reanchorField(row.backend, stats)) ?? (status === 'OK' ? null : 'N/A（后端不适用或旧证据失效）');
  const screenshots = (Array.isArray(row.screenshotEvidence) ? row.screenshotEvidence : [row.screenshotEvidence])
    .map(screenshotExists)
    .filter(Boolean);
  const boundary = (reanchorField(row.boundarySource, stats, { headingFallback: true }) ?? []).filter(
    (entry) => !naReason(entry),
  );
  let nextStatus = status;
  let note = String(row.notes ?? '').trim();
  if (status === 'OK' && functionalRefs.length === 0) {
    nextStatus = 'PARTIAL';
    note = noteJoin(note, '复基线：旧功能证据在 HEAD 失效或缺失，OK 降为 PARTIAL');
  }
  if (status === 'P1' && boundary.length === 0) {
    nextStatus = 'UNCHECKED';
    note = noteJoin(note, '复基线：P1 边界文档行失效，降为 UNCHECKED');
  }
  return {
    uiId: newEl.id,
    legacyRowId: row.uiId,
    status: nextStatus,
    component: row.component ?? newEl.component ?? null,
    handler,
    api,
    backend,
    dataEffect: row.dataEffect ?? null,
    functionalEvidence:
      functionalRefs.length > 0 ? functionalRefs : ['N/A（旧功能证据在 HEAD 失效或未提供）'],
    uiEvidence: `${newEl.file}:${newEl.line}`,
    screenshotEvidence: screenshots,
    boundarySource: joinRefs(boundary),
    gapOwner: row.gapOwner ?? null,
    notes: noteJoin(note, `【复基线】沿用 2026-11-09 快照结论（旧 ${row.uiId}）。`),
    reviewState: 'legacy-snapshot',
    verification: { baseline: '315e377', reviewedAt: '2026-11-10', semanticReview: false, evidence: 'reanchored' },
  };
}

function baseReqRow(row, newItem) {
  const status = String(row.status ?? '').toUpperCase();
  const implementation = (reanchorField(row.implementation ?? row.handler ?? row.handlerApi, stats) ?? []).filter(
    (entry) => !naReason(entry),
  );
  const testEvidence = (reanchorField(row.testEvidence ?? row.functionalEvidence ?? row.functional, stats) ?? []).filter(
    (entry) => !naReason(entry),
  );
  const api = joinRefs(reanchorField(row.api, stats)) ?? (status === 'OK' ? null : 'N/A（API 不适用或旧证据失效）');
  const backend = joinRefs(reanchorField(row.backend ?? row.deployEvidence, stats));
  const boundary = (reanchorField(row.boundarySource, stats, { headingFallback: true }) ?? []).filter(
    (entry) => !naReason(entry),
  );
  let nextStatus = status;
  let note = String(row.notes ?? '').trim();
  if (status === 'OK' && (implementation.length === 0 || testEvidence.length === 0)) {
    nextStatus = 'PARTIAL';
    note = noteJoin(note, '复基线：旧实现或测试证据在 HEAD 失效，OK 降为 PARTIAL');
  }
  if (nextStatus !== 'UNCHECKED' && nextStatus !== 'P1' && implementation.length === 0) {
    nextStatus = 'UNCHECKED';
    note = noteJoin(note, '复基线：旧实现证据在 HEAD 失效，降为 UNCHECKED');
  }
  if (status === 'P1' && boundary.length === 0) {
    nextStatus = 'UNCHECKED';
    note = noteJoin(note, '复基线：P1 边界文档行失效，降为 UNCHECKED');
  }
  return {
    reqId: newItem.id,
    legacyRowId: row.reqId,
    status: nextStatus,
    implementation: joinRefs(implementation),
    api,
    backend,
    testEvidence:
      joinRefs(testEvidence) ?? (nextStatus === 'OK' ? null : 'N/A（旧测试证据在 HEAD 失效或未提供）'),
    uiEvidence: null,
    boundarySource: joinRefs(boundary),
    screenshotEvidence: [],
    gapOwner: row.gapOwner ?? null,
    notes: noteJoin(note, `【复基线】沿用 2026-11-09 快照结论（旧 ${row.reqId}）。`),
    reviewState: 'legacy-snapshot',
    verification: { baseline: '315e377', reviewedAt: '2026-11-10', semanticReview: false, evidence: 'reanchored' },
  };
}

// ---------- 覆盖规则 ----------
function applyOverride(row, oldId, kind) {
  const spec = overrides.legacy?.[oldId];
  if (!spec) return row;
  if (spec.status) row.status = spec.status;
  if (spec.note) row.notes = noteJoin(spec.note, row.notes);
  if (spec.implSearch) {
    const ref = fileLineRef(spec.implSearch[0], spec.implSearch[1]) ?? fileLineRef(spec.implSearch[0], '');
    if (ref) row[kind === 'ui' ? 'handler' : 'implementation'] = ref;
  }
  if (spec.implRef) row[kind === 'ui' ? 'handler' : 'implementation'] = spec.implRef;
  const testRef = resolveTest(spec.testSearch ?? spec.testFile);
  if (testRef) {
    if (kind === 'ui') row.functionalEvidence = [testRef];
    else row.testEvidence = testRef;
  }
  if (spec.testRef) {
    if (kind === 'ui') row.functionalEvidence = [spec.testRef];
    else row.testEvidence = spec.testRef;
  }
  if (spec.api) row.api = spec.api;
  if (spec.backend) row.backend = spec.backend;
  if (spec.boundaryRef) row.boundarySource = spec.boundaryRef;
  row.reviewState = 'reviewed';
  row.verification = { baseline: '315e377', reviewedAt: '2026-11-10', semanticReview: true, evidence: 'curated' };
  return row;
}

// ---------- 旧行输出 ----------
const output = new Map();
for (const { file } of oldRows) output.set(file, []);
const dropped = [];
let legacyUiCount = 0;
let legacyReqCount = 0;

for (const { file, row } of oldRows) {
  if (row.uiId) {
    const pair = uiOldToNew.get(row.uiId);
    if (!pair) {
      dropped.push({ kind: 'ui', id: row.uiId, status: row.status, reason: '文件/元素在 HEAD 不存在或无可信同签名匹配', file: row.file });
      continue;
    }
    const next = applyOverride(baseUiRow(row, pair.newEl), row.uiId, 'ui');
    output.get(file).push(next);
    legacyUiCount += 1;
  } else if (row.reqId) {
    const newItem = reqOldToNew.get(row.reqId);
    if (!newItem) {
      dropped.push({ kind: 'req', id: row.reqId, status: row.status, reason: '文档行在 HEAD 不存在或无法匹配', file: row.file });
      continue;
    }
    const next = applyOverride(baseReqRow(row, newItem), row.reqId, 'req');
    output.get(file).push(next);
    legacyReqCount += 1;
  }
}

// ---------- testid 索引 ----------
const testidIndex = new Map();
const testidSet = new Set(newUi.map((element) => element.testid).filter(Boolean));
function indexTestidInFile(file) {
  const text = fs.readFileSync(path.join(ROOT, file), 'utf8');
  for (const testid of testidSet) {
    if (testidIndex.has(testid)) continue;
    const index = text.indexOf(testid);
    if (index >= 0) testidIndex.set(testid, { file, line: text.slice(0, index).split('\n').length });
  }
}
for (const entry of testInventory.tests) indexTestidInFile(entry.file);
for (const entry of testInventory.e2e?.checks ?? []) {
  if (entry.file) indexTestidInFile(entry.file);
}

// ---------- 新 UI 行 ----------
function componentTest(file) {
  const dir = path.posix.dirname(file);
  const base = path.posix.basename(file).replace(/\.(tsx|ts)$/u, '');
  return (
    testInventory.tests.find(
      (item) => path.posix.dirname(item.file) === dir && path.posix.basename(item.file).startsWith(`${base}.test`),
    ) ?? null
  );
}

function newUiRow(element, rule) {
  const hit = element.testid ? testidIndex.get(element.testid) : null;
  const comp = componentTest(element.file) ?? (rule?.testFile ? { file: rule.testFile } : null);
  let status = rule?.status ?? 'UNCHECKED';
  if (rule?.forceStatus) status = rule.forceStatus;
  else if (hit && rule?.noOk !== true) status = 'OK';
  else if (comp) status = 'PARTIAL';
  let functional = [];
  if (hit) functional = [`${hit.file}:${hit.line}`];
  else if (comp) functional = [testCase(comp.file, null)].filter(Boolean);
  if (status === 'OK' && functional.length === 0) status = 'PARTIAL';
  if (status !== 'OK' && functional.length === 0) {
    functional = ['N/A（未找到该控件级交互证据）'];
  }
  return {
    uiId: element.id,
    legacyRowId: null,
    status,
    component: element.component ?? null,
    handler: `${element.file}:${element.componentLine ?? element.line}`,
    api: 'N/A（新元素；API 由所在页面/组件统一承担）',
    backend: 'N/A（新元素；后端调用由所在页面/组件统一承担）',
    dataEffect: null,
    functionalEvidence: functional,
    uiEvidence: `${element.file}:${element.line}`,
    screenshotEvidence: [],
    gapOwner: rule?.owner ?? null,
    notes: noteJoin(
      '【复基线】新增/重编号元素（旧快照无对应行）；按当前 HEAD 的 testid/组件测试/E2E 证据判定。',
      hit
        ? `testid ${element.testid} 在 ${hit.file}:${hit.line} 被引用。`
        : comp
          ? `同组件测试 ${comp.file} 存在，但未命中该控件 testid。`
          : '未找到组件测试或 E2E 引用。',
      rule?.note,
    ),
    reviewState: 'new-surface',
    verification: {
      baseline: '315e377',
      reviewedAt: '2026-11-10',
      semanticReview: false,
      evidence: hit ? 'testid' : comp ? 'component-test' : 'none',
    },
  };
}

const newUiRows = [];
const uiRuleFiles = overrides.newUiFiles ?? {};
for (const element of newUi) {
  if (uiUsed.has(element.id)) continue;
  newUiRows.push(newUiRow(element, uiRuleFiles[element.file] ?? {}));
}

// ---------- 新 REQ 行 ----------
function endpointRule(item) {
  const match = String(item.title ?? '').match(/\b(?:GET|POST|PUT|PATCH|DELETE)\s+(\/[^\s｜|]+)/u);
  if (!match) return null;
  const endpoint = match[1];
  const routeDir = path.join(ROOT, 'apps/api/src/routes');
  let impl = null;
  for (const file of fs.readdirSync(routeDir).filter((name) => name.endsWith('.ts'))) {
    const rel = `apps/api/src/routes/${file}`;
    const line = currentLineOf(rel, `'${endpoint}'`);
    if (line) {
      impl = `${rel}:${line}`;
      break;
    }
  }
  let test = null;
  for (const entry of testInventory.tests) {
    const text = fs.readFileSync(path.join(ROOT, entry.file), 'utf8');
    const index = text.indexOf(endpoint);
    if (index >= 0) {
      test = `${entry.file}:${text.slice(0, index).split('\n').length}`;
      break;
    }
  }
  if (!impl) return null;
  return { impl, test, status: test ? 'OK' : 'PARTIAL' };
}

function newReqRow(item) {
  const spec = overrides.newReq?.[item.id];
  if (spec) {
    const impl = spec.implSearch ? fileLineRef(spec.implSearch[0], spec.implSearch[1]) : spec.implRef ?? null;
    const test = resolveTest(spec.testSearch ?? spec.testFile) ?? spec.testRef ?? null;
    return {
      reqId: item.id,
      legacyRowId: null,
      status: spec.status,
      implementation: impl,
      api: spec.api ?? null,
      backend: spec.backend ?? null,
      testEvidence: test,
      uiEvidence: null,
      boundarySource: spec.boundaryRef ?? null,
      screenshotEvidence: [],
      gapOwner: spec.owner ?? null,
      notes: noteJoin(`【复基线】新增文档行（${item.sourceFile}:${item.sourceLine}）。`, spec.note),
      reviewState: 'reviewed',
      verification: { baseline: '315e377', reviewedAt: '2026-11-10', semanticReview: true, evidence: 'curated' },
    };
  }
  const endpoint = endpointRule(item);
  if (endpoint) {
    const api = item.title.match(/\b(?:GET|POST|PUT|PATCH|DELETE)\s+\/[^\s｜|]+/u)?.[0] ?? null;
    return {
      reqId: item.id,
      legacyRowId: null,
      status: endpoint.status,
      implementation: endpoint.impl,
      api,
      backend: null,
      testEvidence: endpoint.test,
      uiEvidence: null,
      boundarySource: null,
      screenshotEvidence: [],
      gapOwner: 'backend-platform',
      notes: '【复基线】新增端点行；按路由挂载与测试引用自动判定。',
      reviewState: 'new-surface',
      verification: { baseline: '315e377', reviewedAt: '2026-11-10', semanticReview: false, evidence: 'endpoint-auto' },
    };
  }
  return {
    reqId: item.id,
    legacyRowId: null,
    status: 'UNCHECKED',
    implementation: null,
    api: null,
    backend: null,
    testEvidence: null,
    uiEvidence: null,
    boundarySource: null,
    screenshotEvidence: [],
    gapOwner: null,
    notes: `【复基线】新增文档行（${item.sourceFile}:${item.sourceLine}）；本轮未完成实现复核。`,
    reviewState: 'new-surface',
    verification: { baseline: '315e377', reviewedAt: '2026-11-10', semanticReview: false, evidence: 'none' },
  };
}

const newReqRows = [];
for (const item of newReq) {
  if (reqUsed.has(item.id)) continue;
  newReqRows.push(newReqRow(item));
}

// ---------- 校验与写盘 ----------
const allRows = [...[...output.values()].flat(), ...newUiRows, ...newReqRows];
const problems = [];
const ids = new Set();
for (const row of allRows) {
  const id = row.uiId ?? row.reqId;
  if (ids.has(id)) problems.push(`重复 id：${id}`);
  ids.add(id);
  for (const field of [
    'handler',
    'implementation',
    'api',
    'backend',
    'testEvidence',
    'functionalEvidence',
    'uiEvidence',
    'boundarySource',
  ]) {
    const value = row[field];
    if (value === undefined || value === null || value === '') continue;
    for (const entry of Array.isArray(value) ? value : [value]) {
      if (naReason(entry)) continue;
      if (field === 'api' && /^(?:GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\s+\//iu.test(String(entry))) continue;
      const checked = inspectRef(entry, ROOT, { requireLine: !String(entry).includes('::') });
      if (!checked.ok) problems.push(`${id} ${field} 证据无效：${entry}（${checked.message}）`);
    }
  }
  if (row.status === 'OK' && !row.uiId) {
    if (!row.implementation || naReason(row.implementation)) problems.push(`${id} OK 缺少 implementation`);
    if (!row.testEvidence || naReason(row.testEvidence)) problems.push(`${id} OK 缺少 testEvidence`);
  }
  if (row.status === 'OK' && row.uiId) {
    const functional = Array.isArray(row.functionalEvidence) ? row.functionalEvidence : [row.functionalEvidence];
    if (!functional.some((entry) => entry && !naReason(entry))) problems.push(`${id} OK 缺少 functionalEvidence`);
  }
  if (row.status === 'P1' && (!row.boundarySource || naReason(row.boundarySource))) {
    problems.push(`${id} P1 缺少 boundarySource`);
  }
}

fs.rmSync(path.join(ROOT, OUT, 'matrix'), { recursive: true, force: true });
fs.mkdirSync(path.join(ROOT, OUT, 'matrix'), { recursive: true });
for (const [file, rows] of output.entries()) {
  if (rows.length > 0) writeJson(path.join(OUT, 'matrix', file), rows);
}
writeJson(path.join(OUT, 'matrix', 'ui-new-surfaces.json'), newUiRows);
writeJson(path.join(OUT, 'matrix', 'req-new-surfaces.json'), newReqRows);

function countBy(rows, key) {
  const map = {};
  for (const row of rows) map[row[key]] = (map[row[key]] ?? 0) + 1;
  return map;
}
const report = {
  generatedAt: new Date().toISOString(),
  oldBaseline: '315e377',
  newInventory: {
    ui: newUi.length,
    req: newReq.length,
    tests: testInventory.summary?.tests,
    testFiles: testInventory.summary?.testFiles,
    e2eChecks: testInventory.summary?.e2eChecks,
  },
  rows: { total: allRows.length, ui: allRows.filter((row) => row.uiId).length, req: allRows.filter((row) => row.reqId).length },
  legacy: { ui: legacyUiCount, req: legacyReqCount, dropped: dropped.length },
  newSurfaces: { ui: newUiRows.length, req: newReqRows.length },
  status: countBy(allRows, 'status'),
  reviewState: countBy(allRows, 'reviewState'),
  statusByReviewState: Object.fromEntries(
    ['reviewed', 'legacy-snapshot', 'new-surface'].map((state) => [
      state,
      countBy(allRows.filter((row) => row.reviewState === state), 'status'),
    ]),
  ),
  evidence: stats,
  dropped,
  problems,
};
writeJson(path.join(OUT, 'mapping-report.json'), report);

console.log(
  `[rebaseline] rows=${allRows.length} ui=${report.rows.ui} req=${report.rows.req} legacy=${legacyUiCount + legacyReqCount} new=${newUiRows.length + newReqRows.length} dropped=${dropped.length}`,
);
console.log(`[rebaseline] status=${JSON.stringify(report.status)}`);
console.log(`[rebaseline] reviewState=${JSON.stringify(report.reviewState)}`);
console.log(`[rebaseline] evidence=${JSON.stringify(stats)} problems=${problems.length}`);
if (problems.length > 0) {
  for (const problem of problems.slice(0, 30)) console.error(` - ${problem}`);
  process.exitCode = 1;
}
