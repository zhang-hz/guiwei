/**
 * `@guiwei/clay-compiler` 包入口。
 *
 * 对外只暴露「编译器端口」与可独立测试的纯函数/常量：
 * - `compile()`：完整 S1–S11 管线（工具/管线唯一入口）；
 * - `lintAst()/normalizeScene()/runGates()/measureScene()`：可组合的中间阶段（测试与诊断用）；
 * - `evaluateInSandbox()`：沙箱端口（测试逃逸/超时用，业务代码不直接调用）；
 * - `canonicalJson()/sha256Hex()/normalizeSource()`：hashes 唯一实现（与 04 章一致）。
 *
 * 不导出：沙箱子进程内部入口（`sandbox-child.ts`）；Kit 运行时只从 `@guiwei/clay-kit` 产物读取。
 */
export * from './types.js';
export * from './errors.js';

export {
  canonicalJson,
  normalizeSource,
  sha256Hex,
  quantize4,
  utf8Bytes,
  normalizeHexColor,
  CanonicalJsonError,
} from './canonical.js';

export { lintAst, parseSource, precheckSource, type LintResult, type ParseResult, type PrecheckResult } from './lint.js';

export { transpileSource, CLAY_JSX_FACTORY, CLAY_JSX_FRAGMENT_FACTORY, type TranspileResult } from './transpile.js';

export { resolveKitRuntimeSource, ClayKitRuntimeError, type KitRuntimeResolution } from './kit-runtime.js';

export {
  evaluateInSandbox,
  isPermissionFlagSupported,
  type SandboxEvaluateInput,
  type SandboxEvaluateResult,
} from './sandbox.js';

export { measureScene, estimateTriangles, localAabbOf, aabbDistance, type PartMeasure, type SceneMeasurement } from './measure.js';

export { normalizeScene, recenterScene, type NormalizeResult, type RecenterResult } from './normalize.js';

export { runGates, type GateInput, type GateResult } from './gates.js';

export { compile } from './compile.js';
