/**
 * 编译器编排：S1–S11 全管线。
 *
 * 职责：把 Clay Source 依次经过前置检查 → 解析 → AST 白名单 → 固定 JSX 转换 →
 * 沙箱求值（双跑）→ IR 规范化 → 底部中心归一 → 预算/尺寸门禁 → 哈希/统计/调色 provenance。
 *
 * 失败语义：任何阶段 error 即返回首个失败阶段且不产出 IR；确定性双跑（IR、调色 provenance、
 * 测量）不一致 → `CLAY_DETERMINISM_FAILED`（fail-closed）。
 *
 * 边界：不按物品名称/类别/canonical id/cue 路由骨架，不做模板回退，不内嵌 Kit 运行时；
 * 不写库、不渲染。几何质量判断交给视觉自检与用户确认。
 *
 * 权威设计：`docs/architecture/implementation/clay-model-generator-design.md` §2/§4。
 */
import { normalizeIR, invertShade } from '@guiwei/clay-kit';
import { canonicalJson, normalizeSource, normalizeHexColor, sha256Hex, utf8Bytes, CanonicalJsonError } from './canonical.js';
import { CLAY_CODES, errorIssue, hasError, type ClayErrorCode } from './errors.js';
import { runGates } from './gates.js';
import { ClayKitRuntimeError, resolveKitRuntimeSource } from './kit-runtime.js';
import { lintAst, parseSource, precheckSource } from './lint.js';
import { type SceneMeasurement } from './measure.js';
import { normalizeScene, recenterScene } from './normalize.js';
import { evaluateInSandbox } from './sandbox.js';
import { transpileSource } from './transpile.js';
import {
  CLAY_COMPILER_VERSION,
  CLAY_IR_VERSION,
  CLAY_KIT_VERSION,
  CLAY_LIMITS,
  SANDBOX_VERSION,
  type ClayIssue,
  type ClayNode,
  type ClayScene,
  type ClayStage,
  type ClayVersions,
  type ColorRemapEntry,
  type CompileInput,
  type CompileResult,
  type CompileStats,
  type CompileTimings,
  type SandboxMode,
  type Vec3,
} from './types.js';

/** 版本向量。 */
const VERSIONS: ClayVersions = Object.freeze({
  kitVersion: CLAY_KIT_VERSION,
  irVersion: CLAY_IR_VERSION,
  compilerVersion: CLAY_COMPILER_VERSION,
  sandboxVersion: SANDBOX_VERSION,
});

/** 固定语义色键序（与 IR palette 字段一致）。 */
const SEMANTIC_KEYS = ['paper', 'ink', 'light', 'dark', 'rubber', 'glow'] as const;

/** 空计时。 */
function emptyTimings(): CompileTimings {
  return { precheck: 0, lint: 0, transpile: 0, eval: 0, normalize: 0, gates: 0, determinism: 0, total: 0 };
}

/** 当前高精度时间（毫秒）。 */
function now(): number {
  return performance.now();
}

/** 失败结果构造。 */
function failure(
  stage: ClayStage,
  issues: readonly ClayIssue[],
  timings: CompileTimings,
  extras: {
    readonly sandboxMode?: SandboxMode;
    readonly runs?: number;
    readonly sourceHash?: string;
  } = {},
): CompileResult {
  return {
    ok: false,
    stage,
    issues,
    versions: VERSIONS,
    timings: { ...timings, total: timings.total },
    sandboxMode: extras.sandboxMode ?? 'vm-only',
    runs: extras.runs ?? 0,
    ...(extras.sourceHash === undefined ? {} : { sourceHash: extras.sourceHash }),
  };
}

/**
 * 从规范化 IR 反解调色 provenance。
 *
 * 六种固定语义色与主色 shade 是配方唯一的颜色来源；这里按 IR 实际使用的颜色反解，
 * 避免沙箱旁路记录成为第二套 IR 语义。渲染端据此把编译色精确映射回新主色。
 *
 * @param scene 规范 IR（palette.primary 为编译主色）。
 * @returns 去重且稳定排序的 remap 条目。
 */
export function derivePaletteRemap(scene: ClayScene): ColorRemapEntry[] {
  const colors = new Set<string>();
  const visit = (node: ClayNode): void => {
    if (node.kind === 'group') {
      node.children.forEach(visit);
      return;
    }
    if (node.material !== undefined) {
      colors.add(node.material.color.toLowerCase());
    }
  };
  visit(scene.root);
  const entries: ColorRemapEntry[] = [];
  for (const color of colors) {
    const primaryAmount = invertShade(color, scene.palette.primary);
    if (primaryAmount !== null) {
      entries.push({ compiledColor: color, kind: 'primary', amount: primaryAmount });
      continue;
    }
    let entry: ColorRemapEntry | null = null;
    for (const key of SEMANTIC_KEYS) {
      const base = scene.palette[key];
      if (color === base.toLowerCase()) {
        entry = { compiledColor: color, kind: 'semantic', key };
        break;
      }
      const amount = invertShade(color, base);
      if (amount !== null) {
        entry = { compiledColor: color, kind: 'semantic', key, amount };
        break;
      }
    }
    if (entry !== null) {
      entries.push(entry);
    }
  }
  entries.sort((left, right) => canonicalJson(left).localeCompare(canonicalJson(right)));
  return entries;
}

/** 计算统计。 */
function buildStats(scene: ClayScene, measurement: SceneMeasurement, irBytes: number): CompileStats {
  const bboxSize: Vec3 = [
    measurement.bbox.max[0] - measurement.bbox.min[0],
    measurement.bbox.max[1] - measurement.bbox.min[1],
    measurement.bbox.max[2] - measurement.bbox.min[2],
  ];
  const colors = [...new Set(measurement.parts.map((part) => part.color.toLowerCase()))];
  const levels = new Set(
    colors.map((color) => {
      const channel = (offset: number): number => {
        const srgb = parseInt(color.slice(offset, offset + 2), 16) / 255;
        return srgb <= 0.04045 ? srgb / 12.92 : Math.pow((srgb + 0.055) / 1.055, 2.4);
      };
      return (0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5)).toFixed(3);
    }),
  ).size;
  const solidParts = measurement.parts.filter((part) => part.kind !== 'circle').length;
  const decalParts = measurement.parts.length - solidParts;
  void scene;
  return {
    nodes: measurement.nodes,
    parts: measurement.parts.length,
    triangles: measurement.triangles,
    irBytes,
    bbox: { min: measurement.bbox.min, max: measurement.bbox.max, size: bboxSize },
    colors,
    colorLevels: levels,
    solidParts,
    decalParts,
  };
}

/** 校验编译输入。 */
function validateInput(input: CompileInput): ClayIssue[] {
  const issues: ClayIssue[] = [];
  if (typeof input.source !== 'string') {
    issues.push(errorIssue(CLAY_CODES.inputInvalid, 'source', 'source 必须是字符串'));
  }
  if (input.color !== undefined && normalizeHexColor(input.color) === null) {
    issues.push(errorIssue(CLAY_CODES.inputInvalid, 'color', 'color 必须是 #RRGGBB'));
  }
  if (input.size !== undefined) {
    const size = input.size;
    if (!Array.isArray(size) || size.length !== 3 || size.some((value) => typeof value !== 'number' || !Number.isFinite(value))) {
      issues.push(errorIssue(CLAY_CODES.inputInvalid, 'size', 'size 必须是 3 个有限数字（cm）'));
    } else {
      size.forEach((value, axis) => {
        if (value < CLAY_LIMITS.minSizeCm || value > CLAY_LIMITS.maxSizeCm) {
          issues.push(
            errorIssue(
              CLAY_CODES.inputInvalid,
              `size[${axis}]`,
              `size[${axis}] ${value}cm 超出 ${CLAY_LIMITS.minSizeCm}–${CLAY_LIMITS.maxSizeCm}cm（单位 cm）`,
              { meta: { actual: value, min: CLAY_LIMITS.minSizeCm, max: CLAY_LIMITS.maxSizeCm } },
            ),
          );
        }
      });
    }
  }
  if (input.seed !== undefined && (!Number.isInteger(input.seed) || input.seed < 0)) {
    issues.push(errorIssue(CLAY_CODES.inputInvalid, 'seed', 'seed 必须是非负整数'));
  }
  return issues;
}

/** 一次「求值 + 规范化 + 归一」的执行结果。 */
interface EvalRun {
  readonly ok: boolean;
  readonly scene?: ClayScene;
  readonly measurement?: SceneMeasurement;
  readonly issues: readonly ClayIssue[];
  readonly durationMs: number;
}

/** 执行一次沙箱求值并规范化（确定性双跑复用）。 */
async function runOnce(params: {
  readonly js: string;
  readonly propsJson: string;
  readonly kitRuntimeSource: string;
  readonly requirePermission: boolean;
  readonly signal?: AbortSignal;
}): Promise<EvalRun> {
  const sandbox = await evaluateInSandbox({
    js: params.js,
    propsJson: params.propsJson,
    kitRuntimeSource: params.kitRuntimeSource,
    timeoutMs: CLAY_LIMITS.evalTimeoutMs,
    requirePermission: params.requirePermission,
    ...(params.signal === undefined ? {} : { signal: params.signal }),
  });
  if (!sandbox.ok || sandbox.irJson === undefined) {
    return { ok: false, issues: sandbox.issues, durationMs: sandbox.durationMs };
  }
  let raw: unknown;
  try {
    raw = JSON.parse(sandbox.irJson);
  } catch {
    return {
      ok: false,
      issues: [errorIssue(CLAY_CODES.evalNotSerializable, 'sandbox', 'IR JSON 无法解析')],
      durationMs: sandbox.durationMs,
    };
  }
  const normalized = normalizeScene(raw, CLAY_KIT_VERSION);
  if (!normalized.ok || normalized.scene === null) {
    return { ok: false, issues: normalized.issues, durationMs: sandbox.durationMs };
  }
  const recentered = recenterScene(normalized.scene);
  if (hasError(recentered.issues)) {
    return { ok: false, issues: [...normalized.issues, ...recentered.issues], durationMs: sandbox.durationMs };
  }
  return {
    ok: true,
    scene: recentered.scene,
    measurement: recentered.measurement,
    issues: [...normalized.issues, ...recentered.issues],
    durationMs: sandbox.durationMs,
  };
}

/** 测量身份（确定性对比用）。 */
function measurementIdentity(measurement: SceneMeasurement): string {
  return canonicalJson({
    nodes: measurement.nodes,
    depth: measurement.depth,
    parts: measurement.parts.length,
    triangles: measurement.triangles,
    bbox: measurement.bbox,
  });
}

/**
 * 编译 Clay Source。
 *
 * @param input 源码、颜色/尺寸/seed 与沙箱选项。
 * @returns 编译结果；`ok=false` 时 `stage` 指出首个失败阶段。
 */
export async function compile(input: CompileInput): Promise<CompileResult> {
  const totalStart = now();
  const timings = emptyTimings();
  const inputIssues = validateInput(input);
  if (inputIssues.length > 0) {
    timings.total = now() - totalStart;
    return failure('precheck', inputIssues, timings);
  }
  let kitRuntimeSource: string;
  try {
    kitRuntimeSource = resolveKitRuntimeSource().source;
  } catch (error: unknown) {
    timings.total = now() - totalStart;
    if (error instanceof ClayKitRuntimeError) {
      return failure('precheck', [errorIssue(error.code, 'runtime', error.message)], timings);
    }
    return failure('precheck', [errorIssue(CLAY_CODES.kitRuntimeMissing, 'runtime', String(error))], timings);
  }
  const source = input.source;
  // S1 前置检查
  const precheckStart = now();
  const precheck = precheckSource(source);
  timings.precheck = now() - precheckStart;
  if (!precheck.ok) {
    timings.total = now() - totalStart;
    return failure('precheck', precheck.issues, timings);
  }
  const normalizedSource = normalizeSource(precheck.normalizedSource);
  const sourceHash = sha256Hex(normalizedSource);
  // S2 解析
  const lintStart = now();
  const parsed = parseSource(normalizedSource);
  if (!parsed.ok || parsed.sourceFile === null) {
    timings.lint = now() - lintStart;
    timings.total = now() - totalStart;
    return failure('parse', parsed.issues, timings, { sourceHash });
  }
  // S3+S4 白名单
  const lint = lintAst(parsed.sourceFile, normalizedSource);
  timings.lint = now() - lintStart;
  if (!lint.ok) {
    timings.total = now() - totalStart;
    return failure('lint', lint.issues, timings, { sourceHash });
  }
  // S5 固定 JSX 转换
  const transpileStart = now();
  const transpiled = transpileSource(normalizedSource);
  timings.transpile = now() - transpileStart;
  if (!transpiled.ok) {
    timings.total = now() - totalStart;
    return failure('transpile', transpiled.issues, timings, { sourceHash });
  }
  const propsJson = JSON.stringify({
    color: normalizeHexColor(input.color) ?? '#d8c7b2',
    size: input.size ?? [20, 20, 20],
    seed: input.seed ?? 1,
  });
  const requirePermission = input.requireSandboxPermission === true;
  // S6+S7+S8 第一跑
  const first = await runOnce({
    js: transpiled.js,
    propsJson,
    kitRuntimeSource,
    requirePermission,
    ...(input.signal === undefined ? {} : { signal: input.signal }),
  });
  timings.eval = first.durationMs;
  const sandboxMode: SandboxMode = requirePermission ? 'permission' : 'vm-only';
  if (!first.ok || first.scene === undefined || first.measurement === undefined) {
    timings.total = now() - totalStart;
    return failure('eval', first.issues, timings, { sandboxMode, runs: 1, sourceHash });
  }
  // S9 硬门禁（预算/三轴尺寸/几何有效性）
  const gatesStart = now();
  const gateResult = runGates({
    measurement: first.measurement,
    ...(input.size === undefined ? {} : { targetSize: input.size }),
  });
  const mergedIssues: ClayIssue[] = [...first.issues.filter((entry) => entry.severity !== 'error'), ...gateResult.issues];
  timings.gates = now() - gatesStart;
  if (!gateResult.ok) {
    timings.total = now() - totalStart;
    return failure('gates', mergedIssues, timings, { sandboxMode, runs: 1, sourceHash });
  }
  // S10 哈希与统计：先按 kit 权威规范化补默认值（transform/material 等），
  // 保证 compiler irHash == @guiwei/clay-kit#hashIR，客户端/renderer/库清单一致。
  let irJson: string;
  let canonicalIr: ClayScene;
  try {
    canonicalIr = normalizeIR(first.scene as unknown) as ClayScene;
    irJson = canonicalJson(canonicalIr);
  } catch (error: unknown) {
    const code: ClayErrorCode = CLAY_CODES.serializeFailed;
    const message = error instanceof CanonicalJsonError ? error.message : String(error);
    timings.total = now() - totalStart;
    return failure('normalize', [errorIssue(code, '$', `IR 序列化失败：${message}`)], timings, {
      sandboxMode,
      runs: 1,
      sourceHash,
    });
  }
  const irBytes = utf8Bytes(irJson);
  if (irBytes > CLAY_LIMITS.maxIrBytes) {
    timings.total = now() - totalStart;
    return failure(
      'normalize',
      [errorIssue(CLAY_CODES.irTooLarge, '$', `IR ${irBytes} 字节超过 ${CLAY_LIMITS.maxIrBytes}`, {
        meta: { actual: irBytes, limit: CLAY_LIMITS.maxIrBytes },
      })],
      timings,
      { sandboxMode, runs: 1, sourceHash },
    );
  }
  const irHash = sha256Hex(irJson);
  const stats = buildStats(canonicalIr, first.measurement, irBytes);
  const paletteRemap = derivePaletteRemap(canonicalIr);
  // S11 双跑确定性（IR + provenance + 测量）
  const runs = input.runCount ?? CLAY_LIMITS.determinismRuns;
  timings.normalize = 0;
  if (runs > 1) {
    const determinismStart = now();
    const second = await runOnce({
      js: transpiled.js,
      propsJson,
      kitRuntimeSource,
      requirePermission,
      ...(input.signal === undefined ? {} : { signal: input.signal }),
    });
    timings.determinism = now() - determinismStart;
    if (!second.ok || second.scene === undefined || second.measurement === undefined) {
      timings.total = now() - totalStart;
      return failure('determinism', second.issues, timings, { sandboxMode, runs: 2, sourceHash });
    }
    const secondCanonical = normalizeIR(second.scene as unknown) as ClayScene;
    const secondJson = canonicalJson(secondCanonical);
    const secondRemap = canonicalJson(derivePaletteRemap(secondCanonical));
    const firstRemap = canonicalJson(paletteRemap);
    const firstMeasurement = measurementIdentity(first.measurement);
    const secondMeasurement = measurementIdentity(second.measurement);
    if (secondJson !== irJson || secondRemap !== firstRemap || secondMeasurement !== firstMeasurement) {
      timings.total = now() - totalStart;
      return failure(
        'determinism',
        [
          errorIssue(CLAY_CODES.determinismFailed, 'root', '同一 Source/输入双跑 IR、调色 provenance 或测量不一致（配方含隐式状态）', {
            hint: '移除对时间/随机/外部状态的依赖；变化必须用 props.seed 派生',
            meta: {
              irEqual: secondJson === irJson,
              remapEqual: secondRemap === firstRemap,
              measurementEqual: secondMeasurement === firstMeasurement,
            },
          }),
        ],
        timings,
        { sandboxMode, runs: 2, sourceHash },
      );
    }
  }
  timings.total = now() - totalStart;
  return {
    ok: true,
    stage: 'done',
    issues: mergedIssues,
    ir: canonicalIr,
    irJson,
    sourceHash,
    irHash,
    paletteRemap,
    stats,
    versions: VERSIONS,
    timings,
    sandboxMode,
    runs,
  };
}
