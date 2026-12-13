/**
 * Clay 五工具实现：docs/source 读、compile、render、source.submit。
 *
 * 职责：把工具参数收敛为端口调用，维护 Run 内编译缓存，强制输出契约、超时、取消与错误分类；
 * 工具只经端口访问编译/渲染/工作区，不直连数据库、网络或模型。
 *
 * 约束：
 * - 工具名/说明/输入输出 schema/副作用/超时唯一来源是 `tool-schemas.ts`；
 * - 全部工具串行执行；超时通过 AbortController 协作取消，并清理定时器；
 * - 编译失败返回 `ok=false` + issues（不抛异常）；身份冲突/超时/取消抛 {@link ClayAuthoringError}；
 * - Source 身份统一使用 `normalizeSource` 后的 canonical 哈希；编译器口径检查先于工作区写入；
 * - `clay.compile`/`clay.render` 的结果只进入 Run 内派生缓存与工作区，不写业务表。
 *
 * 依赖方向：`tools.ts` → `ports.ts`/`workspace.ts`/`docs.ts`/`tool-schemas.ts`；不反向依赖运行流程。
 *
 * 权威设计：`docs/architecture/implementation/model-harness.md` §4。
 */
import type { JsonValue, LlmToolDeclaration } from '@guiwei/harness';

import type { AppLogger } from '../../../observability/logger.js';

import {
  CLAY_DOC_SECTION_KEYS,
  readClayDocs,
  type ClayDocSectionKey,
} from './docs.js';
import { ClayAuthoringError } from './errors.js';
import {
  CLAY_AUTHORING_VIEWS,
  type ClayAuthoringView,
  type ClayCompileResult,
  type ClayCompileSuccess,
  type ClayCompilePort,
  type ClayImageIdentity,
  type ClayRenderImage,
  type ClayRenderPort,
} from './ports.js';
import type {
  ClayToolCall,
  ClayToolContext,
  ClayToolExecutionRecord,
  ClayWorkspacePort,
} from './run-types.js';
import {
  CLAY_AUTHOR_TOOL_NAMES,
  CLAY_TOOL_METADATA,
  type ClayAuthorToolMetadata,
  type ClayAuthorToolName,
  type ClayInternalToolName,
} from './tool-schemas.js';
import { computeImageIdentityHash, hashSource } from './workspace.js';

/** 工具依赖。 */
export interface ClayAuthorToolkitDeps {
  /** 编译端口。 */
  readonly compiler: ClayCompilePort;
  /** 渲染端口。 */
  readonly renderer: ClayRenderPort;
  /** 工作区端口。 */
  readonly workspace: ClayWorkspacePort;
  /** 目标三轴尺寸（作者 compile 强制使用，防止模型自选尺寸）。 */
  readonly targetSize: readonly [number, number, number];
  /** 目标主色（作者 compile 强制使用）。 */
  readonly targetColor: string;
  /** 结构化日志（只记 tool/durationMs/ok/round，不记录源码或参数）。 */
  readonly logger?: AppLogger;
}

/** docs.read 输出。 */
export interface ClayDocsReadOutput {
  /** 文档版本。 */
  readonly docsVersion: string;
  /** Kit 版本。 */
  readonly kitVersion: string;
  /** IR 版本。 */
  readonly irVersion: number;
  /** 文档段。 */
  readonly sections: readonly {
    readonly key: ClayDocSectionKey;
    readonly title: string;
    readonly body: string;
  }[];
}

/** source.read 输出。 */
export interface ClaySourceReadOutput {
  /** 当前 Source。 */
  readonly source: string;
  /** 当前 Source 哈希。 */
  readonly sourceHash: string;
  /** 工作区版本。 */
  readonly workspaceVersion: number;
  /** 是否为空工作区。 */
  readonly empty: boolean;
}

/** compile 输出。 */
export interface ClayGeometryCheck {
  /** 目标包围盒（cm）。 */
  readonly target_size: readonly [number, number, number];
  /** 实际包围盒（cm）。 */
  readonly actual_bbox: readonly [number, number, number];
  /** 最低点 Y（cm）。 */
  readonly min_y: number;
  /** 是否落地。 */
  readonly grounded: boolean;
  /** 顶层包围盒近似连通分量中未落地的簇数。 */
  readonly floating_clusters: number;
  /** 只警告不阻断的诊断。 */
  readonly warnings: readonly string[];
}

export interface ClayCompileToolOutput {
  /** 是否通过。 */
  readonly ok: boolean;
  /** 首个失败阶段或 done。 */
  readonly stage: string;
  /** issue（≤20）。 */
  readonly issues: ClayCompileResult['issues'];
  /** issue 总数。 */
  readonly issueCount: number;
  /** 被省略的 issue 数。 */
  readonly omittedIssueCount: number;
  /** Source 哈希（成功时）。 */
  readonly sourceHash?: string;
  /** IR 哈希（成功时）。 */
  readonly irHash?: string;
  /** 统计（成功时）。 */
  readonly stats?: ClayCompileSuccess['stats'];
  /** 版本向量（成功时）。 */
  readonly versions?: ClayCompileSuccess['versions'];
  /** 小 IR 内联（≤32k 字符）。 */
  readonly ir?: unknown;
  /** IR 因体积未内联。 */
  readonly irOmitted?: boolean;
  /** 轻量几何诊断（成功时）。 */
  readonly geometry_check?: ClayGeometryCheck;
}

/** render 输出。 */
export interface ClayRenderToolOutput {
  /** 成功标记。 */
  readonly ok: boolean;
  /** 五视图图片。 */
  readonly images: readonly ClayRenderImage[];
  /** 视图顺序。 */
  readonly views: readonly ClayAuthoringView[];
  /** 五视图身份摘要。 */
  readonly imageIdentityHash: string;
  /** 渲染实现版本。 */
  readonly rendererVersion?: string;
  /** 视图集版本。 */
  readonly viewSetVersion?: string;
  /** 渲染耗时。 */
  readonly renderMs?: number;
  /** 派生键。 */
  readonly derivativeKey?: string;
  /** 实际渲染来源（客户端优先/服务端兜底）。 */
  readonly renderedBy?: 'client' | 'server';
}

/** source.submit 输出。 */
export interface ClaySourceSubmitOutput {
  /** 成功标记。 */
  readonly ok: true;
  /** 新 Source 哈希。 */
  readonly sourceHash: string;
  /** 工作区版本。 */
  readonly workspaceVersion: number;
}

/** 工具 canonical value。 */
export type ClayToolValue =
  | ClayDocsReadOutput
  | ClaySourceReadOutput
  | ClayCompileToolOutput
  | ClayRenderToolOutput
  | ClaySourceSubmitOutput;

/** 工具执行结果。 */
export interface ClayToolExecution {
  /** 工具名。 */
  readonly toolName: ClayInternalToolName;
  /** canonical value。 */
  readonly value: ClayToolValue;
  /** 模型可见 content。 */
  readonly content: string;
  /** 耗时（毫秒）。 */
  readonly durationMs: number;
}

/** 工具超时包装：超时后中止协作信号并清理定时器。 */
async function withToolTimeout<T>(
  toolName: string,
  timeoutMs: number,
  signal: AbortSignal | undefined,
  work: (signal: AbortSignal) => Promise<T>,
): Promise<T> {
  const controller = new AbortController();
  const onOuterAbort = (): void => controller.abort();
  if (signal !== undefined) {
    if (signal.aborted) {
      throw new ClayAuthoringError('canceled', '生成已取消', { retryable: false, details: { tool: toolName } });
    }
    signal.addEventListener('abort', onOuterAbort, { once: true });
  }
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(
        new ClayAuthoringError('timeout', `工具超时：${toolName}`, {
          retryable: true,
          details: { tool: toolName, timeoutMs },
        }),
      );
    }, timeoutMs);
  });
  try {
    return await Promise.race([
      work(controller.signal),
      timeout,
    ]);
  } catch (error: unknown) {
    if (controller.signal.aborted && !(error instanceof ClayAuthoringError)) {
      throw new ClayAuthoringError('canceled', '生成已取消', { retryable: false, details: { tool: toolName } });
    }
    throw error;
  } finally {
    if (timer !== undefined) clearTimeout(timer);
    if (signal !== undefined) signal.removeEventListener('abort', onOuterAbort);
  }
}

/** 读取对象参数。 */
function asRecord(args: unknown): Record<string, unknown> {
  if (typeof args !== 'object' || args === null || Array.isArray(args)) {
    throw new ClayAuthoringError('invalid_arguments', '工具参数必须是对象', { retryable: false });
  }
  return args as Record<string, unknown>;
}

/** 读取可选字符串。 */
function optionalString(args: Record<string, unknown>, key: string, maxLength: number): string | undefined {
  const value = args[key];
  if (value === undefined) return undefined;
  if (typeof value !== 'string' || value.length === 0 || value.length > maxLength) {
    throw new ClayAuthoringError('invalid_arguments', `参数 ${key} 必须是长度 1–${maxLength} 的字符串`, {
      retryable: false,
    });
  }
  return value;
}

/** 读取可选 seed。 */
function optionalSeed(args: Record<string, unknown>): number | undefined {
  const value = args['seed'];
  if (value === undefined) return undefined;
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0 || value > 4_294_967_295) {
    throw new ClayAuthoringError('invalid_arguments', '参数 seed 必须是 0..4294967295 的整数', {
      retryable: false,
    });
  }
  return value;
}

/** 轴排列守卫结果。 */
export interface ClayAxisPermutationGuard {
  /** 稳定错误码。 */
  readonly code: 'CLAY_YAW_ROTATED_90' | 'CLAY_POSE_AXIS_SWAP';
  /** 严重度。 */
  readonly severity: 'warning' | 'error';
  /** 可读说明。 */
  readonly message: string;
  /** 最佳排列（target 轴 i ← actual 轴 perm[i]）。 */
  readonly permutation: readonly [number, number, number];
  /** 最佳归一化误差。 */
  readonly errBest: number;
  /** identity 归一化误差。 */
  readonly errIdentity: number;
}

/** 六种轴排列。 */
const AXIS_PERMUTATIONS: readonly (readonly [number, number, number])[] = [
  [0, 1, 2],
  [0, 2, 1],
  [1, 0, 2],
  [1, 2, 0],
  [2, 0, 1],
  [2, 1, 0],
];

/** 轴排列是否满足可解释的翻转条件（被置换的轴对 max/min 均 ≥1.5）。 */
function isPermutationExplainable(
  target: readonly [number, number, number],
  actual: readonly [number, number, number],
  permutation: readonly [number, number, number],
): boolean {
  for (let i = 0; i < 3; i += 1) {
    const j = permutation[i] as number;
    if (j === i) continue;
    const targetPair = [target[i] as number, target[j] as number];
    const actualPair = [actual[j] as number, actual[i] as number];
    const targetRatio = Math.max(...targetPair) / Math.max(Math.min(...targetPair), 1e-6);
    const actualRatio = Math.max(...actualPair) / Math.max(Math.min(...actualPair), 1e-6);
    if (targetRatio < 1.5 || actualRatio < 1.5) return false;
  }
  return true;
}

/**
 * 判断 actual bbox 是否为 target 的轴排列错误。
 *
 * @param targetSize 目标三轴尺寸（cm）。
 * @param actualBbox 实际包围盒（cm）。
 * @returns 需要提示/阻断的轴排列；无法解释时 null（归比例问题，不误报姿态）。
 */
export function classifyAxisPermutation(
  targetSize: readonly [number, number, number],
  actualBbox: readonly [number, number, number],
): ClayAxisPermutationGuard | null {
  if (
    targetSize.some((value) => !Number.isFinite(value) || value <= 0) ||
    actualBbox.some((value) => !Number.isFinite(value) || value <= 0)
  ) {
    return null;
  }
  const norm = (value: readonly [number, number, number]): [number, number, number] => {
    const total = Math.max(value[0] * value[1] * value[2], 1e-9);
    const mean = Math.cbrt(total);
    return [value[0] / mean, value[1] / mean, value[2] / mean] as [number, number, number];
  };
  const target = norm(targetSize);
  const actual = norm(actualBbox);
  const errorOf = (permutation: readonly [number, number, number]): number =>
    permutation.reduce((sum, actualAxis, targetAxis) => {
      const a = Math.max(actual[actualAxis] ?? 0, 1e-6);
      const t = Math.max(target[targetAxis] ?? 0, 1e-6);
      return sum + Math.abs(Math.log(a / t));
    }, 0);
  const errIdentity = errorOf([0, 1, 2]);
  let best = [0, 1, 2] as readonly [number, number, number];
  let errBest = errIdentity;
  for (const permutation of AXIS_PERMUTATIONS) {
    const err = errorOf(permutation);
    if (err < errBest) {
      errBest = err;
      best = permutation;
    }
  }
  if (
    best[0] === 0 &&
    best[1] === 1 &&
    best[2] === 2
  ) {
    return null;
  }
  if (errBest > 0.5 * errIdentity || errBest > 0.9) return null;
  if (!isPermutationExplainable(targetSize, actualBbox, best)) return null;
  const swapXZ = best[0] === 2 && best[1] === 1 && best[2] === 0;
  if (swapXZ) {
    return {
      code: 'CLAY_YAW_ROTATED_90',
      severity: 'warning',
      message: '实际包围盒与目标仅 X/Z 轴互换：只需绕 Y 轴旋转 90°，不要改平面或厚度。',
      permutation: best,
      errBest,
      errIdentity,
    };
  }
  return {
    code: 'CLAY_POSE_AXIS_SWAP',
    severity: 'error',
    message: '实际包围盒的 Y 轴与目标不一致：姿态/平面/接地错误，先改朝向和接地，再修细节。',
    permutation: best,
    errBest,
    errIdentity,
  };
}

/** 轴对齐包围盒近似（cm；不考虑旋转，只用于 geometry_check 的轻量诊断）。 */
interface ApproxBBox {
  readonly min: readonly [number, number, number];
  readonly max: readonly [number, number, number];
}

/** 读取节点变换的平移/缩放。 */
function nodePlacement(node: Record<string, unknown>): {
  readonly position: readonly [number, number, number];
  readonly scale: readonly [number, number, number];
} {
  const transform = asRecord(node['transform']);
  const readVec = (key: string): readonly [number, number, number] => {
    const value = transform?.[key];
    if (!Array.isArray(value) || value.length !== 3) return [0, 0, 0];
    return [
      typeof value[0] === 'number' ? value[0] : 0,
      typeof value[1] === 'number' ? value[1] : 0,
      typeof value[2] === 'number' ? value[2] : 0,
    ];
  };
  const scale = readVec('scale');
  return { position: readVec('position'), scale: scale[0] === 0 || scale[1] === 0 || scale[2] === 0 ? [1, 1, 1] : scale };
}

/** 估算单个节点（含 group 递归）的轴对齐包围盒。 */
function approxNodeBounds(node: Record<string, unknown>): ApproxBBox | null {
  const kind = typeof node['kind'] === 'string' ? node['kind'] : '';
  const placement = nodePlacement(node);
  const number = (key: string, fallback = 0): number =>
    typeof node[key] === 'number' ? (node[key] as number) : fallback;
  const numberVec = (value: unknown, fallback: number): number => (typeof value === 'number' ? value : fallback);
  const vec = (key: string, fallback: readonly [number, number, number]): readonly [number, number, number] => {
    const value = node[key];
    if (!Array.isArray(value) || value.length !== 3) return fallback;
    return [numberVec(value[0], fallback[0]), numberVec(value[1], fallback[1]), numberVec(value[2], fallback[2])];
  };
  if (kind === 'group') {
    const children = Array.isArray(node['children']) ? node['children'] : [];
    const boxes = children
      .map((child) => asRecord(child))
      .filter((child): child is Record<string, unknown> => child !== null)
      .map(approxNodeBounds)
      .filter((box): box is ApproxBBox => box !== null);
    if (boxes.length === 0) return null;
    const min: [number, number, number] = [
      Math.min(...boxes.map((box) => box.min[0])),
      Math.min(...boxes.map((box) => box.min[1])),
      Math.min(...boxes.map((box) => box.min[2])),
    ];
    const max: [number, number, number] = [
      Math.max(...boxes.map((box) => box.max[0])),
      Math.max(...boxes.map((box) => box.max[1])),
      Math.max(...boxes.map((box) => box.max[2])),
    ];
    return {
      min: [min[0] + placement.position[0], min[1] + placement.position[1], min[2] + placement.position[2]],
      max: [max[0] + placement.position[0], max[1] + placement.position[1], max[2] + placement.position[2]],
    };
  }
  let half: readonly [number, number, number] = [0, 0, 0];
  if (kind === 'box') half = (vec('size', [1, 1, 1]) as [number, number, number]).map((v) => v / 2) as [number, number, number];
  else if (kind === 'cylinder') half = [Math.max(number('radius'), number('radiusTop', number('radius'))), number('height') / 2, Math.max(number('radius'), number('radiusTop', number('radius')))];
  else if (kind === 'sphere') { const r = number('radius', 1); half = [r, r, r]; }
  else if (kind === 'lathe') {
    const points = Array.isArray(node['points']) ? node['points'] : [];
    const radii = points.map((p) => numberVec(Array.isArray(p) ? p[0] : 0, 0));
    const ys = points.map((p) => numberVec(Array.isArray(p) ? p[1] : 0, 0));
    half = [Math.max(0, ...radii), (Math.max(0, ...ys) - Math.min(0, ...ys)) / 2, Math.max(0, ...radii)];
  } else if (kind === 'torus') { const r = number('radius') + number('tube'); half = [r, r, number('tube')]; }
  else if (kind === 'circle') half = [number('radius', 1), number('radius', 1), 0];
  else if (kind === 'plate') {
    const points = Array.isArray(node['points']) ? node['points'] : [];
    const xs = points.map((p) => numberVec(Array.isArray(p) ? p[0] : 0, 0));
    const ys = points.map((p) => numberVec(Array.isArray(p) ? p[1] : 0, 0));
    half = [(Math.max(...xs, 0) - Math.min(...xs, 0)) / 2, (Math.max(...ys, 0) - Math.min(...ys, 0)) / 2, number('thickness') / 2];
  } else if (kind === 'wedge') { const size = vec('size', [1, 1, 1]); half = [size[0] / 2, number('height', 1) / 2, size[2] / 2]; }
  else if (kind === 'capsule') half = [number('radius', 0.1), (number('length') + 2 * number('radius', 0.1)) / 2, number('radius', 0.1)];
  else if (kind === 'tube') half = [number('outerRadius', 0.1), number('height') / 2, number('outerRadius', 0.1)];
  else if (kind === 'cable') {
    const points = Array.isArray(node['points']) ? node['points'] : [];
    const axes = [0, 1, 2].map((axis) => points.map((p) => numberVec(Array.isArray(p) ? p[axis] : 0, 0)));
    const r = number('radius', 0) + 0.01;
    half = axes.map((values) => (Math.max(...values, 0) - Math.min(...values, 0)) / 2 + r) as [number, number, number];
  } else if (kind === 'strap') {
    const points = Array.isArray(node['points']) ? node['points'] : [];
    const axes = [0, 1, 2].map((axis) => points.map((p) => numberVec(Array.isArray(p) ? p[axis] : 0, 0)));
    half = axes.map((values, axis) => (Math.max(...values, 0) - Math.min(...values, 0)) / 2 + number('width', 0) / 2 + (axis === 1 ? number('thickness', 0) / 2 : 0)) as [number, number, number];
  } else if (kind === 'frame') half = [number('width', 1) / 2, number('height', 1) / 2, number('depth', 0.1) / 2];
  else if (kind === 'coil') half = [number('radius', 1) + number('wireRadius', 0.1), number('turns', 1) * number('pitch', 0.1) / 2, number('radius', 1) + number('wireRadius', 0.1)];
  else return null;
  half = [half[0] * Math.abs(placement.scale[0]), half[1] * Math.abs(placement.scale[1]), half[2] * Math.abs(placement.scale[2])];
  return {
    min: [placement.position[0] - half[0], placement.position[1] - half[1], placement.position[2] - half[2]],
    max: [placement.position[0] + half[0], placement.position[1] + half[1], placement.position[2] + half[2]],
  };
}

/** 顶层节点包围盒的近似连通分量数（未落地簇；只做轻量诊断）。 */
function floatingClusterCount(ir: ClayCompileSuccess['ir']): number {
  const root = asRecord(ir.root);
  if (root === null) return 0;
  const children = Array.isArray(root['children']) ? root['children'] : [];
  const boxes = children
    .map((child) => asRecord(child))
    .filter((child): child is Record<string, unknown> => child !== null)
    .map(approxNodeBounds)
    .filter((box): box is ApproxBBox => box !== null);
  const visited = new Set<number>();
  let count = 0;
  const overlaps = (a: ApproxBBox, b: ApproxBBox): boolean =>
    ([0, 1, 2] as const).every((axis) => a.min[axis] <= b.max[axis] + 0.05 && b.min[axis] <= a.max[axis] + 0.05);
  for (let index = 0; index < boxes.length; index += 1) {
    if (visited.has(index)) continue;
    const stack = [index];
    visited.add(index);
    let componentMinY = Number.POSITIVE_INFINITY;
    while (stack.length > 0) {
      const current = stack.pop() as number;
      componentMinY = Math.min(componentMinY, boxes[current]?.min[1] ?? 0);
      for (let other = 0; other < boxes.length; other += 1) {
        if (visited.has(other)) continue;
        const a = boxes[current];
        const b = boxes[other];
        if (a !== undefined && b !== undefined && overlaps(a, b)) {
          visited.add(other);
          stack.push(other);
        }
      }
    }
    if (componentMinY > 0.05) count += 1;
  }
  return count;
}

/** 把轴排列守卫结果合并进编译工具输出。 */
function applyAxisPermutationGuard(
  output: ClayCompileToolOutput,
  targetSize: readonly [number, number, number],
): ClayCompileToolOutput {
  if (!output.ok || output.stats?.bbox === undefined) return output;
  const guard = classifyAxisPermutation(targetSize, output.stats.bbox.size);
  if (guard === null) return output;
  const geometryCheck = output.geometry_check;
  const warnings = [...(geometryCheck?.warnings ?? []), guard.message];
  if (guard.severity === 'warning') {
    return {
      ...output,
      geometry_check: geometryCheck === undefined ? undefined : { ...geometryCheck, warnings },
    };
  }
  const issue = {
    severity: 'error' as const,
    code: guard.code,
    path: '$',
    message: guard.message,
  };
  const issues = [issue, ...output.issues].slice(0, 20);
  return {
    ...output,
    ok: false,
    stage: 'gates',
    issues,
    issueCount: output.issueCount + 1,
    omittedIssueCount: Math.max(0, output.omittedIssueCount + 1 + issues.length - 20),
    geometry_check: geometryCheck === undefined ? undefined : { ...geometryCheck, warnings },
  };
}

/** 编译输出归一（成功/失败共用）。 */
function compileOutput(
  result: ClayCompileResult,
  targetSize: readonly [number, number, number],
): ClayCompileToolOutput {
  const issueCount = result.issues.length;
  const shown = result.issues.slice(0, 20);
  if (!result.ok) {
    return {
      ok: false,
      stage: result.stage,
      issues: shown,
      issueCount,
      omittedIssueCount: Math.max(0, issueCount - shown.length),
    };
  }
  const inline = result.irJson.length <= 32_000;
  const bbox = result.stats.bbox;
  const actualBbox = bbox?.size ?? ([0, 0, 0] as const);
  const minY = bbox?.min[1] ?? 0;
  const grounded = Math.abs(minY) <= 0.05;
  const floatingClusters = bbox === undefined ? 0 : floatingClusterCount(result.ir);
  const warnings: string[] = [];
  if (bbox === undefined) warnings.push('bbox 不可用，无法核对实际包围盒');
  if (!grounded) warnings.push(`min_y=${minY.toFixed(3)}cm，主体未落地`);
  if (floatingClusters > 0) warnings.push(`${String(floatingClusters)} 个未落地连通簇`);
  return {
    ok: true,
    stage: result.stage,
    issues: shown,
    issueCount,
    omittedIssueCount: Math.max(0, issueCount - shown.length),
    sourceHash: result.sourceHash,
    irHash: result.irHash,
    stats: result.stats,
    versions: result.versions,
    ...(inline ? { ir: result.ir } : {}),
    irOmitted: !inline,
    geometry_check: {
      target_size: targetSize,
      actual_bbox: actualBbox,
      min_y: minY,
      grounded,
      floating_clusters: floatingClusters,
      warnings,
    },
  };
}

/** 渲染身份构造。 */
function toImageIdentity(result: Awaited<ReturnType<ClayRenderPort['render']>>): ClayImageIdentity {
  const base = {
    images: result.images.map((image) => ({
      view: image.view,
      fileId: image.fileId,
      sha256: image.sha256,
      width: image.width,
      height: image.height,
    })),
    rendererVersion: result.versions?.rendererVersion ?? null,
    viewSetVersion: result.versions?.viewSetVersion ?? null,
    ...(result.renderedBy === undefined ? {} : { renderedBy: result.renderedBy }),
  };
  return { ...base, imageIdentityHash: computeImageIdentityHash(base) };
}

/** 校验渲染回执（五视图、唯一、身份完整）。 */
function assertRenderResult(result: Awaited<ReturnType<ClayRenderPort['render']>>): void {
  if (result.images.length !== CLAY_AUTHORING_VIEWS.length) {
    throw new ClayAuthoringError('output_invalid', '渲染结果必须包含五视图', {
      retryable: true,
      details: { actual: result.images.length },
    });
  }
  const seen = new Set<string>();
  for (const image of result.images) {
    if (!CLAY_AUTHORING_VIEWS.includes(image.view)) {
      throw new ClayAuthoringError('output_invalid', `渲染结果包含未知视图：${String(image.view)}`, {
        retryable: false,
      });
    }
    if (seen.has(image.view)) {
      throw new ClayAuthoringError('output_invalid', `渲染结果视图重复：${image.view}`, { retryable: false });
    }
    seen.add(image.view);
    if (
      typeof image.sha256 !== 'string' ||
      !/^[0-9a-f]{64}$/u.test(image.sha256) ||
      !Number.isInteger(image.width) ||
      image.width <= 0 ||
      !Number.isInteger(image.height) ||
      image.height <= 0
    ) {
      throw new ClayAuthoringError('output_invalid', `渲染结果身份不完整：${image.view}`, {
        retryable: false,
      });
    }
  }
  for (const view of CLAY_AUTHORING_VIEWS) {
    if (!seen.has(view)) {
      throw new ClayAuthoringError('output_invalid', `渲染结果缺少视图：${view}`, { retryable: true });
    }
  }
}

/** 设置编译缓存。 */
interface CompileCache {
  readonly success?: ClayCompileSuccess;
  readonly failure?: ClayCompileResult;
}

/** 工具集。 */
export interface ClayAuthorToolkit {
  /** 作者可见工具元数据（4 个）。 */
  readonly definitions: readonly ClayAuthorToolMetadata[];
  /** 模型可见工具声明（4 个）。 */
  readonly declarations: readonly LlmToolDeclaration[];
  /** 执行一个工具（参数已由模型/调用方提供）。 */
  execute(name: string, args: unknown, context: Omit<ClayToolContext, 'callId'> & { readonly callId?: string }): Promise<ClayToolExecution>;
  /** 按模型工具调用批量串行执行。 */
  executeCalls(
    calls: readonly ClayToolCall[],
    context: Omit<ClayToolContext, 'callId'>,
  ): Promise<readonly ClayToolExecutionRecord[]>;
  /** 读取编译缓存（供运行流程渲染阶段复用；不是工具）。 */
  compiledOf(sourceHash: string): ClayCompileSuccess | null;
}

/**
 * 创建五工具 toolkit。
 *
 * @param deps 编译/渲染/工作区端口。
 * @returns 工具定义、声明与执行入口。
 */
export function createClayAuthorToolkit(deps: ClayAuthorToolkitDeps): ClayAuthorToolkit {
  const cache = new Map<string, CompileCache>();
  const axisBlocked = new Set<string>();

  /** 执行 docs.read。 */
  const docsRead = async (args: Record<string, unknown>): Promise<ClayDocsReadOutput> => {
    const section = args['section'] ?? 'all';
    if (section !== 'all' && !CLAY_DOC_SECTION_KEYS.includes(section as ClayDocSectionKey)) {
      throw new ClayAuthoringError('invalid_arguments', '参数 section 必须是 all/language/components/style/tools', {
        retryable: false,
      });
    }
    return readClayDocs(section as ClayDocSectionKey | 'all');
  };

  /** 执行 source.read。 */
  const sourceRead = async (): Promise<ClaySourceReadOutput> => {
    const snapshot = await deps.workspace.read();
    return {
      source: snapshot.source,
      sourceHash: snapshot.sourceHash,
      workspaceVersion: snapshot.workspaceVersion,
      empty: snapshot.source.length === 0,
    };
  };

  /** 执行 compile。 */
  const compile = async (
    args: Record<string, unknown>,
    context: ClayToolContext,
  ): Promise<ClayCompileToolOutput> => {
    const sourceArg = optionalString(args, 'source', 49_152);
    const hashArg = optionalString(args, 'sourceHash', 64);
    if ((sourceArg === undefined) === (hashArg === undefined)) {
      throw new ClayAuthoringError('invalid_arguments', 'source 与 sourceHash 必须恰好提供一个', {
        retryable: false,
      });
    }
    const snapshot = await deps.workspace.read();
    let source: string;
    if (sourceArg !== undefined) {
      source = sourceArg;
    } else {
      if (hashArg !== snapshot.sourceHash) {
        throw new ClayAuthoringError('source_conflict', 'sourceHash 与当前工作内容不匹配，请重新读取', {
          retryable: false,
          details: { expected: hashArg, actual: snapshot.sourceHash },
        });
      }
      if (snapshot.source.length === 0) {
        throw new ClayAuthoringError('source_not_submitted', '当前工作区为空，请先提交 Source', {
          retryable: false,
        });
      }
      source = snapshot.source;
    }
    const sourceHash = hashSource(source);
    const cached = cache.get(sourceHash);
    if (cached?.success !== undefined) {
      const output = applyAxisPermutationGuard(compileOutput(cached.success, deps.targetSize), deps.targetSize);
      if (output.ok) axisBlocked.delete(sourceHash);
      else if (output.issues.some((issue) => issue.code === 'CLAY_POSE_AXIS_SWAP')) axisBlocked.add(sourceHash);
      return output;
    }
    const result = await deps.compiler.compile({
      source,
      color: deps.targetColor,
      size: deps.targetSize,
      seed: optionalSeed(args),
      ...(context.signal === undefined ? {} : { signal: context.signal }),
    });
    // 身份口径检查必须先于任何工作区写入：编译器与工作区必须使用同一 canonical Source 哈希。
    if (result.ok && result.sourceHash !== sourceHash) {
      throw new ClayAuthoringError('output_invalid', '编译器 sourceHash 与规范化 Source 身份不一致', {
        retryable: false,
        details: { compiler: result.sourceHash, computed: sourceHash },
      });
    }
    if (result.ok) {
      cache.set(sourceHash, { success: result });
      // 只有当前工作 Source 的编译结果才写工作区派生缓存；候选自检不改变工作内容身份。
      if (snapshot.sourceHash === sourceHash && snapshot.compiled?.irHash !== result.irHash) {
        await deps.workspace.saveCompiled({ compiled: result, expectedSourceHash: snapshot.sourceHash });
      }
    } else {
      cache.set(sourceHash, { failure: result });
    }
    const output = applyAxisPermutationGuard(compileOutput(result, deps.targetSize), deps.targetSize);
    if (output.ok) axisBlocked.delete(sourceHash);
    else if (output.issues.some((issue) => issue.code === 'CLAY_POSE_AXIS_SWAP')) axisBlocked.add(sourceHash);
    return output;
  };

  /** 执行 render。 */
  const render = async (args: Record<string, unknown>, context: ClayToolContext): Promise<ClayRenderToolOutput> => {
    const sourceHashArg = optionalString(args, 'sourceHash', 64);
    const irHashArg = optionalString(args, 'irHash', 64);
    if (sourceHashArg === undefined && irHashArg === undefined) {
      throw new ClayAuthoringError('invalid_arguments', 'sourceHash 或 irHash 必须提供一个', {
        retryable: false,
      });
    }
    const snapshot = await deps.workspace.read();
    if (snapshot.sourceHash !== (sourceHashArg ?? snapshot.sourceHash)) {
      throw new ClayAuthoringError('render_identity_mismatch', 'sourceHash 与当前工作内容不匹配', {
        retryable: false,
        details: { expected: sourceHashArg, actual: snapshot.sourceHash },
      });
    }
    const compiled = snapshot.compiled ?? cache.get(snapshot.sourceHash)?.success ?? null;
    if (compiled === null) {
      throw new ClayAuthoringError('compile_required', '渲染前必须先通过 clay.compile', { retryable: false });
    }
    if (irHashArg !== undefined && irHashArg !== compiled.irHash) {
      throw new ClayAuthoringError('render_identity_mismatch', 'irHash 与当前编译结果不匹配', {
        retryable: false,
        details: { expected: irHashArg, actual: compiled.irHash },
      });
    }
    const requestedViews = args['views'];
    if (requestedViews !== undefined) {
      if (
        !Array.isArray(requestedViews) ||
        requestedViews.length !== CLAY_AUTHORING_VIEWS.length ||
        requestedViews.some((view) => !CLAY_AUTHORING_VIEWS.includes(view as ClayAuthoringView))
      ) {
        throw new ClayAuthoringError('invalid_arguments', 'views 必须恰好是五视图', { retryable: false });
      }
    }
    const background = args['background'] === 'transparent' ? 'transparent' : 'opaque';
    const rendered = await deps.renderer.render({
      ir: compiled.ir,
      irHash: compiled.irHash,
      views: [...CLAY_AUTHORING_VIEWS],
      purpose: 'authoring_preview',
      background,
      ...(context.deadlineMs === undefined ? {} : { deadlineMs: context.deadlineMs }),
      ...(context.signal === undefined ? {} : { signal: context.signal }),
    });
    assertRenderResult(rendered);
    const imageIdentity = toImageIdentity(rendered);
    if (snapshot.compiled?.irHash === compiled.irHash) {
      await deps.workspace.saveImageIdentity({ irHash: compiled.irHash, imageIdentity });
    }
    return {
      ok: true,
      images: rendered.images,
      views: [...CLAY_AUTHORING_VIEWS],
      imageIdentityHash: imageIdentity.imageIdentityHash,
      ...(imageIdentity.rendererVersion === null ? {} : { rendererVersion: imageIdentity.rendererVersion }),
      ...(imageIdentity.viewSetVersion === null ? {} : { viewSetVersion: imageIdentity.viewSetVersion }),
      ...(rendered.renderMs === undefined ? {} : { renderMs: rendered.renderMs }),
      ...(rendered.derivativeKey === undefined ? {} : { derivativeKey: rendered.derivativeKey }),
      ...(rendered.renderedBy === undefined ? {} : { renderedBy: rendered.renderedBy }),
    };
  };

  /** 执行 source.submit。 */
  const submit = async (args: Record<string, unknown>): Promise<ClaySourceSubmitOutput> => {
    const source = optionalString(args, 'source', 49_152);
    const expected = optionalString(args, 'expectedSourceHash', 64);
    if (source === undefined || expected === undefined) {
      throw new ClayAuthoringError('invalid_arguments', 'source 与 expectedSourceHash 必填', {
        retryable: false,
      });
    }
    const sourceHash = hashSource(source);
    if (axisBlocked.has(sourceHash)) {
      throw new ClayAuthoringError('CLAY_POSE_AXIS_SWAP', '当前 Source 的 Y 轴姿态未修正，不能提交', {
        retryable: false,
      });
    }
    const result = await deps.workspace.submitSource({ source, expectedSourceHash: expected });
    axisBlocked.delete(result.sourceHash);
    cache.delete(result.sourceHash);
    // 提交后旧身份的编译/图片缓存全部失效，防止复用旧图。
    for (const key of cache.keys()) {
      if (key !== result.sourceHash) cache.delete(key);
    }
    return { ok: true, sourceHash: result.sourceHash, workspaceVersion: result.workspaceVersion };
  };

  const methods: Record<ClayInternalToolName, (args: Record<string, unknown>, context: ClayToolContext) => Promise<ClayToolValue>> = {
    'clay.docs.read': (args) => docsRead(args),
    'clay.source.read': () => sourceRead(),
    'clay.compile': (args, context) => compile(args, context),
    'clay.render': (args, context) => render(args, context),
    'clay.source.submit': (args) => submit(args),
  };

  /** 执行单个工具（含超时/取消/结果渲染）。 */
  const logTool = (
    tool: string,
    durationMs: number,
    ok: boolean,
    context: Pick<ClayToolContext, 'runId' | 'round'>,
  ): void => {
    deps.logger?.info(
      { runId: context.runId, round: context.round, tool, durationMs, ok },
      'clay-author 工具完成',
    );
  };

  const execute: ClayAuthorToolkit['execute'] = async (name, args, context) => {
    const metadata = CLAY_TOOL_METADATA[name as ClayInternalToolName];
    if (metadata === undefined) {
      throw new ClayAuthoringError('invalid_arguments', `工具未授权或不存在：${name}`, { retryable: false });
    }
    const startedAt = Date.now();
    const record = asRecord(args);
    try {
      const value = await withToolTimeout(name, metadata.timeoutMs, context.signal, async (toolSignal) =>
        methods[metadata.name](record, { ...context, callId: context.callId ?? 'unknown', signal: toolSignal }),
      );
      const durationMs = Date.now() - startedAt;
      logTool(metadata.name, durationMs, true, context);
      return {
        toolName: metadata.name,
        value,
        content: renderClayToolContent(metadata.name, value),
        durationMs,
      };
    } catch (error: unknown) {
      logTool(metadata.name, Date.now() - startedAt, false, context);
      throw error;
    }
  };

  /** 批量串行执行模型工具调用（任一失败转换为模型可读错误，不中断后续调用）。 */
  const executeCalls: ClayAuthorToolkit['executeCalls'] = async (calls, context) => {
    const records: ClayToolExecutionRecord[] = [];
    for (const call of calls) {
      const callId = call.id;
      try {
        let parsed: unknown;
        try {
          parsed = JSON.parse(call.argumentsJson) as unknown;
        } catch {
          deps.logger?.info(
            { runId: context.runId, round: context.round, tool: call.name, durationMs: 0, ok: false },
            'clay-author 工具完成',
          );
          throw new ClayAuthoringError('invalid_arguments', '工具参数不是合法 JSON', { retryable: false });
        }
        const result = await execute(call.name, parsed, { ...context, callId });
        records.push({
          toolName: result.toolName,
          callId,
          ok: true,
          content: result.content,
          value: result.value,
          durationMs: result.durationMs,
        });
      } catch (error: unknown) {
        const domain = error instanceof ClayAuthoringError ? error : null;
        records.push({
          toolName: call.name,
          callId,
          ok: false,
          content: JSON.stringify({
            ok: false,
            error: {
              code: domain?.code ?? 'internal',
              message: domain?.message ?? '工具执行失败',
              retryable: domain?.retryable ?? false,
            },
          }),
          errorCode: domain?.code ?? 'internal',
          retryable: domain?.retryable ?? false,
          durationMs: 0,
        });
      }
    }
    return records;
  };

  const definitions = CLAY_AUTHOR_TOOL_NAMES.map((name) => CLAY_TOOL_METADATA[name]);
  const declarations: LlmToolDeclaration[] = definitions.map((definition) => ({
    name: definition.name,
    description: definition.description,
    inputSchema: definition.inputSchema,
  }));

  return {
    definitions,
    declarations,
    execute,
    executeCalls,
    compiledOf: (sourceHash) => cache.get(sourceHash)?.success ?? null,
  };
}

/** 工具结果渲染为模型可见内容（裁剪不伪造；完整 canonical 由检查点/Host 记录）。 */
export function renderClayToolContent(name: ClayInternalToolName, value: ClayToolValue): string {
  switch (name) {
    case 'clay.docs.read': {
      const output = value as ClayDocsReadOutput;
      return JSON.stringify({
        docsVersion: output.docsVersion,
        kitVersion: output.kitVersion,
        irVersion: output.irVersion,
        sections: output.sections.map((section) => ({ key: section.key, title: section.title, body: section.body })),
      });
    }
    case 'clay.source.read':
      return JSON.stringify(value);
    case 'clay.compile': {
      const output = value as ClayCompileToolOutput;
      return JSON.stringify({
        ...output,
        issues: output.issues.slice(0, 10),
        ...(output.ir === undefined ? {} : { ir: '[canonical IR 已省略，按 sourceHash/irHash 引用]' }),
      });
    }
    case 'clay.render':
      return JSON.stringify(value);
    case 'clay.source.submit':
      return JSON.stringify(value);
  }
}

/** 工具名集合（测试/审计用）。 */
export const CLAY_TOOL_NAMES: readonly string[] = [...CLAY_AUTHOR_TOOL_NAMES];

/** 判断工具名是否为唯一允许的 5 个之一。 */
export function isClayAuthorToolName(name: string): name is ClayAuthorToolName {
  return (CLAY_AUTHOR_TOOL_NAMES as readonly string[]).includes(name);
}

/** 导出 canonical `JsonValue` 适配（工具结果进入模型前必须可 JSON 序列化）。 */
export function toJsonValue(value: ClayToolValue): JsonValue {
  return JSON.parse(JSON.stringify(value)) as JsonValue;
}
