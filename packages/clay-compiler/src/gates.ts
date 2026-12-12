/**
 * S9：IR 硬门禁（预算 / 三轴尺寸 / 几何有效性）。
 *
 * 职责：只做可计算的技术门禁——节点/深度/部件/三角面预算、包围盒有效性与 `props.size`
 * 三轴容差；输出带稳定 code/path/meta 的结构化 issue。
 *
 * 边界：不做形状身份、cue、类别、部件数下限、颜色纪律、正面记号、接触连通等语义或风格判断；
 * 这些属于视觉自检与用户确认，编译器不据此路由骨架或拒绝内容。预算只限制表达规模。
 *
 * 依赖方向：只依赖 `measure` 与 `types` 的预算常量；不依赖沙箱、渲染或内容库。
 *
 * 关键不变量：三轴独立检查（一个轴通过不掩盖另一个轴的偏差）；失败不自动缩放；
 * 同一 code+path 只保留首条 issue。
 */
import { CLAY_CODES, errorIssue } from './errors.js';
import type { SceneMeasurement } from './measure.js';
import type { ClayIssue, Vec3 } from './types.js';
import { CLAY_LIMITS } from './types.js';

/** 门禁输入。 */
export interface GateInput {
  readonly measurement: SceneMeasurement;
  /** 模型目标尺寸（cm）；缺省时跳过尺寸门禁。 */
  readonly targetSize?: readonly [number, number, number];
}

/** 门禁输出。 */
export interface GateResult {
  readonly ok: boolean;
  readonly issues: readonly ClayIssue[];
}

/** 检查预算、包围盒与三角形数。 */
function checkBudgetAndGeometry(input: GateInput, issues: ClayIssue[]): void {
  const { measurement, targetSize } = input;
  if (measurement.nodes > CLAY_LIMITS.maxNodes) {
    issues.push(
      errorIssue(CLAY_CODES.budgetNodes, 'root', `节点数 ${measurement.nodes} 超过 ${CLAY_LIMITS.maxNodes}`, {
        hint: '合并 group、减少部件嵌套',
        meta: { actual: measurement.nodes, limit: CLAY_LIMITS.maxNodes },
      }),
    );
  }
  if (measurement.depth > CLAY_LIMITS.maxDepth) {
    issues.push(
      errorIssue(CLAY_CODES.budgetDepth, 'root', `IR 深度 ${measurement.depth} 超过 ${CLAY_LIMITS.maxDepth}`, {
        meta: { actual: measurement.depth, limit: CLAY_LIMITS.maxDepth },
      }),
    );
  }
  const partCount = measurement.parts.length;
  if (partCount > CLAY_LIMITS.maxParts) {
    issues.push(
      errorIssue(CLAY_CODES.budgetParts, 'root', `部件数 ${partCount} 超过 ${CLAY_LIMITS.maxParts}`, {
        hint: '合并同类细节，保留剪影关键件',
        meta: { actual: partCount, limit: CLAY_LIMITS.maxParts },
      }),
    );
  }
  if (measurement.triangles > CLAY_LIMITS.maxTriangles) {
    issues.push(
      errorIssue(
        CLAY_CODES.budgetTriangles,
        'root',
        `估算三角面 ${measurement.triangles} 超过 ${CLAY_LIMITS.maxTriangles}`,
        {
          hint: '降低 segments/smoothness，或用 Box 替代高分段回转体',
          meta: { actual: measurement.triangles, limit: CLAY_LIMITS.maxTriangles },
        },
      ),
    );
  }
  const bbox = measurement.bbox;
  const size: Vec3 = [bbox.max[0] - bbox.min[0], bbox.max[1] - bbox.min[1], bbox.max[2] - bbox.min[2]];
  if (!(size[0] > 0 && size[1] > 0 && size[2] > 0)) {
    issues.push(
      errorIssue(CLAY_CODES.geometryInvalid, 'root', `包围盒为空（${size.join('×')}）`, {
        meta: { size: size.join(',') },
      }),
    );
    return;
  }
  // 目标尺寸本身在输入阶段已校验；这里只确认退化目标不会产生除零。
  if (targetSize !== undefined && targetSize.some((axis) => !(axis > 0))) {
    issues.push(errorIssue(CLAY_CODES.sizeDeviation, 'size', '目标尺寸必须为三个正数（cm）'));
  }
}

/** 三轴尺寸门禁：`delta <= absoluteTolerance + relativeTolerance * target`。 */
function checkSize(input: GateInput, issues: ClayIssue[]): void {
  const targetSize = input.targetSize;
  if (targetSize === undefined) {
    return;
  }
  const bbox = input.measurement.bbox;
  const actual: Vec3 = [bbox.max[0] - bbox.min[0], bbox.max[1] - bbox.min[1], bbox.max[2] - bbox.min[2]];
  for (let axis = 0; axis < 3; axis += 1) {
    const axisName = axis === 0 ? 'x' : axis === 1 ? 'y' : 'z';
    const target = targetSize[axis] as number;
    if (!(target > 0)) {
      continue;
    }
    const measured = actual[axis] as number;
    const delta = Math.abs(measured - target);
    const tolerance = CLAY_LIMITS.sizeAbsoluteToleranceCm + CLAY_LIMITS.sizeRelativeTolerance * target;
    if (delta <= tolerance) {
      continue;
    }
    issues.push(
      errorIssue(
        CLAY_CODES.sizeDeviation,
        `root.bbox.size[${axis}]`,
        `包围盒 ${axisName} 轴 ${measured.toFixed(3)}cm 与目标 ${target.toFixed(3)}cm 偏差 ${delta.toFixed(3)}cm，超过容差 ${tolerance.toFixed(3)}cm（绝对 ${CLAY_LIMITS.sizeAbsoluteToleranceCm}cm + 相对 ${CLAY_LIMITS.sizeRelativeTolerance}×目标）`,
        {
          hint: '按 props.size 派生部件比例；编译器不自动缩放，也不在渲染期拉伸掩盖',
          meta: { axis: axisName, actual: Number(measured.toFixed(4)), target, delta: Number(delta.toFixed(4)), tolerance: Number(tolerance.toFixed(4)) },
        },
      ),
    );
  }
}

/**
 * 运行 IR 硬门禁。
 *
 * @param input 测量结果与可选目标尺寸（cm）。
 * @returns 门禁结果（任一 error 则 ok=false）。
 */
export function runGates(input: GateInput): GateResult {
  const issues: ClayIssue[] = [];
  checkBudgetAndGeometry(input, issues);
  checkSize(input, issues);
  const seen = new Set<string>();
  const deduped = issues.filter((entry) => {
    const key = `${entry.code}\u0000${entry.path}`;
    if (seen.has(key)) {
      return false;
    }
    seen.add(key);
    return true;
  });
  return { ok: deduped.every((entry) => entry.severity !== 'error'), issues: deduped };
}
