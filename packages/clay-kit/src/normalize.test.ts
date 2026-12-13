/**
 * IR v2 规范化（kit 3+ 新节点）：默认值、量化边界、版本门禁与失败语义。
 *
 * 覆盖：cable/strap/frame/coil 的默认参数、frame 量化钳制、路径退化拒绝、
 * 新节点在 `clay-kit/2` 下被拒绝，以及老 11 类节点在旧 kitVersion 下保持可规范化。
 */
import { describe, expect, it } from 'vitest';

import { Box, Cable, Coil, Frame, Group, Strap } from './components.js';
import { ClayIRInvalidError } from './ir.js';
import { createIR, hashIR, normalizeIR, normalizeNode } from './normalize.js';
import { palette } from './palette.js';
import { CLAY_COMPONENT_LIMITS, CLAY_KIT_VERSION } from './types.js';

const COLOR = '#d8c7b2';

/** 手写 IR 外壳。 */
function scene(children: readonly unknown[], kitVersion: string = CLAY_KIT_VERSION): Record<string, unknown> {
  return {
    format: 'guiwei.clay.scene',
    version: 2,
    kitVersion,
    units: 'cm',
    palette: palette(COLOR),
    root: { kind: 'group', children },
  };
}

describe('kit 3+ 节点规范化', () => {
  it('默认 kitVersion 为 clay-kit/3，新节点可创建/规范化', () => {
    const ir = createIR(
      Group({
        children: [
          Cable({ points: [[0, 0, 0], [5, 0, 0]], radius: 0.4, color: COLOR }),
          Strap({ points: [[0, 0, 0], [5, 0, 0]], width: 1, thickness: 0.2, color: COLOR }),
          Frame({ width: 8, height: 4, cornerRadius: 1, rimWidth: 0.8, depth: 0.6, color: COLOR }),
          Coil({ radius: 2, wireRadius: 0.2, turns: 1, pitch: 1, color: COLOR }),
        ],
      }),
      palette(COLOR),
    );
    expect(ir.kitVersion).toBe(CLAY_KIT_VERSION);
    expect(normalizeIR(JSON.parse(JSON.stringify(ir)))).toEqual(ir);
    expect(hashIR(ir)).toMatch(/^[0-9a-f]{64}$/u);
  });

  it('手写 IR 缺省参数按契约补齐', () => {
    const ir = normalizeIR(
      scene([
        { kind: 'cable', points: [[0, 0, 0], [1, 0, 0]], radius: 0.2, material: { color: COLOR } },
        { kind: 'strap', points: [[0, 0, 0], [1, 0, 0]], width: 1, thickness: 0.2, material: { color: COLOR } },
        { kind: 'frame', width: 4, height: 2, rimWidth: 0.5, depth: 0.4, material: { color: COLOR } },
        { kind: 'coil', radius: 1, wireRadius: 0.1, turns: 1, pitch: 0.5, material: { color: COLOR } },
      ]),
    );
    const children = ir.root.kind === 'group' ? ir.root.children : [];
    const cable = children[0];
    expect(cable?.kind === 'cable' ? cable : null).toMatchObject({
      cap: 'flat',
      radialSegments: CLAY_COMPONENT_LIMITS.cable.defaultRadialSegments,
      capSegments: CLAY_COMPONENT_LIMITS.cable.defaultCapSegments,
    });
    const strap = children[1];
    expect(strap?.kind === 'strap' ? strap : null).toMatchObject({ up: [0, 1, 0], cap: 'flat' });
    const frame = children[2];
    expect(frame?.kind === 'frame' ? frame : null).toMatchObject({ cornerRadius: 0, cornerSegments: 6 });
    const coil = children[3];
    expect(coil?.kind === 'coil' ? coil : null).toMatchObject({
      segmentsPerTurn: CLAY_COMPONENT_LIMITS.coil.defaultSegmentsPerTurn,
      radialSegments: 12,
      cap: 'flat',
      capSegments: 4,
      handedness: 'right',
    });
  });

  it('frame：量化把 rimWidth 顶到边界时收紧一个量化单位；真正越界仍拒绝', () => {
    const edge = normalizeIR(
      scene([{ kind: 'frame', width: 10, height: 10, cornerRadius: 5, rimWidth: 4.99999, depth: 1, material: { color: COLOR } }]),
    );
    const node = edge.root.kind === 'group' ? edge.root.children[0] : null;
    expect(node?.kind === 'frame' ? node.rimWidth : -1).toBe(4.9999);
    expect(node?.kind === 'frame' ? node.cornerRadius : -1).toBe(5);
    expect(() =>
      normalizeIR(
        scene([{ kind: 'frame', width: 10, height: 10, rimWidth: 5, depth: 1, material: { color: COLOR } }]),
      ),
    ).toThrow(/内轮廓非正/u);
    expect(() =>
      normalizeIR(
        scene([{ kind: 'frame', width: 10, height: 10, cornerRadius: 5.1, rimWidth: 1, depth: 1, material: { color: COLOR } }]),
      ),
    ).toThrow(/cornerRadius/u);
  });

  it('路径退化、必需参数缺失与 coil 点数超限均拒绝（不静默修正）', () => {
    expect(() =>
      normalizeIR(scene([{ kind: 'cable', points: [[0, 0, 0], [0, 0, 0]], radius: 0.2, material: { color: COLOR } }])),
    ).toThrow(/零长度段|重复/u);
    expect(() =>
      normalizeIR(scene([{ kind: 'cable', points: [[0, 0, 0], [1, 0, 0]], material: { color: COLOR } }])),
    ).toThrow(/radius/u);
    expect(() =>
      normalizeIR(scene([{ kind: 'strap', points: [[0, 0, 0], [0, 1, 0]], width: 1, thickness: 0.2, material: { color: COLOR } }])),
    ).toThrow(/切线平行/u);
    expect(() =>
      normalizeIR(scene([{ kind: 'coil', radius: 1, wireRadius: 0.1, turns: 20, pitch: 0.5, segmentsPerTurn: 64, material: { color: COLOR } }])),
    ).toThrow(/超过上限/u);
  });

  it('新节点在 clay-kit/2 下被拒绝；老节点继续有效', () => {
    expect(() =>
      createIR(Group({ children: [Cable({ points: [[0, 0, 0], [1, 0, 0]], radius: 0.2, color: COLOR })] }), palette(COLOR), 'clay-kit/2'),
    ).toThrow(/clay-kit\/3/u);
    expect(() => normalizeNode(Coil({ radius: 1, wireRadius: 0.1, turns: 1, pitch: 1, color: COLOR }) as never, 'root', { kitVersion: 'clay-kit/2' })).toThrow(
      ClayIRInvalidError,
    );
    const oldIR = createIR(Group({ children: [Box({ size: [2, 2, 2], color: COLOR })] }), palette(COLOR), 'clay-kit/2');
    expect(normalizeIR(JSON.parse(JSON.stringify(oldIR)))).toEqual(oldIR);
  });
});
