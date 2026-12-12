/**
 * 生产编译端口：把 `@guiwei/clay-compiler` 的编译结果适配为后端 `ClayCompilePort`。
 *
 * 边界：
 * - 本文件是 backend 与编译器之间唯一的适配层；service 不直接依赖编译器包；
 * - 版本期望不一致、编译失败、编译器崩溃全部 fail-closed 返回结构化失败，不抛半成品；
 * - 编译器在子进程中执行受限 TSX，主进程只做类型映射与结果复核。
 */
import {
  CLAY_COMPILER_VERSION,
  CLAY_IR_VERSION,
  CLAY_KIT_VERSION,
  SANDBOX_VERSION,
  compile as compileClaySource,
} from '@guiwei/clay-compiler';
import type { CompileResult as ClayCompilerResult } from '@guiwei/clay-compiler';

import type {
  ClayCompileOutcome,
  ClayCompilePayload,
  ClayCompilePort,
  ClayCompilerInput,
  ClayCompilerIssue,
} from './types.js';

/** 编译器实际版本向量（用于 revision 落库与期望校验）。 */
export const CLAY_COMPILER_EXPECTED_VERSIONS = Object.freeze({
  kitVersion: CLAY_KIT_VERSION,
  irVersion: CLAY_IR_VERSION,
  compilerVersion: CLAY_COMPILER_VERSION,
  sandboxVersion: SANDBOX_VERSION,
});

/** 编译器阶段 → 后端阶段（precheck 归入 lint）。 */
function mapStage(stage: ClayCompilerResult['stage']): 'lint' | 'eval' | 'normalize' | 'guards' {
  switch (stage) {
    case 'precheck':
    case 'lint':
      return 'lint';
    case 'eval':
      return 'eval';
    case 'normalize':
      return 'normalize';
    default:
      return 'guards';
  }
}

/** 编译器 issue → 后端 issue。 */
function mapIssue(issue: ClayCompilerResult['issues'][number]): ClayCompilerIssue {
  return {
    code: issue.code,
    path: issue.path,
    message: issue.message,
    severity: issue.severity === 'info' ? 'warning' : issue.severity,
    ...(issue.hint === undefined ? {} : { hint: issue.hint }),
  };
}

/** 返回失败（不抛异常）。 */
function failure(stage: 'lint' | 'eval' | 'normalize' | 'guards', issues: ClayCompilerIssue[]): ClayCompileOutcome {
  return { ok: false, stage, issues };
}

/**
 * 创建生产编译端口。
 *
 * @returns 编译端口（可注入 revision-service 或 authoring 组合根）。
 */
export function createClayCompilerPort(): ClayCompilePort {
  return {
    version: CLAY_COMPILER_VERSION,
    async compile(input: ClayCompilerInput): Promise<ClayCompileOutcome> {
      let result: ClayCompilerResult;
      try {
        result = await compileClaySource({
          source: input.source,
          color: input.color,
          size: input.dimsCm,
          seed: input.seed,
          ...(input.signal === undefined ? {} : { signal: input.signal }),
        });
      } catch (error) {
        return failure('eval', [
          {
            code: 'CLAY_COMPILER_CRASHED',
            path: '$',
            message: error instanceof Error ? error.message : String(error),
            severity: 'error',
          },
        ]);
      }
      if (!result.ok) {
        return failure(mapStage(result.stage), result.issues.map(mapIssue));
      }
      // 版本期望校验（仅调用方显式提供时）：任何一项不一致都视为构建环境混用，拒绝写入。
      const expected = input.expected;
      const actual = result.versions;
      if (expected !== undefined) {
        const mismatches: string[] = [];
        if (expected.kitVersion !== actual.kitVersion) mismatches.push(`kit ${actual.kitVersion}`);
        if (expected.irVersion !== actual.irVersion) mismatches.push(`ir ${String(actual.irVersion)}`);
        if (expected.compilerVersion !== actual.compilerVersion) mismatches.push(`compiler ${actual.compilerVersion}`);
        if (expected.sandboxVersion !== actual.sandboxVersion) mismatches.push(`sandbox ${actual.sandboxVersion}`);
        if (mismatches.length > 0) {
          return failure('guards', [
            {
              code: 'CLAY_VERSION_MISMATCH',
              path: '$',
              message: `编译器版本与期望不一致：${mismatches.join('、')}`,
              severity: 'error',
            },
          ]);
        }
      }
      if (
        result.ir === undefined ||
        result.irJson === undefined ||
        result.irHash === undefined ||
        result.sourceHash === undefined ||
        result.stats === undefined
      ) {
        return failure('guards', [
          {
            code: 'CLAY_COMPILER_CRASHED',
            path: '$',
            message: '编译成功但缺少 IR/hash/stats 契约字段',
            severity: 'error',
          },
        ]);
      }
      const payload: ClayCompilePayload = {
        source: input.source,
        sourceHash: result.sourceHash,
        ir: result.ir as unknown as ClayCompilePayload['ir'],
        irHash: result.irHash,
        paletteRemap: (result.paletteRemap ?? []) as unknown as ClayCompilePayload['paletteRemap'],
        stats: {
          nodes: result.stats.nodes,
          parts: result.stats.parts,
          triangles: result.stats.triangles,
          irBytes: result.stats.irBytes,
        },
        compileColor: input.color,
        compileDimsCm: input.dimsCm,
        versions: {
          kitVersion: actual.kitVersion,
          clayIrVersion: actual.irVersion,
          compilerVersion: actual.compilerVersion,
          sandboxVersion: actual.sandboxVersion,
          qualityProfile: 'standard',
        },
      };
      return { ok: true, result: payload };
    },
  };
}
