/**
 * Clay IR 契约测试：IR 结构/预算、版本向量、kit 新节点与解析工具。
 *
 * 权威：`docs/architecture/implementation/model-library.md` §11（契约边界）、
 * `docs/progress/ai-clay-codegen/full-design/04-data-contracts.md` §3–§5。
 * 覆盖：合法样例解析、未知字段拒绝、预算/颜色/尺寸负向断言、版本向量与 kit 版本节点校验。
 */
import { describe, expect, it } from 'vitest';

import {
  CLAY_COMPILER_VERSION,
  CLAY_FIXED_VERSION_VECTOR,
  CLAY_IR_FORMAT,
  CLAY_IR_HASH,
  CLAY_IR_LIMITS,
  CLAY_IR_VERSION,
  CLAY_KIT_VERSION,
  CLAY_PRESET_VERSION,
  SANDBOX_VERSION,
  VIEW_SET_VERSION,
  ClayIR,
  ClayIRVersionVector,
  ClaySceneNode,
  clayKitMajorVersion,
  inspectClayIR,
  isClayKitV3NodeKind,
  isCurrentClayIRVersionVector,
  parseClayIR,
  safeParseClayIR,
} from './clay.js';

/** 合法 IR 样例（group → 1 box + 1 cylinder；覆盖 transform 缺省与调色板全字段）。 */
function sampleIR(): unknown {
  return {
    format: CLAY_IR_FORMAT,
    version: CLAY_IR_VERSION,
    kitVersion: CLAY_KIT_VERSION,
    units: 'cm',
    palette: {
      primary: '#d8c7b2',
      secondary: '#c0b09c',
      accent: '#e0d1be',
      paper: '#f2ecdf',
      ink: '#2d3138',
      light: '#fffaf0',
      dark: '#2a2118',
      rubber: '#3b3732',
      glow: '#ffcf70',
    },
    root: {
      kind: 'group',
      children: [
        {
          kind: 'box',
          size: [30.08, 17.2, 22.56],
          radius: 1.2,
          smoothness: 3,
          transform: { position: [0, 8.6, 0] },
          material: { color: '#d8c7b2' },
        },
        {
          kind: 'cylinder',
          radius: 1.2,
          radiusTop: 1.2,
          height: 2.6,
          segments: 28,
          material: { color: '#c0b09c', roughness: 0.86, metalness: 0 },
        },
      ],
    },
  };
}

describe('Clay 常量/预算', () => {
  it('版本向量与预算与 00-README §4.1/§4.6 一致', () => {
    expect(CLAY_IR_FORMAT).toBe('guiwei.clay.scene');
    expect(CLAY_IR_VERSION).toBe(2);
    expect(CLAY_KIT_VERSION).toBe('clay-kit/3');
    expect(CLAY_COMPILER_VERSION).toBe('clay-compiler/2');
    expect(SANDBOX_VERSION).toBe('clay-sandbox/node24-vm/1');
    expect(CLAY_PRESET_VERSION).toBe('clay-preset/1');
    expect(VIEW_SET_VERSION).toBe('viewset/3');
    expect(CLAY_IR_LIMITS).toMatchObject({
      maxNodes: 160,
      maxDepth: 8,
      maxParts: 48,
      maxIrBytes: 262144,
      maxSourceBytes: 49152,
      maxTriangles: 80000,
    });
  });
});

describe('Clay IR', () => {
  it('解析合法 IR 并填充 transform/material 默认值', () => {
    const ir = parseClayIR(sampleIR());
    expect(ir.root.kind).toBe('group');
    const box = ir.root.children[0];
    expect(box?.kind).toBe('box');
    if (box?.kind === 'box') {
      expect(box.transform?.position).toEqual([0, 8.6, 0]);
      expect(box.transform?.rotation).toEqual([0, 0, 0]);
      expect(box.transform?.scale).toEqual([1, 1, 1]);
      expect(box.material.roughness).toBe(0.86);
      expect(box.material.metalness).toBe(0);
    }
    const cylinder = ir.root.children[1];
    expect(cylinder?.kind).toBe('cylinder');
    expect(cylinder?.transform).toBeUndefined();
    expect(inspectClayIR(ir.root)).toEqual({ nodes: 3, parts: 2, depth: 2 });
  });

  it('拒绝未知字段（strictObject）', () => {
    const input = sampleIR() as Record<string, unknown>;
    expect(ClayIR.safeParse({ ...input, extra: true }).success).toBe(false);
    const root = input['root'] as Record<string, unknown>;
    expect(ClayIR.safeParse({ ...input, root: { ...root, mesh: [] } }).success).toBe(false);
  });

  it('拒绝非 #rrggbb 颜色与负/零尺寸', () => {
    const input = sampleIR() as { root: { children: Record<string, unknown>[] } };
    input.root.children[0]!['material'] = { color: 'red' };
    expect(ClayIR.safeParse(input).success).toBe(false);

    const input2 = sampleIR() as { root: { children: Record<string, unknown>[] } };
    input2.root.children[0]!['size'] = [0, 10, 10];
    expect(ClayIR.safeParse(input2).success).toBe(false);
  });

  it('节点/部件预算：>160 节点或 >48 部件被拒', () => {
    const tooManyNodes = {
      ...(sampleIR() as Record<string, unknown>),
      root: {
        kind: 'group',
        children: Array.from({ length: 160 }, () => ({
          kind: 'box',
          size: [1, 1, 1],
          radius: 0.1,
          smoothness: 1,
          material: { color: '#d8c7b2' },
        })),
      },
    };
    // 161 节点（root + 160）。
    expect(ClayIR.safeParse(tooManyNodes).success).toBe(false);

    const tooManyParts = {
      ...(sampleIR() as Record<string, unknown>),
      root: {
        kind: 'group',
        children: Array.from({ length: 49 }, () => ({
          kind: 'box',
          size: [1, 1, 1],
          radius: 0.1,
          smoothness: 1,
          material: { color: '#d8c7b2' },
        })),
      },
    };
    expect(ClayIR.safeParse(tooManyParts).success).toBe(false);
  });

  it('深度 >8 被拒', () => {
    const deep = (depth: number): Record<string, unknown> => {
      let node: Record<string, unknown> = {
        kind: 'box',
        size: [1, 1, 1],
        radius: 0.1,
        smoothness: 1,
        material: { color: '#d8c7b2' },
      };
      for (let index = 0; index < depth; index += 1) {
        node = { kind: 'group', children: [node] };
      }
      return node;
    };
    // root 为第 1 层；`deep(d)` 产生 d 层 group + 最深 box（box 深度 = d+1），故 d=7 合法、d=8 超限。
    expect(ClayIR.safeParse({ ...(sampleIR() as Record<string, unknown>), root: deep(8) }).success).toBe(false);
    expect(ClayIR.safeParse({ ...(sampleIR() as Record<string, unknown>), root: deep(7) }).success).toBe(true);
  });

  it('safeParseClayIR 对非法输入返回 null', () => {
    expect(safeParseClayIR({})).toBeNull();
    expect(safeParseClayIR(sampleIR())).not.toBeNull();
  });

  it('节点 schema 可作为递归解析入口', () => {
    expect(ClaySceneNode.safeParse({ kind: 'circle', radius: 1, segments: 24, material: { color: '#ffffff' } }).success).toBe(true);
    expect(ClaySceneNode.safeParse({ kind: 'mesh' }).success).toBe(false);
  });
});

describe('IR v2 新增节点与版本向量', () => {
  it('解析 11 类节点并补默认参数', () => {
    const ir = sampleIR() as Record<string, unknown>;
    const root = ir['root'] as { children: unknown[] };
    root.children = [
      { kind: 'plate', points: [[-2, -2], [2, -2], [2, 2], [-2, 2]], thickness: 0.8, material: { color: '#d8c7b2' } },
      { kind: 'wedge', size: [4, 3], height: 2, material: { color: '#d8c7b2' } },
      { kind: 'capsule', radius: 1, length: 2, radialSegments: 24, capSegments: 8, material: { color: '#d8c7b2' } },
      { kind: 'tube', outerRadius: 2, innerRadius: 1, height: 3, segments: 24, material: { color: '#d8c7b2' } },
      { kind: 'circle', radius: 2, segments: 24, material: { color: '#d8c7b2' } },
      { kind: 'sphere', radius: 2, widthSegments: 20, heightSegments: 16, material: { color: '#d8c7b2' } },
      { kind: 'box', size: [2, 2, 2], radius: 0, smoothness: 3, material: { color: '#d8c7b2' } },
    ];
    const parsed = parseClayIR(ir);
    const children = parsed.root.children;
    const plate = children[0];
    expect(plate?.kind).toBe('plate');
    if (plate?.kind === 'plate') {
      expect(plate.holes).toEqual([]);
    }
    const wedge = children[1];
    if (wedge?.kind === 'wedge') {
      expect(wedge.frontHeight).toBe(0);
    }
    const capsule = children[2];
    if (capsule?.kind === 'capsule') {
      expect(capsule).toMatchObject({ radialSegments: 24, capSegments: 8 });
    }
    const tube = children[3];
    if (tube?.kind === 'tube') {
      expect(tube.segments).toBe(24);
    }
    const circle = children[4];
    if (circle?.kind === 'circle') {
      expect(circle.innerRadius).toBe(0);
    }
    const sphere = children[5];
    if (sphere?.kind === 'sphere') {
      expect(sphere).toMatchObject({ thetaStart: 0, thetaLength: Math.PI });
    }
    const box = children[6];
    if (box?.kind === 'box') {
      expect(box.chamfer).toBe(0);
    }
  });

  it('IR v1 与非法新增参数被拒绝', () => {
    expect(ClayIR.safeParse({ ...(sampleIR() as Record<string, unknown>), version: 1 }).success).toBe(false);
    const ir = sampleIR() as Record<string, unknown>;
    const root = ir['root'] as { children: unknown[] };
    root.children = [{ kind: 'sphere', radius: 2, thetaStart: 2, thetaLength: 2, material: { color: '#d8c7b2' } }];
    expect(ClayIR.safeParse(ir).success).toBe(false);
    const ir2 = sampleIR() as Record<string, unknown>;
    const root2 = ir2['root'] as { children: unknown[] };
    root2.children = [{ kind: 'tube', outerRadius: 2, innerRadius: 2, height: 2, material: { color: '#d8c7b2' } }];
    expect(ClayIR.safeParse(ir2).success).toBe(false);
    const ir3 = sampleIR() as Record<string, unknown>;
    const root3 = ir3['root'] as { children: unknown[] };
    root3.children = [{ kind: 'box', size: [2, 2, 2], radius: 1, chamfer: 0.2, smoothness: 3, material: { color: '#d8c7b2' } }];
    // box 互斥约束由 Kit/编译器保证；共享 schema 只校验字段形态，仍接受两者并存。
    expect(ClayIR.safeParse(ir3).success).toBe(true);
  });

  it('版本向量结构/当前版本判定与哈希契约常量', () => {
    const vector = {
      format: 'guiwei.clay.version-vector',
      irVersion: CLAY_IR_VERSION,
      kitVersion: CLAY_KIT_VERSION,
      compilerVersion: CLAY_COMPILER_VERSION,
      sandboxVersion: SANDBOX_VERSION,
      rendererVersion: 'clay-three/2',
      presetVersion: CLAY_PRESET_VERSION,
      viewSetVersion: VIEW_SET_VERSION,
    };
    expect(ClayIRVersionVector.parse(vector)).toEqual(vector);
    expect(isCurrentClayIRVersionVector(vector)).toBe(true);
    expect(isCurrentClayIRVersionVector({ ...vector, irVersion: 1 })).toBe(false);
    expect(CLAY_FIXED_VERSION_VECTOR).toEqual({ format: 'guiwei.clay.version-vector', irVersion: CLAY_IR_VERSION });
    expect(CLAY_IR_HASH).toEqual({ algorithm: 'sha256', encoding: 'lowercase-hex', input: 'canonical-json' });
    expect(CLAY_IR_LIMITS.maxPlatePoints).toBe(64);
    expect(CLAY_IR_LIMITS.maxPlateHoles).toBe(8);
  });
});

describe('kit 3+ 新增节点（cable/strap/frame/coil）', () => {
  /** 4 个新节点的合法 IR 样例（cable 默认 flat/12/4；strap 默认 up）。 */
  function sampleKit3IR(): Record<string, unknown> {
    return {
      ...(sampleIR() as Record<string, unknown>),
      root: {
        kind: 'group',
        children: [
          { kind: 'cable', points: [[0, 0, 0], [10, 0, 0]], radius: 0.4, material: { color: '#d8c7b2' } },
          { kind: 'strap', points: [[0, 0, 0], [10, 0, 0]], width: 2, thickness: 0.4, material: { color: '#d8c7b2' } },
          {
            kind: 'frame',
            width: 12,
            height: 6,
            cornerRadius: 2,
            rimWidth: 1,
            depth: 0.8,
            material: { color: '#d8c7b2' },
          },
          { kind: 'coil', radius: 3, wireRadius: 0.3, turns: 2.5, pitch: 1.2, material: { color: '#d8c7b2' } },
        ],
      },
    };
  }

  /** 替换 root.children 后的样例。 */
  function withChildren(children: unknown[]): Record<string, unknown> {
    const ir = sampleIR() as Record<string, unknown>;
    return { ...ir, root: { kind: 'group', children } };
  }

  it('解析 4 类节点并补默认参数', () => {
    const parsed = parseClayIR(sampleKit3IR());
    expect(parsed.version).toBe(2);
    expect(parsed.kitVersion).toBe(CLAY_KIT_VERSION);
    const [cable, strap, frame, coil] = parsed.root.kind === 'group' ? parsed.root.children : [];
    expect(cable?.kind).toBe('cable');
    if (cable?.kind === 'cable') {
      expect(cable).toMatchObject({ cap: 'flat', radialSegments: 12, capSegments: 4 });
    }
    expect(strap?.kind).toBe('strap');
    if (strap?.kind === 'strap') {
      expect(strap.up).toEqual([0, 1, 0]);
      expect(strap.cap).toBe('flat');
    }
    expect(frame?.kind).toBe('frame');
    if (frame?.kind === 'frame') {
      expect(frame.cornerSegments).toBe(6);
    }
    expect(coil?.kind).toBe('coil');
    if (coil?.kind === 'coil') {
      expect(coil).toMatchObject({ segmentsPerTurn: 16, radialSegments: 12, cap: 'flat', capSegments: 4, handedness: 'right' });
    }
    expect(inspectClayIR(parsed.root)).toEqual({ nodes: 5, parts: 4, depth: 2 });
  });

  it('旧 kitVersion（clay-kit/2）出现新节点被拒绝；旧 11 节点仍有效', () => {
    const legacy = sampleKit3IR();
    legacy['kitVersion'] = 'clay-kit/2';
    expect(ClayIR.safeParse(legacy).success).toBe(false);
    // 旧 IR（kitVersion 2 + 11 类节点）保持有效。
    const old = sampleIR() as Record<string, unknown>;
    old['kitVersion'] = 'clay-kit/2';
    expect(ClayIR.safeParse(old).success).toBe(true);
    // 版本解析与节点集合判定。
    expect(clayKitMajorVersion('clay-kit/2')).toBe(2);
    expect(clayKitMajorVersion('clay-kit/3')).toBe(3);
    expect(clayKitMajorVersion('other')).toBeNull();
    expect(isClayKitV3NodeKind('cable')).toBe(true);
    expect(isClayKitV3NodeKind('box')).toBe(false);
  });

  it('cable：点数/重复点/零长度段/半径非法被拒绝', () => {
    expect(ClayIR.safeParse(withChildren([{ kind: 'cable', points: [[0, 0, 0]], radius: 0.4, material: { color: '#d8c7b2' } }])).success).toBe(false);
    expect(
      ClayIR.safeParse(
        withChildren([{ kind: 'cable', points: [[0, 0, 0], [1, 0, 0], [0, 0, 0]], radius: 0.4, material: { color: '#d8c7b2' } }]),
      ).success,
    ).toBe(false);
    expect(
      ClayIR.safeParse(
        withChildren([{ kind: 'cable', points: [[0, 0, 0], [0, 0, 0]], radius: 0.4, material: { color: '#d8c7b2' } }]),
      ).success,
    ).toBe(false);
    expect(ClayIR.safeParse(withChildren([{ kind: 'cable', points: [[0, 0, 0], [1, 0, 0]], radius: 0, material: { color: '#d8c7b2' } }])).success).toBe(false);
    expect(
      ClayIR.safeParse(
        withChildren([{ kind: 'cable', points: [[0, 0, 0], [1, 0, 0]], radius: 0.4, cap: 'open', material: { color: '#d8c7b2' } }]),
      ).success,
    ).toBe(false);
  });

  it('strap：up 零向量/与切线平行/非正宽度被拒绝', () => {
    expect(
      ClayIR.safeParse(
        withChildren([{ kind: 'strap', points: [[0, 0, 0], [0, 10, 0]], width: 2, thickness: 0.4, material: { color: '#d8c7b2' } }]),
      ).success,
    ).toBe(false);
    expect(
      ClayIR.safeParse(
        withChildren([{ kind: 'strap', points: [[0, 0, 0], [10, 0, 0]], width: 0, thickness: 0.4, material: { color: '#d8c7b2' } }]),
      ).success,
    ).toBe(false);
    expect(
      ClayIR.safeParse(
        withChildren([{ kind: 'strap', points: [[0, 0, 0], [10, 0, 0]], width: 2, thickness: 0.4, up: [0, 0, 0], material: { color: '#d8c7b2' } }]),
      ).success,
    ).toBe(false);
    // 显式 up 非默认值合法。
    expect(
      ClayIR.safeParse(
        withChildren([{ kind: 'strap', points: [[0, 0, 0], [0, 10, 0]], width: 2, thickness: 0.4, up: [0, 0, 1], material: { color: '#d8c7b2' } }]),
      ).success,
    ).toBe(true);
  });

  it('frame：内轮廓非正/圆角越界被拒绝', () => {
    expect(
      ClayIR.safeParse(
        withChildren([{ kind: 'frame', width: 10, height: 10, rimWidth: 5, depth: 1, material: { color: '#d8c7b2' } }]),
      ).success,
    ).toBe(false);
    expect(
      ClayIR.safeParse(
        withChildren([{ kind: 'frame', width: 10, height: 10, cornerRadius: 5.1, rimWidth: 1, depth: 1, material: { color: '#d8c7b2' } }]),
      ).success,
    ).toBe(false);
    expect(
      ClayIR.safeParse(
        withChildren([{ kind: 'frame', width: 10, height: 6, cornerRadius: 3, rimWidth: 1, depth: 1, material: { color: '#d8c7b2' } }]),
      ).success,
    ).toBe(true);
  });

  it('coil：圈数/点数/分段/枚举越界被拒绝', () => {
    const base = { kind: 'coil', radius: 3, wireRadius: 0.3, pitch: 1.2, material: { color: '#d8c7b2' } };
    expect(ClayIR.safeParse(withChildren([{ ...base, turns: 0 }])).success).toBe(false);
    expect(ClayIR.safeParse(withChildren([{ ...base, turns: 20.1 }])).success).toBe(false);
    expect(ClayIR.safeParse(withChildren([{ ...base, turns: 20, segmentsPerTurn: 64 }])).success).toBe(false);
    expect(ClayIR.safeParse(withChildren([{ ...base, turns: 1, segmentsPerTurn: 3 }])).success).toBe(false);
    expect(ClayIR.safeParse(withChildren([{ ...base, turns: 1, radialSegments: 25 }])).success).toBe(false);
    expect(ClayIR.safeParse(withChildren([{ ...base, turns: 1, handedness: 'both' }])).success).toBe(false);
    expect(ClayIR.safeParse(withChildren([{ ...base, turns: 2 }])).success).toBe(true);
  });

  it('ClaySceneNode 入口可直接解析新节点（kitVersion 门禁只在 IR 根上）', () => {
    expect(
      ClaySceneNode.safeParse({
        kind: 'cable',
        points: [[0, 0, 0], [1, 0, 0]],
        radius: 0.2,
        material: { color: '#ffffff' },
      }).success,
    ).toBe(true);
  });
});
