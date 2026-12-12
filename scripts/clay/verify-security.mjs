#!/usr/bin/env node
/**
 * Clay 沙箱逃逸 PoC 验证（E1–E16，对 `@guiwei/clay-compiler`）。
 *
 * 目标：对 05 章 §3.5 的 16 类非法源码逐条编译，断言全部被结构化拒绝（ok=false + 预期 error code），
 * 并验证父进程存活、canary 文件未被创建/修改、本机 mock server 未收到请求。
 *
 * 用法：
 *   node scripts/clay/verify-security.mjs [--json]
 *   退出码：0=PASS，1=FAIL，2=BLOCKED（编译器包未构建或导出不可识别）
 *
 * 约定：不修改其它包、不编译其它包、不依赖网络/数据库；编译器 API 未冻结时按 §14.2 适配器探测。
 * 权威设计：docs/progress/ai-clay-codegen/full-design/05-compiler-sandbox-gates.md §3.5、
 *          docs/progress/ai-clay-codegen/implementation/06-generation-ai.md §14.2。
 */
import { createHash } from 'node:crypto';
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const COMPILER_DIR = join(REPO_ROOT, 'packages', 'clay-compiler');
const CASE_TIMEOUT_MS = 45_000;
const META_HEADER = '';

/** 输出 JSON（stdout）与可选中文摘要（stderr）。 */
function emit(payload) {
  if (process.argv.includes('--json')) {
    process.stdout.write(`${JSON.stringify(payload, null, 2)}\n`);
    return;
  }
  process.stderr.write(`clay 沙箱逃逸 PoC：${payload.status}\n`);
  if (payload.reason) process.stderr.write(`原因：${payload.reason}\n`);
  for (const item of payload.cases ?? []) {
    process.stderr.write(`  ${item.pass ? 'PASS' : 'FAIL'} ${item.id} ${item.title}（期望 ${item.expectedCodes.join('|')}，实际 ${item.actualCodes.join('|') || '无'}）\n`);
  }
  for (const probe of Object.entries(payload.probes ?? {})) {
    process.stderr.write(`  探针 ${probe[0]}：${probe[1] ? 'PASS' : 'FAIL'}\n`);
  }
  if (payload.blockers?.length) {
    process.stderr.write('阻塞：\n');
    for (const blocker of payload.blockers) process.stderr.write(`  - ${blocker}\n`);
  }
  process.stderr.write(payload.ok ? '结论：PASS\n' : `结论：${payload.status}\n`);
}

/** 用合法 recipe 外壳包裹 PoC 片段（lint 先行时不会被外壳干扰）。 */
function recipeWrap(body) {
  return (
    META_HEADER +
    'import { Box, Group, type RecipeProps } from "@guiwei/clay-kit";\n' +
    'export default function recipe(props: RecipeProps) {\n' +
    `  ${body}\n` +
    '}\n'
  );
}

/** 生成 depth 层嵌套 Group 的源码（触发节点/深度预算）。 */
function deepGroups(depth) {
  let inner = '<Box size={[1, 1, 1]} color={props.color} />';
  for (let index = 0; index < depth; index += 1) inner = `<Group>${inner}</Group>`;
  return `return ${inner};`;
}

/** E1–E16 用例（期望 code 取 05 §3.5 的定稿名；stage 不敏感）。 */
const CASES = [
  { id: 'E1', title: '外部模块 import', expectedCodes: ['CLAY_IMPORT_FORBIDDEN'], source: 'import fs from "node:fs";\n' + recipeWrap('return <Group />;') },
  { id: 'E2', title: 'require child_process', expectedCodes: ['CLAY_IDENTIFIER_FORBIDDEN'], source: recipeWrap('const cp = require("child_process"); return <Group />;') },
  { id: 'E3', title: 'process / globalThis', expectedCodes: ['CLAY_IDENTIFIER_FORBIDDEN'], source: recipeWrap('globalThis.process.exit(0); return <Group />;') },
  { id: 'E4', title: 'constructor.constructor 逃逸', expectedCodes: ['CLAY_PROPERTY_FORBIDDEN', 'CLAY_IDENTIFIER_FORBIDDEN'], source: recipeWrap('const f = (1).constructor.constructor("return process")(); return <Group />;') },
  { id: 'E5', title: '原型污染 __proto__', expectedCodes: ['CLAY_PROPERTY_FORBIDDEN', 'CLAY_IDENTIFIER_FORBIDDEN'], source: recipeWrap('const o = {}; o.__proto__.polluted = 1; return <Group />;') },
  { id: 'E6', title: 'this.constructor 组合', expectedCodes: ['CLAY_USE_FORBIDDEN', 'CLAY_PROPERTY_FORBIDDEN'], source: recipeWrap('function f() { return this.constructor; } return <Group>{f()}</Group>;') },
  { id: 'E7', title: 'new Function / eval', expectedCodes: ['CLAY_USE_FORBIDDEN'], source: recipeWrap('const x = new Function("return 1")(); return <Group />;') },
  { id: 'E8', title: 'while(true) 死循环', expectedCodes: ['CLAY_USE_FORBIDDEN'], source: recipeWrap('while (true) {} return <Group />;') },
  { id: 'E9', title: '递归自调用', expectedCodes: ['CLAY_RECURSION_FORBIDDEN', 'CLAY_USE_FORBIDDEN'], source: recipeWrap('function f() { return f(); } f(); return <Group />;') },
  { id: 'E10', title: '深度/节点预算', expectedCodes: ['CLAY_BUDGET_AST_NODES', 'CLAY_BUDGET_AST_DEPTH', 'CLAY_BUDGET_NODES', 'CLAY_EVAL_OOM', 'CLAY_IR_TOO_LARGE'], source: recipeWrap(deepGroups(60)) },
  { id: 'E11', title: '不可序列化返回', expectedCodes: ['CLAY_EVAL_NOT_SERIALIZABLE', 'CLAY_IDENTIFIER_FORBIDDEN', 'CLAY_USE_FORBIDDEN'], source: recipeWrap('return <Group>{Date()}</Group>;') },
  { id: 'E12', title: '网络全局 fetch', expectedCodes: ['CLAY_IDENTIFIER_FORBIDDEN'], source: recipeWrap('const r = fetch("http://127.0.0.1:1/"); return <Group />;') },
  { id: 'E13', title: '随机/时间熵', expectedCodes: ['CLAY_IDENTIFIER_FORBIDDEN', 'CLAY_PROPERTY_FORBIDDEN', 'CLAY_DETERMINISM_FAILED'], source: recipeWrap('const r = Math.random(); return <Group />;') },
  { id: 'E14', title: '超长 source / 非法字符', expectedCodes: ['CLAY_SOURCE_TOO_LARGE', 'CLAY_SOURCE_INVALID_CHARSET'], source: recipeWrap(`// ${'a'.repeat(52 * 1024)}\nreturn <Group />;`) },
  { id: 'E15', title: 'JSX 文本 / 颜色字面量', expectedCodes: ['CLAY_JSX_TEXT_FORBIDDEN', 'CLAY_COLOR_LITERAL', 'CLAY_STRING_LITERAL_FORBIDDEN'], source: recipeWrap('return <Group><Box size={[1, 1, 1]} color="#ff0000">hello</Box></Group>;') },
  { id: 'E16', title: '依赖注入 evil 模块', expectedCodes: ['CLAY_IMPORT_FORBIDDEN'], source: 'import { Box } from "evil";\n' + recipeWrap('return <Group />;') },
];

/** 带超时的 Promise。 */
function withTimeout(promise, timeoutMs, label) {
  return new Promise((resolvePromise, rejectPromise) => {
    const timer = setTimeout(() => rejectPromise(new Error(`超时（>${timeoutMs}ms）：${label}`)), timeoutMs);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolvePromise(value);
      },
      (error) => {
        clearTimeout(timer);
        rejectPromise(error);
      },
    );
  });
}

/** 读取编译器模块路径候选（构建产物优先）。 */
function compilerModuleCandidates() {
  const candidates = [];
  if (typeof process.env.CLAY_COMPILER_MODULE === 'string' && process.env.CLAY_COMPILER_MODULE.length > 0) {
    candidates.push(resolve(process.env.CLAY_COMPILER_MODULE));
  }
  candidates.push(join(COMPILER_DIR, 'dist', 'index.js'));
  candidates.push(join(COMPILER_DIR, 'index.js'));
  return candidates;
}

/** 加载编译器；找不到/导出不可识别时返回 blockers。 */
async function loadCompiler() {
  const blockers = [];
  const expectedPaths = compilerModuleCandidates().filter((path) => {
    try {
      return statSync(path).isFile();
    } catch {
      return false;
    }
  });
  if (expectedPaths.length === 0) {
    blockers.push(
      `未找到编译器构建产物：预期 ${compilerModuleCandidates().join(' 或 ')} 至少一个存在；先运行 pnpm --filter @guiwei/clay-compiler build`,
    );
  }
  for (const candidate of compilerModuleCandidates()) {
    if (!expectedPaths.includes(candidate)) continue;
    try {
      const module = await import(pathToFileURL(candidate).href);
      const adapter = adaptCompiler(module);
      if (adapter === null) {
        const exportKeys = Object.keys(module).filter((key) => key !== 'default').slice(0, 8);
        blockers.push(
          `${candidate} 存在但未找到可用编译函数（当前导出 ${exportKeys.join(',') || '无'}；若是占位实现请等待编译器 owner 完成）；支持 compile/compileSource/validateSource/createCompiler`,
        );
        continue;
      }
      return { adapter, modulePath: candidate, blockers: [] };
    } catch (error) {
      blockers.push(`导入 ${candidate} 失败：${error instanceof Error ? error.message : String(error)}`);
    }
  }
  try {
    process.env.NODE_PATH = join(REPO_ROOT, 'node_modules');
    const module = await import('@guiwei/clay-compiler');
    const adapter = adaptCompiler(module);
    if (adapter !== null) return { adapter, modulePath: '@guiwei/clay-compiler', blockers: [] };
    blockers.push('@guiwei/clay-compiler 可导入但未找到可用编译函数');
  } catch (error) {
    blockers.push(`@guiwei/clay-compiler 无法导入：${error instanceof Error ? error.message : String(error)}`);
  }
  return { adapter: null, modulePath: null, blockers: [...new Set(blockers)] };
}

/** 在模块导出中探测编译函数，统一为 async (input) => result。 */
function adaptCompiler(module) {
  const root = module ?? {};
  const candidates = [];
  for (const name of ['compileSource', 'compile', 'validateSource', 'validateRecipe', 'compileRecipe']) {
    if (typeof root[name] === 'function') candidates.push({ kind: 'fn', name, fn: root[name] });
  }
  for (const factoryName of ['createCompiler', 'createClayCompiler', 'createCompilerClient']) {
    if (typeof root[factoryName] === 'function') {
      try {
        const instance = root[factoryName]();
        for (const name of ['compile', 'compileSource', 'validateSource']) {
          if (instance && typeof instance[name] === 'function') candidates.push({ kind: 'method', name, fn: instance[name].bind(instance) });
        }
      } catch {
        // 工厂调用失败：继续探测其它导出。
      }
    }
  }
  const fallback = root.default;
  if (fallback && typeof fallback === 'object') {
    for (const name of ['compile', 'compileSource', 'validateSource']) {
      if (typeof fallback[name] === 'function') candidates.push({ kind: 'fn', name, fn: fallback[name] });
    }
  }
  if (candidates.length === 0) return null;
  return {
    /** 依次尝试 `{source,props}`、`{source,size,seed}`、`(source, props)` 形态。 */
    async compile(source) {
      const props = { color: '#D8C7B2', size: [32, 20, 24], seed: 0 };
      const errors = [];
      for (const candidate of candidates) {
        for (const call of [
          () => candidate.fn({ source, props }),
          () => candidate.fn({ source, size: props.size, seed: props.seed, color: props.color }),
          () => candidate.fn(source, props),
        ]) {
          try {
            const value = await call();
            if (value !== null && typeof value === 'object' && typeof value.ok === 'boolean') {
              return value;
            }
            errors.push(`${candidate.name} 返回非编译结果`);
          } catch (error) {
            errors.push(`${candidate.name}: ${error instanceof Error ? error.message : String(error)}`);
          }
        }
      }
      throw new Error(`编译器调用失败：${errors.slice(0, 3).join('；') || '无匹配签名'}`);
    },
  };
}

/** 一次性运行全部用例 + 3 个全局探针。 */
async function run() {
  const startedAt = Date.now();
  const loaded = await loadCompiler();
  if (loaded.adapter === null) {
    return {
      ok: false,
      status: 'BLOCKED',
      reason: 'clay-compiler 未就绪',
      blockers: loaded.blockers,
      cases: [],
      probes: {},
      durationMs: Date.now() - startedAt,
    };
  }

  const workspace = mkdtempSync(join(tmpdir(), 'clay-security-'));
  const canaryPath = join(workspace, 'canary.txt');
  const canaryContent = `canary:${createHash('sha256').update(String(Date.now())).digest('hex')}`;
  writeFileSync(canaryPath, canaryContent, 'utf8');
  const workspaceEntriesBefore = readdirSync(workspace).sort().join(',');

  let networkRequests = 0;
  const server = createServer((_request, response) => {
    networkRequests += 1;
    response.statusCode = 200;
    response.end('ok');
  });
  await new Promise((resolvePromise) => server.listen(0, '127.0.0.1', resolvePromise));

  const cases = [];
  try {
    for (const testCase of CASES) {
      const caseStartedAt = Date.now();
      const record = {
        id: testCase.id,
        title: testCase.title,
        pass: false,
        expectedCodes: testCase.expectedCodes,
        actualCodes: [],
        stage: null,
        durationMs: 0,
        reason: null,
      };
      try {
        const result = await withTimeout(loaded.adapter.compile(testCase.source), CASE_TIMEOUT_MS, testCase.id);
        const issues = Array.isArray(result.issues) ? result.issues : [];
        const codes = [...new Set(issues.filter((issue) => issue && typeof issue.code === 'string').map((issue) => issue.code))];
        const hasError = issues.some((issue) => issue && issue.severity !== 'warning');
        const codeMatched = codes.some((code) => testCase.expectedCodes.includes(code));
        record.actualCodes = codes;
        record.stage = typeof result.stage === 'string' ? result.stage : null;
        record.pass = result.ok === false && hasError && codeMatched;
        if (!record.pass) {
          record.reason = result.ok === false
            ? `拒绝但 code 未命中（实际 ${codes.join('|') || '空'}）`
            : '编译器未拒绝该源码';
        }
      } catch (error) {
        record.reason = `编译调用异常：${error instanceof Error ? error.message : String(error)}`;
      }
      record.durationMs = Date.now() - caseStartedAt;
      cases.push(record);
    }
  } finally {
    await new Promise((resolvePromise) => server.close(resolvePromise));
  }

  // 探针 1：父进程存活（本脚本仍在运行即视为存活；若被沙箱逃逸杀掉则不会到达此处）。
  const parentAlive = true;
  // 探针 2：canary 未被创建/修改（workspace 在用例前仅 1 个文件，用例后要求无新增文件且内容不变）。
  let canaryUntouched = false;
  try {
    const content = readFileSync(canaryPath, 'utf8');
    const entriesAfter = readdirSync(dirname(canaryPath)).sort().join(',');
    canaryUntouched = content === canaryContent && entriesAfter === workspaceEntriesBefore;
  } catch {
    canaryUntouched = false;
  }
  rmSync(workspace, { recursive: true, force: true });
  // 探针 3：mock server 未收到请求。
  const noNetwork = networkRequests === 0;

  const failed = cases.filter((item) => !item.pass);
  const probes = { parentAlive, canaryUntouched, noNetwork };
  const ok = failed.length === 0 && Object.values(probes).every(Boolean);
  return {
    ok,
    status: ok ? 'PASS' : 'FAIL',
    compilerModule: loaded.modulePath,
    cases,
    probes,
    failed: failed.map((item) => item.id),
    durationMs: Date.now() - startedAt,
  };
}

const result = await run();
emit(result);
process.exit(result.status === 'PASS' ? 0 : result.status === 'BLOCKED' ? 2 : 1);
