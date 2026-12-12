#!/usr/bin/env node
/**
 * AI 离线评测门禁（REQ-0183）：固定夹具、无网络/数据库，按阈值输出指标并决定退出码。
 *
 * 指标（与 cases.json 的 thresholds 对应）：
 * - generationFieldAvailability：生成 ModelDocument 必填路径可用率（排除 expectedInvalid 样本）；
 * - generationModelConsistency：同一 prompt 的重复样本输出一致性（规范化 JSON 全等）；
 * - completionAcceptance：补全建议接受率（合法且不覆盖用户已填字段）；
 * - findTop1 / findTop3：找物首条/前三命中率；
 * - answerFaithfulness：回答引用来源支持率（排除 expectedUnsupported 样本，并校验其确实不被支持）。
 *
 * 用法：`node scripts/ai-eval.mjs [--json]`（或 `pnpm -w test:ai:eval`）；失败退出码 1。
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const fixturesPath = join(root, 'tests/evals/ai/cases.json');
const fixtures = JSON.parse(readFileSync(fixturesPath, 'utf8'));
const thresholds = fixtures.thresholds ?? {};

/** 读取点路径值。 */
function readPath(value, dottedPath) {
  let current = value;
  for (const key of dottedPath.split('.')) {
    if (typeof current !== 'object' || current === null) return undefined;
    current = current[key];
  }
  return current;
}

/** 字段是否可用（非空且结构有效）。 */
function isPresent(value) {
  if (value === undefined || value === null) return false;
  if (typeof value === 'string') return value.trim().length > 0;
  if (typeof value === 'number') return Number.isFinite(value);
  if (Array.isArray(value)) return value.length > 0;
  if (typeof value === 'object') return Object.keys(value).length > 0;
  return true;
}

/** 四舍五入到 4 位。 */
function round(value) {
  return Math.round(value * 10_000) / 10_000;
}

// ---------- 1) 生成字段可用率 + 无效样本检出 ----------
const generationCases = fixtures.generation?.cases ?? [];
const requiredPaths = fixtures.generation?.requiredPaths ?? [];
const validGenerationCases = generationCases.filter((item) => item.expectedInvalid !== true);
let fieldChecks = 0;
let fieldPresent = 0;
for (const testCase of validGenerationCases) {
  for (const dottedPath of requiredPaths) {
    fieldChecks += 1;
    if (isPresent(readPath(testCase.output, dottedPath))) fieldPresent += 1;
  }
}
const generationFieldAvailability = fieldChecks === 0 ? 0 : fieldPresent / fieldChecks;
const invalidSamplesDetected = generationCases
  .filter((item) => item.expectedInvalid === true)
  .every((item) => requiredPaths.some((dottedPath) => !isPresent(readPath(item.output, dottedPath))));

// ---------- 2) 模型一致性（同 prompt 重复样本输出规范化后全等） ----------
const generationGroups = new Map();
for (const testCase of generationCases) {
  const group = String(testCase.promptGroup ?? testCase.id);
  const bucket = generationGroups.get(group) ?? [];
  bucket.push(testCase);
  generationGroups.set(group, bucket);
}
const multiGroups = [...generationGroups.values()].filter((bucket) => bucket.length > 1);
const consistentGroups = multiGroups.filter((bucket) => {
  const canonical = bucket.map((item) => JSON.stringify(item.output));
  return canonical.every((value) => value === canonical[0]);
});
const generationModelConsistency = multiGroups.length === 0 ? 0 : consistentGroups.length / multiGroups.length;

// ---------- 3) 补全接受率 ----------
const completionCases = fixtures.completion?.cases ?? [];
let suggestionTotal = 0;
let suggestionAccepted = 0;
for (const testCase of completionCases) {
  const userProvided = new Set(testCase.userProvided ?? []);
  for (const suggestion of testCase.suggestions ?? []) {
    suggestionTotal += 1;
    if (suggestion.valid === true && !userProvided.has(suggestion.field)) suggestionAccepted += 1;
  }
}
const completionAcceptance = suggestionTotal === 0 ? 0 : suggestionAccepted / suggestionTotal;

// ---------- 4) 找物 Top1 / Top3 ----------
const findCases = fixtures.find?.cases ?? [];
// Top1/Top3 只在有期望命中的查询上计算；无命中（top1=null）样本另做"不误报"检查。
const rankedFindCases = findCases.filter((item) => item.top1 !== null && item.top1 !== undefined);
let top1Hits = 0;
let top3Hits = 0;
for (const testCase of rankedFindCases) {
  const results = Array.isArray(testCase.results) ? testCase.results : [];
  if (results[0] === testCase.top1) top1Hits += 1;
  const expectedTop3 = Array.isArray(testCase.top3) ? testCase.top3 : [];
  if (expectedTop3.every((itemId) => results.slice(0, 3).includes(itemId))) top3Hits += 1;
}
const findTop1 = rankedFindCases.length === 0 ? 0 : top1Hits / rankedFindCases.length;
const findTop3 = rankedFindCases.length === 0 ? 0 : top3Hits / rankedFindCases.length;
const noMatchCases = findCases.filter((item) => item.top1 === null);
const noMatchClean = noMatchCases.every((item) => (item.results ?? []).length === 0);

// ---------- 5) 回答忠实度（引用来源支持率） ----------
const faithfulnessCases = fixtures.faithfulness?.cases ?? [];
const supportedFaithfulnessCases = faithfulnessCases.filter((item) => item.expectedUnsupported !== true);
let citationTotal = 0;
let citationSupported = 0;
for (const testCase of supportedFaithfulnessCases) {
  const sources = new Set(testCase.sources ?? []);
  for (const url of testCase.citations ?? []) {
    citationTotal += 1;
    if (sources.has(url)) citationSupported += 1;
  }
}
const answerFaithfulness = citationTotal === 0 ? 0 : citationSupported / citationTotal;
const fabricatedCasesDetected = faithfulnessCases
  .filter((item) => item.expectedUnsupported === true)
  .every((item) => {
    const sources = new Set(item.sources ?? []);
    const citations = item.citations ?? [];
    return citations.length > 0 && citations.every((url) => !sources.has(url));
  });

const metrics = {
  generationFieldAvailability: round(generationFieldAvailability),
  generationModelConsistency: round(generationModelConsistency),
  completionAcceptance: round(completionAcceptance),
  findTop1: round(findTop1),
  findTop3: round(findTop3),
  answerFaithfulness: round(answerFaithfulness),
};
const checks = Object.entries(metrics).map(([name, value]) => {
  const threshold = typeof thresholds[name] === 'number' ? thresholds[name] : 1;
  return { name, value, threshold, ok: value >= threshold };
});
const integrity = {
  invalidSamplesDetected,
  fabricatedCasesDetected,
  noMatchClean,
  fixtures: fixturesPath,
};
const ok =
  checks.every((check) => check.ok) &&
  invalidSamplesDetected &&
  fabricatedCasesDetected &&
  noMatchClean;

if (process.argv.includes('--json')) {
  console.log(JSON.stringify({ ok, metrics, checks, integrity }, null, 2));
} else {
  console.log(`AI 离线评测（${fixturesPath}）`);
  console.log('指标                             实际    阈值   结果');
  for (const check of checks) {
    console.log(
      `${check.name.padEnd(32)} ${String(check.value).padEnd(7)} ${String(check.threshold).padEnd(6)} ${check.ok ? 'PASS' : 'FAIL'}`,
    );
  }
  console.log(
    `无效样本检出=${invalidSamplesDetected ? 'PASS' : 'FAIL'} 伪造引用检出=${fabricatedCasesDetected ? 'PASS' : 'FAIL'} 无命中不误报=${noMatchClean ? 'PASS' : 'FAIL'}`,
  );
  console.log(ok ? 'AI 评测门禁通过' : 'AI 评测门禁失败');
}
process.exit(ok ? 0 : 1);
