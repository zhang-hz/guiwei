/**
 * 组件工厂语义测试。
 *
 * 覆盖：默认值、box 半径钳制/直角盒、transform（rotation/rotationDeg/scale）、
 * children 展平与文本拒绝、材质默认值/自发光、参数断言错误。
 */
import { describe, expect, it } from 'vitest';

import {
  Box,
  Cable,
  Capsule,
  Circle,
  ClayKitError,
  Coil,
  Cyl,
  Frame,
  Group,
  Lathe,
  Plate,
  Sphere,
  Strap,
  Torus,
  Tube,
  Wedge,
  flattenChildren,
} from './components.js';

const COLOR = '#cbbba1';

describe('Box', () => {
  it('默认 radius 0.6、smoothness 3、粗糙度 0.86、金属度 0', () => {
    const node = Box({ size: [10, 4, 6], color: '#CBBBA1' }) as never as {
      kind: string;
      radius: number;
      smoothness: number;
      material: { color: string; roughness: number; metalness: number };
    };
    expect(node.kind).toBe('box');
    expect(node.radius).toBeCloseTo(0.6, 6);
    expect(node.smoothness).toBe(3);
    expect(node.material.color).toBe('#cbbba1');
    expect(node.material.roughness).toBeCloseTo(0.86, 6);
    expect(node.material.metalness).toBe(0);
  });

  it('半径按 min(size)/2.2 钳制；radius=0 表直角盒', () => {
    const clamped = Box({ size: [20, 2.2, 10], color: COLOR, radius: 5 }) as never as { radius: number };
    expect(clamped.radius).toBeCloseTo(1, 6);
    const sharp = Box({ size: [1, 1, 0.2], color: COLOR, radius: 0 }) as never as { radius: number };
    expect(sharp.radius).toBe(0);
  });

  it('非法尺寸/半径/分段抛 ClayKitError', () => {
    expect(() => Box({ size: [1, 0, 1] as never, color: COLOR })).toThrow(ClayKitError);
    expect(() => Box({ size: [1, 1, 1], color: COLOR, radius: -1 })).toThrow(ClayKitError);
    expect(() => Box({ size: [1, 1, 1], color: COLOR, smoothness: 9 })).toThrow(ClayKitError);
    expect(() => Box({ size: [1, 1, 1], color: 'red' })).toThrow(ClayKitError);
  });
});

describe('Cyl', () => {
  it('默认半径 3 / 高 10 / 24 段；radiusTop 缺省同 radius', () => {
    const node = Cyl({ color: COLOR }) as never as {
      radius: number;
      radiusTop: number;
      height: number;
      segments: number;
    };
    expect(node).toMatchObject({ radius: 3, radiusTop: 3, height: 10, segments: 24 });
  });

  it('只给 radiusTop 时 radius 跟随（圆台）', () => {
    const node = Cyl({ color: COLOR, radiusTop: 2 }) as never as { radius: number; radiusTop: number };
    expect(node).toMatchObject({ radius: 2, radiusTop: 2 });
  });
});

describe('Sphere / Lathe / Torus / Circle 默认值', () => {
  it('Sphere 默认半径 4 / 20×16', () => {
    const node = Sphere({ color: COLOR }) as never as Record<string, number>;
    expect(node).toMatchObject({ radius: 4, widthSegments: 20, heightSegments: 16 });
  });

  it('Lathe 默认 28 段，points 校验', () => {
    const node = Lathe({
      color: COLOR,
      points: [
        [0, 0],
        [1, 0],
        [0, 2],
      ],
    }) as never as { kind: string; segments: number; points: number[][] };
    expect(node.kind).toBe('lathe');
    expect(node.segments).toBe(28);
    expect(node.points).toHaveLength(3);
    expect(() => Lathe({ color: COLOR, points: [[0, 0]] })).toThrow(ClayKitError);
    expect(() => Lathe({ color: COLOR, points: [[-1, 0]] as never })).toThrow(ClayKitError);
  });

  it('Torus 默认 5/1/8×24/2π，半环 arc=π', () => {
    const node = Torus({ color: COLOR }) as never as Record<string, number>;
    expect(node).toMatchObject({
      radius: 5,
      tube: 1,
      radialSegments: 8,
      tubularSegments: 24,
      arc: Math.PI * 2,
    });
    const half = Torus({ color: COLOR, arc: Math.PI }) as never as { arc: number };
    expect(half.arc).toBeCloseTo(Math.PI, 6);
    expect(() => Torus({ color: COLOR, arc: 0 })).toThrow(ClayKitError);
  });

  it('Circle 默认半径 5 / 24 段', () => {
    const node = Circle({ color: COLOR }) as never as Record<string, number>;
    expect(node).toMatchObject({ radius: 5, segments: 24 });
  });
});

describe('transform', () => {
  it('rotationDeg 折算为弧度', () => {
    const node = Box({ size: [1, 1, 1], color: COLOR, rotationDeg: [0, 90, 180] }) as never as {
      transform: { rotation: number[] };
    };
    expect(node.transform.rotation[1]).toBeCloseTo(Math.PI / 2, 6);
    expect(node.transform.rotation[2]).toBeCloseTo(Math.PI, 6);
  });

  it('rotation 与 rotationDeg 互斥', () => {
    expect(() => Box({ size: [1, 1, 1], color: COLOR, rotation: [0, 0, 0], rotationDeg: [0, 0, 0] })).toThrow(
      ClayKitError,
    );
  });

  it('scale 数字为等比；非正数报错', () => {
    const node = Sphere({ color: COLOR, scale: 2 }) as never as { transform: { scale: number[] } };
    expect(node.transform.scale).toEqual([2, 2, 2]);
    expect(() => Sphere({ color: COLOR, scale: 0 })).toThrow(ClayKitError);
  });
});

describe('材质', () => {
  it('emissive 存在时默认 intensity=1', () => {
    const node = Circle({ color: COLOR, emissive: '#FFCF70' }) as never as {
      material: { emissive: string; emissiveIntensity: number };
    };
    expect(node.material.emissive).toBe('#ffcf70');
    expect(node.material.emissiveIntensity).toBe(1);
  });
});

describe('Group / children', () => {
  it('嵌套数组自动展平、ignore null/false', () => {
    const children = flattenChildren([
      Box({ size: [1, 1, 1], color: COLOR }),
      [Box({ size: [1, 1, 1], color: COLOR }), null],
      false,
    ]);
    expect(children).toHaveLength(2);
    const group = Group({ children }) as never as { children: unknown[] };
    expect(group.children).toHaveLength(2);
  });

  it('文本/数字 children 与空 group 报错', () => {
    expect(() => Group({ children: 'text' as never })).toThrow(ClayKitError);
    expect(() => Group({ children: 42 as never })).toThrow(ClayKitError);
    expect(() => Group({ children: [] })).toThrow(ClayKitError);
  });
});


describe('Box chamfer', () => {
  it('chamfer 与 radius 互斥；chamfer 盒默认 radius=0 且按 min(size)/4 钳制', () => {
    const node = Box({ size: [8, 4, 6], color: COLOR, chamfer: 5 }) as never as {
      radius: number;
      chamfer: number;
    };
    expect(node.radius).toBe(0);
    expect(node.chamfer).toBe(1);
    expect(() => Box({ size: [8, 4, 6], color: COLOR, radius: 0.6, chamfer: 0.4 })).toThrow(ClayKitError);
    expect(() => Box({ size: [8, 4, 6], color: COLOR, chamfer: -0.1 })).toThrow(ClayKitError);
  });
});

describe('Sphere theta', () => {
  it('默认整球 θ=0..π；半球 θLength=π/2 合法', () => {
    const full = Sphere({ color: COLOR }) as never as { thetaStart: number; thetaLength: number };
    expect(full.thetaStart).toBe(0);
    expect(full.thetaLength).toBeCloseTo(Math.PI, 8);
    const half = Sphere({ color: COLOR, thetaLength: Math.PI / 2 }) as never as { thetaLength: number };
    expect(half.thetaLength).toBeCloseTo(Math.PI / 2, 8);
    expect(() => Sphere({ color: COLOR, thetaStart: Math.PI, thetaLength: Math.PI / 2 })).toThrow(ClayKitError);
    expect(() => Sphere({ color: COLOR, thetaLength: 0 })).toThrow(ClayKitError);
  });
});

describe('Circle innerRadius', () => {
  it('默认实心；innerRadius 必须小于 radius', () => {
    const ring = Circle({ color: COLOR, radius: 4, innerRadius: 2 }) as never as { innerRadius: number };
    expect(ring.innerRadius).toBe(2);
    const solid = Circle({ color: COLOR }) as never as { innerRadius: number };
    expect(solid.innerRadius).toBe(0);
    expect(() => Circle({ color: COLOR, radius: 2, innerRadius: 2 })).toThrow(ClayKitError);
    expect(() => Circle({ color: COLOR, innerRadius: -1 })).toThrow(ClayKitError);
  });
});

describe('Plate', () => {
  it('构造方形带孔板并保留孔洞轮廓', () => {
    const node = Plate({
      color: COLOR,
      points: [
        [-3, -2],
        [3, -2],
        [3, 2],
        [-3, 2],
      ],
      holes: [
        [
          [-1, -1],
          [1, -1],
          [1, 1],
          [-1, 1],
        ],
      ],
      thickness: 0.8,
    }) as never as { points: number[][]; holes: number[][][]; thickness: number };
    expect(node.points).toHaveLength(4);
    expect(node.holes).toHaveLength(1);
    expect(node.thickness).toBe(0.8);
  });

  it('显式重复首点会被去掉；非法轮廓拒绝', () => {
    const node = Plate({
      color: COLOR,
      points: [
        [0, 0],
        [4, 0],
        [4, 4],
        [0, 4],
        [0, 0],
      ],
    }) as never as { points: number[][] };
    expect(node.points).toHaveLength(4);
    // 自交（蝴蝶结）。
    expect(() =>
      Plate({
        color: COLOR,
        points: [
          [0, 0],
          [4, 4],
          [4, 0],
          [0, 4],
        ],
      }),
    ).toThrow(ClayKitError);
    // 孔洞越界。
    expect(() =>
      Plate({
        color: COLOR,
        points: [
          [-2, -2],
          [2, -2],
          [2, 2],
          [-2, 2],
        ],
        holes: [
          [
            [3, 3],
            [5, 3],
            [5, 5],
            [3, 3],
          ],
        ],
      }),
    ).toThrow(ClayKitError);
    expect(() => Plate({ color: COLOR, points: [[0, 0], [1, 0]] })).toThrow(ClayKitError);
    expect(() => Plate({ color: COLOR, points: [[0, 0], [1, 0], [2, 0]] })).toThrow(ClayKitError);
  });
});

describe('Wedge / Capsule / Tube', () => {
  it('Wedge 默认 frontHeight=0；frontHeight 必须小于 height', () => {
    const sharp = Wedge({ color: COLOR, size: [8, 4] }) as never as {
      height: number;
      frontHeight: number;
    };
    expect(sharp).toMatchObject({ height: 5, frontHeight: 0 });
    const truncated = Wedge({ color: COLOR, size: [8, 4], height: 4, frontHeight: 1 }) as never as {
      frontHeight: number;
    };
    expect(truncated.frontHeight).toBe(1);
    expect(() => Wedge({ color: COLOR, size: [8, 4], height: 2, frontHeight: 2 })).toThrow(ClayKitError);
    expect(() => Wedge({ color: COLOR, size: [0, 4] as never })).toThrow(ClayKitError);
  });

  it('Capsule 默认 radius 1.5 / length 4 / 24×8；length=0 合法', () => {
    const node = Capsule({ color: COLOR }) as never as Record<string, number>;
    expect(node).toMatchObject({ radius: 1.5, length: 4, radialSegments: 24, capSegments: 8 });
    const ball = Capsule({ color: COLOR, length: 0 }) as never as { length: number };
    expect(ball.length).toBe(0);
    expect(() => Capsule({ color: COLOR, radius: 0 })).toThrow(ClayKitError);
    expect(() => Capsule({ color: COLOR, length: -1 })).toThrow(ClayKitError);
    expect(() => Capsule({ color: COLOR, capSegments: 1 })).toThrow(ClayKitError);
  });

  it('Tube 默认 3/2/10/24；innerRadius 必须小于 outerRadius', () => {
    const node = Tube({ color: COLOR }) as never as Record<string, number>;
    expect(node).toMatchObject({ outerRadius: 3, innerRadius: 2, height: 10, segments: 24 });
    expect(() => Tube({ color: COLOR, outerRadius: 2, innerRadius: 2 })).toThrow(ClayKitError);
    expect(() => Tube({ color: COLOR, innerRadius: 0 })).toThrow(ClayKitError);
    expect(() => Tube({ color: COLOR, height: 0 })).toThrow(ClayKitError);
  });
});

describe('Cable', () => {
  it('默认 cap=flat / 12 圆周段 / 4 帽分段；保留点列', () => {
    const node = Cable({ points: [[0, 0, 0], [10, 0, 0]], radius: 0.4, color: COLOR }) as never as {
      kind: string;
      points: number[][];
      radius: number;
      cap: string;
      radialSegments: number;
      capSegments: number;
    };
    expect(node.kind).toBe('cable');
    expect(node.points).toEqual([[0, 0, 0], [10, 0, 0]]);
    expect(node).toMatchObject({ radius: 0.4, cap: 'flat', radialSegments: 12, capSegments: 4 });
  });

  it('非法点数/重复点/零长度段/半径/端帽抛 ClayKitError', () => {
    expect(() => Cable({ points: [[0, 0, 0]], radius: 0.4, color: COLOR })).toThrow(ClayKitError);
    expect(() => Cable({ points: [[0, 0, 0], [0, 0, 0]], radius: 0.4, color: COLOR })).toThrow(ClayKitError);
    expect(() => Cable({ points: [[0, 0, 0], [1, 0, 0], [0, 0, 0]], radius: 0.4, color: COLOR })).toThrow(ClayKitError);
    expect(() => Cable({ points: [[0, 0, 0], [1, 0, 0]], radius: 0, color: COLOR })).toThrow(ClayKitError);
    expect(() => Cable({ points: [[0, 0, 0], [1, 0, 0]], radius: 0.4, cap: 'open' as never, color: COLOR })).toThrow(ClayKitError);
    expect(() => Cable({ points: [[0, 0, 0], [1, 0, 0]], radius: 0.4, radialSegments: 25, color: COLOR })).toThrow(ClayKitError);
    expect(() => Cable({ points: [[0, 0, 0], [1, 0, 0]], radius: 0.4, capSegments: 1, color: COLOR })).toThrow(ClayKitError);
    // 量化后退化为零长度段同样拒绝（0.00001 → 0.0000）。
    expect(() => Cable({ points: [[0, 0, 0], [0.00001, 0, 0]], radius: 0.4, color: COLOR })).toThrow(ClayKitError);
  });
});

describe('Strap', () => {
  it('默认 up=[0,1,0]、cap=flat；水平路径合法', () => {
    const node = Strap({ points: [[0, 0, 0], [10, 0, 0]], width: 2, thickness: 0.4, color: COLOR }) as never as {
      kind: string;
      up: number[];
      cap: string;
    };
    expect(node.kind).toBe('strap');
    expect(node.up).toEqual([0, 1, 0]);
    expect(node.cap).toBe('flat');
  });

  it('零/非正尺寸、vertical 默认 up、显式 up 合法', () => {
    expect(() => Strap({ points: [[0, 0, 0], [10, 0, 0]], width: 0, thickness: 0.4, color: COLOR })).toThrow(ClayKitError);
    expect(() => Strap({ points: [[0, 0, 0], [10, 0, 0]], width: 2, thickness: 0, color: COLOR })).toThrow(ClayKitError);
    // 竖直路径 + 默认 up 平行 → 宽度轴退化。
    expect(() => Strap({ points: [[0, 0, 0], [0, 10, 0]], width: 2, thickness: 0.4, color: COLOR })).toThrow(ClayKitError);
    expect(() => Strap({ points: [[0, 0, 0], [10, 0, 0]], width: 2, thickness: 0.4, up: [0, 0, 0], color: COLOR })).toThrow(ClayKitError);
    const vertical = Strap({ points: [[0, 0, 0], [0, 10, 0]], width: 2, thickness: 0.4, up: [0, 0, 1], color: COLOR }) as never as {
      up: number[];
    };
    expect(vertical.up).toEqual([0, 0, 1]);
    expect(() => Strap({ points: [[0, 0, 0], [10, 0, 0]], width: 2, thickness: 0.4, cap: 'round' as never, color: COLOR })).toThrow(ClayKitError);
  });
});

describe('Frame', () => {
  it('默认 cornerSegments=6、cornerRadius=0；合法框保留参数', () => {
    const square = Frame({ width: 10, height: 6, cornerRadius: 0, rimWidth: 1, depth: 0.8, color: COLOR }) as never as {
      kind: string;
      cornerSegments: number;
    };
    expect(square.kind).toBe('frame');
    expect(square.cornerSegments).toBe(6);
    const rounded = Frame({ width: 12, height: 6, cornerRadius: 2, rimWidth: 1, depth: 0.8, cornerSegments: 4, color: COLOR }) as never as {
      cornerRadius: number;
      cornerSegments: number;
    };
    expect(rounded).toMatchObject({ cornerRadius: 2, cornerSegments: 4 });
  });

  it('非法尺寸/内轮廓非正/圆角越界/分段越界抛 ClayKitError', () => {
    const base = { width: 10, height: 6, cornerRadius: 1, rimWidth: 1, depth: 0.8, color: COLOR };
    expect(() => Frame({ ...base, width: 0 })).toThrow(ClayKitError);
    expect(() => Frame({ ...base, depth: 0 })).toThrow(ClayKitError);
    expect(() => Frame({ ...base, rimWidth: 0 })).toThrow(ClayKitError);
    expect(() => Frame({ ...base, rimWidth: 3 })).toThrow(ClayKitError);
    expect(() => Frame({ ...base, cornerRadius: 3.1 })).toThrow(ClayKitError);
    expect(() => Frame({ ...base, cornerRadius: -0.1 })).toThrow(ClayKitError);
    expect(() => Frame({ ...base, cornerSegments: 1 })).toThrow(ClayKitError);
    expect(() => Frame({ ...base, cornerSegments: 17 })).toThrow(ClayKitError);
  });
});

describe('Coil', () => {
  it('默认 cap=flat / 16×12 / 4 / handedness=right', () => {
    const node = Coil({ radius: 3, wireRadius: 0.3, turns: 2.5, pitch: 1.2, color: COLOR }) as never as Record<string, unknown>;
    expect(node).toMatchObject({
      kind: 'coil',
      cap: 'flat',
      segmentsPerTurn: 16,
      radialSegments: 12,
      capSegments: 4,
      handedness: 'right',
    });
  });

  it('非法圈数/尺寸/分段/点数超限抛 ClayKitError', () => {
    const base = { radius: 3, wireRadius: 0.3, turns: 2, pitch: 1.2, color: COLOR };
    expect(() => Coil({ ...base, radius: 0 })).toThrow(ClayKitError);
    expect(() => Coil({ ...base, wireRadius: 0 })).toThrow(ClayKitError);
    expect(() => Coil({ ...base, turns: 0 })).toThrow(ClayKitError);
    expect(() => Coil({ ...base, turns: 20.1 })).toThrow(ClayKitError);
    expect(() => Coil({ ...base, pitch: 0 })).toThrow(ClayKitError);
    expect(() => Coil({ ...base, segmentsPerTurn: 3 })).toThrow(ClayKitError);
    expect(() => Coil({ ...base, radialSegments: 25 })).toThrow(ClayKitError);
    expect(() => Coil({ ...base, capSegments: 9 })).toThrow(ClayKitError);
    expect(() => Coil({ ...base, handedness: 'both' as never })).toThrow(ClayKitError);
    expect(() => Coil({ ...base, turns: 20, segmentsPerTurn: 64 })).toThrow(ClayKitError);
    expect(() => Coil({ ...base, turns: 20, segmentsPerTurn: 25 })).not.toThrow();
  });
});
