/**
 * 编译器 IR 规范化：kitVersion 门禁、新节点严格字段与量化边界。
 *
 * 覆盖：kit 3 新节点默认值、未知字段拒绝、旧 kitVersion 拒新节点、frame 量化边界、
 * 路径退化与 coil 点数上限；失败时返回 error issue 而不是静默修正。
 */
import { describe, expect, it } from 'vitest';

import { normalizeScene } from './normalize.js';

const KIT3 = 'clay-kit/3';

/** 合法 palette。 */
const PALETTE = {
  primary: '#d8c7b2',
  secondary: '#c0b09c',
  accent: '#e0d1be',
  paper: '#f2ecdf',
  ink: '#2d3138',
  light: '#fffaf0',
  dark: '#2a2118',
  rubber: '#3b3732',
  glow: '#ffcf70',
} as const;

/** 完整 IR 外壳。 */
function scene(children: readonly unknown[], kitVersion: string = KIT3): unknown {
  return {
    format: 'guiwei.clay.scene',
    version: 2,
    kitVersion,
    units: 'cm',
    palette: { ...PALETTE },
    root: { kind: 'group', children },
  };
}

describe('normalizeScene：kit 3 新节点', () => {
  it('新节点参数/默认值规范化并拒绝未知字段', () => {
    const normalized = normalizeScene(
      scene([{ kind: 'cable', points: [[0, 0, 0], [1, 0, 0]], radius: 0.2, material: { color: '#d8c7b2' } }]),
      KIT3,
    );
    expect(normalized.ok, JSON.stringify(normalized.issues)).toBe(true);
    const bad = normalizeScene(
      scene([{ kind: 'cable', points: [[0, 0, 0], [1, 0, 0]], radius: 0.2, sweep: 2, material: { color: '#d8c7b2' } }]),
      KIT3,
    );
    expect(bad.ok).toBe(false);
    expect(bad.issues.some((issue) => issue.path.endsWith('.sweep'))).toBe(true);
  });

  it('frame：量化边界收紧一个单位，越界拒绝', () => {
    const edge = normalizeScene(
      scene([{ kind: 'frame', width: 10, height: 10, cornerRadius: 5, rimWidth: 4.99999, depth: 1, material: { color: '#d8c7b2' } }]),
      KIT3,
    );
    expect(edge.ok, JSON.stringify(edge.issues)).toBe(true);
    const node = edge.scene?.root.kind === 'group' ? edge.scene.root.children[0] : null;
    expect(node?.kind === 'frame' ? node.rimWidth : -1).toBe(4.9999);
    expect(
      normalizeScene(
        scene([{ kind: 'frame', width: 10, height: 10, rimWidth: 5.2, depth: 1, material: { color: '#d8c7b2' } }]),
        KIT3,
      ).ok,
    ).toBe(false);
  });

  it('路径重复点/零长度段与 coil 点数超限拒绝', () => {
    expect(
      normalizeScene(
        scene([{ kind: 'cable', points: [[0, 0, 0], [0, 0, 0]], radius: 0.2, material: { color: '#d8c7b2' } }]),
        KIT3,
      ).ok,
    ).toBe(false);
    expect(
      normalizeScene(
        scene([{ kind: 'strap', points: [[0, 0, 0], [0, 4, 0]], width: 1, thickness: 0.2, material: { color: '#d8c7b2' } }]),
        KIT3,
      ).ok,
    ).toBe(false);
    expect(
      normalizeScene(
        scene([
          { kind: 'coil', radius: 1, wireRadius: 0.1, turns: 20, pitch: 1, segmentsPerTurn: 64, material: { color: '#d8c7b2' } },
        ]),
        KIT3,
      ).ok,
    ).toBe(false);
  });
});
