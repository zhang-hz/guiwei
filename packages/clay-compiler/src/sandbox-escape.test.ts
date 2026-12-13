/**
 * 沙箱安全单测：逃逸 PoC（E1–E16 的静态层）与深层 context 逃逸/超时。
 *
 * 注意：本文件依赖 `dist/sandbox-child.js`（先执行 `pnpm --filter @guiwei/clay-compiler build`）。
 */
import { describe, expect, it } from 'vitest';

import { CLAY_CODES } from './errors.js';
import { lintAst, parseSource, precheckSource } from './lint.js';
import { evaluateInSandbox } from './sandbox.js';
import { resolveKitRuntimeSource } from './kit-runtime.js';
import { sourceWithImport, wrapRecipe } from './__fixtures__/sources.js';

/** lint 层错误码集合。 */
function lintErrorCodes(source: string): string[] {
  const precheck = precheckSource(source);
  if (!precheck.ok) {
    return precheck.issues.map((entry) => entry.code);
  }
  const parsed = parseSource(precheck.normalizedSource);
  if (!parsed.ok || parsed.sourceFile === null) {
    return parsed.issues.map((entry) => entry.code);
  }
  return lintAst(parsed.sourceFile, precheck.normalizedSource)
    .issues.filter((entry) => entry.severity === 'error')
    .map((entry) => entry.code);
}

/** 断言源码在 lint 层被拒绝且包含指定 code（E1–E16）。 */
function expectRejected(source: string, expected: string): void {
  const codes = lintErrorCodes(source);
  expect(codes).toContain(expected);
}

describe('逃逸 PoC（静态白名单层 E1–E16）', () => {
  it('E1 任意 import', () => {
    expectRejected(sourceWithImport("import fs from 'node:fs';"), CLAY_CODES.importForbidden);
  });
  it('E2 require/child_process', () => {
    expectRejected(
      wrapRecipe("export default function recipe(props) { const cp = require('child_process'); return (<Group />); }"),
      CLAY_CODES.identifierForbidden,
    );
  });
  it('E3 globalThis/process', () => {
    expectRejected(
      wrapRecipe('export default function recipe(props) { const g = globalThis; const p = process; return (<Group />); }'),
      CLAY_CODES.identifierForbidden,
    );
  });
  it('E4 constructor.constructor 逃逸', () => {
    expectRejected(
      wrapRecipe('export default function recipe(props) { const f = ({}).constructor.constructor; return (<Group />); }'),
      CLAY_CODES.propertyForbidden,
    );
  });
  it('E5 原型污染', () => {
    expectRejected(
      wrapRecipe('export default function recipe(props) { const p = ({}).__proto__; return (<Group />); }'),
      CLAY_CODES.propertyForbidden,
    );
    expectRejected(
      wrapRecipe('export default function recipe(props) { const d = Object.defineProperty; return (<Group />); }'),
      CLAY_CODES.identifierForbidden,
    );
  });
  it('E7 eval/new Function', () => {
    expectRejected(wrapRecipe("export default function recipe(props) { const v = eval('1'); return (<Group />); }"), CLAY_CODES.identifierForbidden);
    expectRejected(wrapRecipe('export default function recipe(props) { const v = new Function(); return (<Group />); }'), CLAY_CODES.identifierForbidden);
  });
  it('E8 死循环（for/while）', () => {
    expectRejected(
      wrapRecipe('export default function recipe(props) { for (;;) { const a = 1; } return (<Group />); }'),
      CLAY_CODES.useForbidden,
    );
    expectRejected(
      wrapRecipe('export default function recipe(props) { while (true) { const a = 1; } return (<Group />); }'),
      CLAY_CODES.useForbidden,
    );
  });
  it('E9 递归', () => {
    expectRejected(wrapRecipe('export default function recipe(props) { return recipe(props); }'), CLAY_CODES.recursionForbidden);
  });
  it('E11 不可序列化返回值（Date）', () => {
    expectRejected(wrapRecipe('export default function recipe(props) { const d = new Date(); return (<Group />); }'), CLAY_CODES.identifierForbidden);
  });
  it('E12 网络/DOM 全局', () => {
    expectRejected(wrapRecipe('export default function recipe(props) { const f = fetch; return (<Group />); }'), CLAY_CODES.identifierForbidden);
    expectRejected(wrapRecipe('export default function recipe(props) { const d = document; return (<Group />); }'), CLAY_CODES.identifierForbidden);
  });
  it('E14 超大 source/非法字符', () => {
    expectRejected('x'.repeat(60_000), CLAY_CODES.sourceTooLarge);
    expectRejected('\u0001', CLAY_CODES.sourceInvalidCharset);
  });
  it('E15 JSX 文本/字符串注入', () => {
    expectRejected(wrapRecipe('export default function recipe(props) { return (<Group>{"<script>"}</Group>); }'), CLAY_CODES.jsxTextForbidden);
  });
  it('E16 依赖注入（非 kit import）', () => {
    expectRejected(sourceWithImport("import { Box } from 'evil';"), CLAY_CODES.importForbidden);
  });
});

describe('深层沙箱隔离（context realm / codeGeneration）', () => {
  const kitSource = resolveKitRuntimeSource().source;
  const propsJson = JSON.stringify({ color: '#d8c7b2', size: [20, 20, 20], seed: 1 });

  it('宿主机对象未注入：process/require 语义与 context 隔离', async () => {
    const js = [
      'module.exports.default = function (props) {',
      '  if (typeof process !== "undefined") { throw new Error("CLAY_EVAL_FAILED: host process 泄漏"); }',
      '  if (typeof window !== "undefined" || typeof document !== "undefined") { throw new Error("CLAY_EVAL_FAILED: DOM 泄漏"); }',
      '  return { kind: "group", children: [] };',
      '};',
    ].join('\n');
    const result = await evaluateInSandbox({ js, propsJson, kitRuntimeSource: kitSource });
    expect(result.ok).toBe(true);
  });

  it('context 内禁止字符串代码生成（constructor.constructor）', async () => {
    const js = [
      'try {',
      '  var escaped = __clayH.constructor.constructor("return 1")();',
      '  module.exports.default = function () { return { kind: "group", children: [], escaped: escaped }; };',
      '} catch (error) {',
      '  throw new Error("CLAY_EVAL_FAILED: " + String(error && error.message ? error.message : error));',
      '}',
    ].join('\n');
    const rejected = await evaluateInSandbox({ js, propsJson, kitRuntimeSource: kitSource });
    expect(rejected.ok).toBe(false);
    expect(rejected.issues[0]?.code).toBe(CLAY_CODES.evalFailed);
  });

  it('this.constructor.constructor 逃逸被 codeGeneration.strings=false 拒绝', async () => {
    const js = [
      'try {',
      '  var fn = this.constructor.constructor("return process")();',
      '  module.exports.default = function () { return { kind: "group", children: [], fn: String(fn) }; };',
      '} catch (error) {',
      '  throw new Error("CLAY_EVAL_FAILED: " + String(error && error.message ? error.message : error));',
      '}',
    ].join('\n');
    const rejected = await evaluateInSandbox({ js, propsJson, kitRuntimeSource: kitSource });
    expect(rejected.ok).toBe(false);
  });

  it('死循环在 vm 超时被中断（CLAY_EVAL_TIMEOUT）', async () => {
    const js = 'while (true) {}';
    const rejected = await evaluateInSandbox({ js, propsJson, kitRuntimeSource: kitSource, timeoutMs: 300 });
    expect(rejected.ok).toBe(false);
    expect(rejected.issues[0]?.code).toBe(CLAY_CODES.evalTimeout);
  }, 15_000);

  it('调用方取消信号杀死沙箱子进程组并返回失败（不挂起）', async () => {
    const controller = new AbortController();
    controller.abort();
    const rejected = await evaluateInSandbox({
      js: 'module.exports.default = function () { return { kind: "group", children: [] }; };',
      propsJson,
      kitRuntimeSource: kitSource,
      signal: controller.signal,
    });
    expect(rejected.ok).toBe(false);
    expect(rejected.issues[0]?.code).toBe(CLAY_CODES.evalTimeout);
  }, 15_000);

  it('kit 运行时来自包产物且包含沙箱契约标记（无编译器内嵌回退）', () => {
    const runtime = resolveKitRuntimeSource();
    expect(runtime.path).toMatch(/clay-kit[\\/]dist[\\/]runtime\.cjs$/u);
    for (const marker of ['__clayKit', '__clayKitVersion', '__clayH', '__clayFrag']) {
      expect(runtime.source).toContain(marker);
    }
  });
});

describe('合法源码经沙箱求值', () => {
  it('完整管线可编译合法配方（kit 组件 → IR → 门禁）', async () => {
    const { compile } = await import('./compile.js');
    const { VALID_BOX_SOURCE } = await import('./__fixtures__/sources.js');
    const result = await compile({ source: VALID_BOX_SOURCE, runCount: 1 });
    expect(result.stage).toBe('done');
    expect(result.ok).toBe(true);
    expect(result.ir?.root.kind).toBe('group');
    const children = result.ir?.root.kind === 'group' ? result.ir.root.children : [];
    expect(children.length).toBe(3);
    expect(result.paletteRemap !== undefined && result.paletteRemap.length > 0).toBe(true);
  }, 30_000);
});