/**
 * S5：固定 JSX 转换（TSX → 经典 JS，jsxFactory=`__clayH`）。
 *
 * 职责：把已通过白名单的 TSX 转换为可在 `node:vm` 中执行的经典脚本：
 * JSX → `__clayH(Component, props)` 调用、ESM import → CommonJS `require('@guiwei/clay-kit')`、
 * Fragment → `__clayFrag`；不注入任何宿主能力，不执行代码。
 *
 * 约束：编译选项固定（target ES2022 / module CommonJS / isolatedModules / jsx React），
 * 任何编译诊断都视为 `CLAY_TRANSPILE_FAILED`（fail-closed）；转换结果只交给沙箱子进程。
 */
import ts from 'typescript';

import { errorIssue, CLAY_CODES } from './errors.js';
import type { ClayIssue } from './types.js';

/** JSX 工厂名（与沙箱 kit 运行时契约一致）。 */
export const CLAY_JSX_FACTORY = '__clayH' as const;

/** Fragment 工厂名。 */
export const CLAY_JSX_FRAGMENT_FACTORY = '__clayFrag' as const;

/** 转换结果。 */
export interface TranspileResult {
  readonly ok: boolean;
  readonly js: string;
  readonly issues: readonly ClayIssue[];
}

/** 固定的编译器选项（不随调用方变化，保证确定性）。 */
const FIXED_COMPILER_OPTIONS: ts.CompilerOptions = Object.freeze({
  jsx: ts.JsxEmit.React,
  jsxFactory: CLAY_JSX_FACTORY,
  jsxFragmentFactory: CLAY_JSX_FRAGMENT_FACTORY,
  target: ts.ScriptTarget.ES2022,
  module: ts.ModuleKind.CommonJS,
  esModuleInterop: true,
  isolatedModules: true,
  removeComments: false,
  newLine: ts.NewLineKind.LineFeed,
  sourceMap: false,
  declaration: false,
});

/**
 * 把 TSX 源码转换为经典 JS 脚本。
 *
 * @param source 已通过前置检查的规范化 source。
 * @returns 转换后的 JS 与诊断（诊断非空即失败）。
 */
export function transpileSource(source: string): TranspileResult {
  const output = ts.transpileModule(source, {
    compilerOptions: FIXED_COMPILER_OPTIONS,
    fileName: 'recipe.tsx',
    reportDiagnostics: true,
  });
  const issues: ClayIssue[] = [];
  for (const diagnostic of output.diagnostics ?? []) {
    const position =
      diagnostic.file === undefined || diagnostic.start === undefined
        ? null
        : diagnostic.file.getLineAndCharacterOfPosition(diagnostic.start);
    issues.push(
      errorIssue(
        CLAY_CODES.transpileFailed,
        position === null ? '$' : `L${position.line + 1}:C${position.character + 1}`,
        `TSX 转换失败：${ts.flattenDiagnosticMessageText(diagnostic.messageText, ' ')}`,
      ),
    );
  }
  return { ok: issues.length === 0, js: output.outputText, issues };
}
