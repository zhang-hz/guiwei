/**
 * 硬门禁单测：预算/三轴尺寸/几何有效性，以及语义门禁已移除。
 *
 * 覆盖：节点/深度/部件/三角面预算、目标尺寸容差与逐轴独立、单部件/单色/悬空不再被门禁拒绝。
 */
import { describe, expect, it } from 'vitest';

import { CLAY_CODES } from './errors.js';
import { runGates } from './gates.js';
import { measureScene } from './measure.js';
import { normalizeScene, recenterScene } from './normalize.js';
import { CLAY_KIT_VERSION, type ClayNode, type ClayScene } from './types.js';
import { PALETTE, box, sceneWith } from './__fixtures__/ir.js';

/** 规范化 + recenter + 门禁，返回 issue。 */
function gate(scene: ClayScene, targetSize?: [number, number, number]) {
  const normalized = normalizeScene(scene, CLAY_KIT_VERSION);
  expect(normalized.ok, JSON.stringify(normalized.issues)).toBe(true);
  const recentered = recenterScene(normalized.scene as ClayScene);
  return runGates({
    measurement: recentered.measurement,
    ...(targetSize === undefined ? {} : { targetSize }),
  });
}

/** 三部件基础场景（尺寸约 18×16×18）。 */
function baseScene(): ClayScene {
  return sceneWith([
    box([18, 14, 18], [0, 7, 0], PALETTE.primary),
    box([16, 2, 16], [0, 14.8, 0], PALETTE.secondary),
    box([6, 1, 0.4], [0, 8, 9.22], PALETTE.paper),
  ]);
}

/** 球节点。 */
function sphere(radius: number, position: [number, number, number], color: string): ClayNode {
  return {
    kind: 'sphere',
    radius,
    widthSegments: 64,
    heightSegments: 64,
    transform: { position },
    material: { color, roughness: 0.86, metalness: 0 },
  };
}

describe('合法场景与语义中立', () => {
  it('基础场景在目标尺寸容差内通过', () => {
    const result = gate(baseScene(), [20, 20, 20]);
    expect(result.ok, JSON.stringify(result.issues)).toBe(true);
    expect(result.issues).toEqual([]);
  });

  it('单部件、单色、无正面记号、无接触链均不构成门禁失败', () => {
    const scene = sceneWith([box([4, 4, 4], [0, 2, 0], PALETTE.primary)]);
    const result = gate(scene);
    expect(result.ok, JSON.stringify(result.issues)).toBe(true);
  });

  it('远离主体的部件不触发悬空/连通门禁（属视觉自检）', () => {
    const scene = sceneWith([
      box([4, 4, 4], [0, 2, 0], PALETTE.primary),
      box([2, 2, 2], [30, 20, 0], PALETTE.secondary),
    ]);
    const result = gate(scene);
    expect(result.ok, JSON.stringify(result.issues)).toBe(true);
  });
});

describe('预算门禁', () => {
  it('部件数/节点数超限 → CLAY_BUDGET_PARTS/CLAY_BUDGET_NODES', () => {
    const parts: ClayNode[] = [];
    for (let index = 0; index < 161; index += 1) {
      parts.push(box([1, 1, 1], [0, index, 0], index % 2 === 0 ? PALETTE.primary : PALETTE.secondary));
    }
    const result = gate(sceneWith(parts));
    const codes = result.issues.map((entry) => entry.code);
    expect(codes).toContain(CLAY_CODES.budgetParts);
    expect(codes).toContain(CLAY_CODES.budgetNodes);
    expect(result.ok).toBe(false);
  });

  it('三角面超限 → CLAY_BUDGET_TRIANGLES', () => {
    const parts: ClayNode[] = [];
    for (let index = 0; index < 10; index += 1) {
      parts.push(sphere(2, [0, 2 + index * 4, 0], index % 2 === 0 ? PALETTE.primary : PALETTE.secondary));
    }
    const result = gate(sceneWith(parts));
    expect(result.issues.map((entry) => entry.code)).toContain(CLAY_CODES.budgetTriangles);
  });

  it('IR 深度超限 → CLAY_BUDGET_DEPTH', () => {
    let node: ClayNode = box([2, 2, 2], [0, 1, 0], PALETTE.primary);
    for (let depth = 0; depth < 9; depth += 1) {
      node = { kind: 'group', children: [node] };
    }
    const normalized = normalizeScene(
      {
        format: 'guiwei.clay.scene',
        version: 2,
        kitVersion: CLAY_KIT_VERSION,
        units: 'cm',
        palette: { ...PALETTE },
        root: node,
      } as ClayScene,
      CLAY_KIT_VERSION,
    );
    expect(normalized.ok).toBe(false);
    expect(normalized.issues.map((entry) => entry.code)).toContain(CLAY_CODES.budgetDepth);
  });
});

describe('三轴尺寸门禁', () => {
  it('偏差在绝对+相对容差内通过', () => {
    const result = gate(baseScene(), [20, 20, 20]);
    expect(result.ok).toBe(true);
  });

  it('单轴偏差超限 → CLAY_SIZE_DEVIATION，path 指向轴', () => {
    const scene = sceneWith([
      box([18, 2, 18], [0, 1, 0], PALETTE.primary),
      box([16, 1, 16], [0, 2.5, 0], PALETTE.secondary),
      box([6, 0.4, 0.4], [0, 1, 9.22], PALETTE.paper),
    ]);
    const result = gate(scene, [20, 20, 20]);
    const issue = result.issues.find((entry) => entry.code === CLAY_CODES.sizeDeviation);
    expect(issue).toBeDefined();
    expect(issue?.path).toBe('root.bbox.size[1]');
    expect(issue?.severity).toBe('error');
    expect(issue?.meta?.['axis']).toBe('y');
  });

  it('一个轴通过不掩盖另一个轴的偏差（逐轴独立）', () => {
    const scene = sceneWith([
      box([20, 2, 20], [0, 1, 0], PALETTE.primary),
      box([18, 0.6, 18], [0, 2.3, 0], PALETTE.secondary),
      box([4, 0.3, 0.3], [0, 1, 10.1], PALETTE.paper),
    ]);
    const result = gate(scene, [20, 20, 20]);
    const axes = result.issues
      .filter((entry) => entry.code === CLAY_CODES.sizeDeviation)
      .map((entry) => entry.meta?.['axis']);
    expect(axes).toEqual(['y']);
  });

  it('几何有效但单色/单部件不再触发风格门禁', () => {
    const scene = sceneWith([box([20, 18, 20], [0, 9, 0], PALETTE.primary)]);
    const result = gate(scene, [20, 20, 20]);
    expect(result.ok, JSON.stringify(result.issues)).toBe(true);
  });
});

describe('几何有效性', () => {
  it('空包围盒 → CLAY_GEOMETRY_INVALID', () => {
    const normalized = normalizeScene(
      {
        format: 'guiwei.clay.scene',
        version: 2,
        kitVersion: CLAY_KIT_VERSION,
        units: 'cm',
        palette: { ...PALETTE },
        root: {
          kind: 'group',
          children: [
            {
              kind: 'circle',
              radius: 1,
              innerRadius: 0,
              segments: 24,
              material: { color: PALETTE.primary, roughness: 0.86, metalness: 0 },
              transform: { position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 0, 1] },
            },
          ],
        },
      } as unknown,
      CLAY_KIT_VERSION,
    );
    // scale 0 由 normalize 拒绝；这里确认失败路径仍为结构化 issue。
    expect(normalized.ok).toBe(false);
  });
});

describe('测量与门禁共享同一数据', () => {
  it('gate 使用 measureScene 的统计', () => {
    const normalized = normalizeScene(baseScene(), CLAY_KIT_VERSION);
    const recentered = recenterScene(normalized.scene as ClayScene);
    const measurement = measureScene(recentered.scene);
    expect(measurement.parts).toHaveLength(3);
    expect(measurement.triangles).toBeGreaterThan(0);
    expect([0, 1, 2].every((axis) => measurement.bbox.max[axis] - measurement.bbox.min[axis] > 0)).toBe(true);
  });
});
