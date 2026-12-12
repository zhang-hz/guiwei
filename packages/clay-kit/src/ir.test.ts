/**
 * IR 规范化 / canonical JSON / 哈希 / 统计测试。
 *
 * 覆盖：canonical JSON 规则、SHA-256 标准向量与 node:crypto 对拍、IR 规范化（颜色小写、
 * box 半径钳制、数字量化、非法输入路径）、三角面公式与 AABB、预算检查。
 */
import { createHash } from 'node:crypto';

import { describe, expect, it } from 'vitest';

import {
  Box,
  Cable,
  Capsule,
  Circle,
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
} from './components.js';
import type { ClayIR } from './types.js';
import {
  cableTriangleCount,
  coilTriangleCount,
  frameTriangleCount,
  strapTriangleCount,
} from './types.js';
import { palette } from './palette.js';
import { sha256Hex } from './sha256.js';
import {
  canonicalJson,
  checkBudgets,
  ClayIRInvalidError,
  computeStats,
  nodeTriangleCount,
  quantize4,
} from './ir.js';
import { createIR, hashIR, hashPalette, normalizeIR, normalizeNode } from './normalize.js';

const COLOR = '#d8c7b2';

/** 构造最小合法 IR。 */
function sampleIR(): ReturnType<typeof createIR> {
  return createIR(
    Group({
      children: [Box({ size: [2, 2, 2], radius: 0.6, color: COLOR, position: [0, 1, 0] })],
    }),
    palette(COLOR),
  );
}

describe('canonicalJson', () => {
  it('对象键升序、数字量化 4 位、-0 归零', () => {
    expect(canonicalJson({ b: 1.234_56, a: [2, -0] })).toBe('{"a":[2,0],"b":1.2346}');
    expect(canonicalJson({ z: true, a: 'x' })).toBe('{"a":"x","z":true}');
  });

  it('拒绝非有限数与 undefined', () => {
    expect(() => canonicalJson(Number.NaN)).toThrow();
    expect(() => canonicalJson({ a: undefined })).toThrow();
  });
});

describe('sha256Hex', () => {
  it('符合 FIPS 180-4 标准向量', () => {
    expect(sha256Hex('')).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
    expect(sha256Hex('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
    expect(sha256Hex('中文 UTF-8')).toBe(
      createHash('sha256').update('中文 UTF-8', 'utf8').digest('hex'),
    );
  });
});

describe('normalize / hash', () => {
  it('颜色小写、数字量化、box 半径按 min(size)/2.2 钳制', () => {
    const node = normalizeNode(
      Box({ size: [1.234_567, 2, 3], radius: 9, color: '#ABCDEF', position: [0.000_01, 1, 2] }) as never,
    );
    expect(node.kind).toBe('box');
    if (node.kind !== 'box') return;
    expect(node.radius).toBeCloseTo(1.234_567 / 2.2, 4);
    expect(node.material.color).toBe('#abcdef');
    expect(node.transform.position[0]).toBe(0);
  });

  it('hashIR 等于 node:crypto 对 canonicalJson 的摘要', () => {
    const ir = sampleIR();
    const canonical = canonicalJson(ir);
    expect(hashIR(ir)).toBe(createHash('sha256').update(canonical, 'utf8').digest('hex'));
  });

  it('IR v1 明确拒绝（运行面不做旧版本兼容）', () => {
    expect(() => normalizeIR({ ...sampleIR(), version: 1 })).toThrow(/IR v1 已退役/u);
  });

  it('IR 结构非法时抛带路径的错误', () => {
    expect(() => normalizeIR({ ...sampleIR(), format: 'other' })).toThrow(/format/u);
    expect(() => normalizeIR({ ...sampleIR(), units: 'mm' })).toThrow(/units/u);
    const broken = sampleIR() as unknown as Record<string, unknown>;
    let caught: unknown;
    try {
      normalizeIR({ ...broken, palette: {} });
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(ClayIRInvalidError);
    expect((caught as ClayIRInvalidError).path).toBe('palette.primary');
  });

  it('hashPalette 与 irHash 稳定且互不相同', () => {
    const ir = sampleIR();
    expect(hashIR(ir)).toBe(hashIR(sampleIR()));
    expect(hashPalette(ir.palette)).not.toBe(hashIR(ir));
  });

  it('quantize4 处理 -0 与舍入', () => {
    expect(quantize4(-0.000_01)).toBe(0);
    expect(quantize4(1.000_04)).toBe(1);
    expect(quantize4(1.000_05)).toBe(1.0001);
  });
});

describe('computeStats / nodeTriangleCount', () => {
  it('统计节点/部件/三角面/深度/AABB', () => {
    const ir = sampleIR();
    const stats = computeStats(ir);
    expect(stats.nodes).toBe(2);
    expect(stats.parts).toBe(1);
    expect(stats.triangles).toBe(1004);
    expect(stats.maxDepth).toBe(1);
    expect(stats.bounds.min).toEqual([-1, 0, -1]);
    expect(stats.bounds.max).toEqual([1, 2, 1]);
    expect(stats.bounds.size).toEqual([2, 2, 2]);
    expect(stats.colors).toEqual([COLOR]);
  });

  it('三角面公式与渲染端一致', () => {
    expect(nodeTriangleCount(Box({ size: [1, 1, 1], color: COLOR, smoothness: 3 }) as never)).toBe(1004);
    expect(nodeTriangleCount(Box({ size: [1, 1, 1], color: COLOR, radius: 0 }) as never)).toBe(12);
    expect(nodeTriangleCount(Cyl({ color: COLOR, segments: 24 }) as never)).toBe(96);
    expect(nodeTriangleCount(Sphere({ color: COLOR, widthSegments: 20, heightSegments: 16 }) as never)).toBe(600);
    expect(nodeTriangleCount(Torus({ color: COLOR, radialSegments: 8, tubularSegments: 24 }) as never)).toBe(384);
    expect(
      nodeTriangleCount(
        Lathe({
          color: COLOR,
          points: [
            [0, 0],
            [1, 0],
            [1, 2],
            [0, 2],
          ],
          segments: 28,
        }) as never,
      ),
    ).toBe(168);
    expect(nodeTriangleCount(Circle({ color: COLOR, segments: 16 }) as never)).toBe(16);
  });

  it('11 类形状三角面公式（含新增参数）', () => {
    expect(nodeTriangleCount(Box({ size: [1, 1, 1], color: COLOR, chamfer: 0.2 }) as never)).toBe(44);
    expect(
      nodeTriangleCount(Sphere({ color: COLOR, thetaStart: 0, thetaLength: Math.PI / 2 }) as never),
    ).toBe(620);
    expect(nodeTriangleCount(Circle({ color: COLOR, radius: 4, innerRadius: 2, segments: 16 }) as never)).toBe(32);
    expect(
      nodeTriangleCount(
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
              [-1, -1],
              [1, -1],
              [1, 1],
              [-1, 1],
            ],
          ],
        }) as never,
      ),
    ).toBe(32);
    expect(nodeTriangleCount(Wedge({ color: COLOR, size: [4, 2] }) as never)).toBe(8);
    expect(nodeTriangleCount(Wedge({ color: COLOR, size: [4, 2], height: 4, frontHeight: 1 }) as never)).toBe(12);
    expect(nodeTriangleCount(Capsule({ color: COLOR, radius: 1, length: 2, radialSegments: 24, capSegments: 8 }) as never)).toBe(768);
    expect(nodeTriangleCount(Capsule({ color: COLOR, radius: 1, length: 0, radialSegments: 24, capSegments: 8 }) as never)).toBe(720);
    expect(nodeTriangleCount(Tube({ color: COLOR, segments: 16 }) as never)).toBe(128);
  });

  it('新增形状的局部包围盒', () => {
    const chamfered = computeStats(
      createIR(Group({ children: [Box({ size: [4, 2, 6], color: COLOR, chamfer: 0.4 })] }), palette(COLOR)),
    );
    expect(chamfered.bounds.size).toEqual([4, 2, 6]);
    const hemisphere = computeStats(
      createIR(
        Group({ children: [Sphere({ color: COLOR, radius: 4, thetaStart: 0, thetaLength: Math.PI / 2 })] }),
        palette(COLOR),
      ),
    );
    expect(hemisphere.bounds.min[1]).toBeCloseTo(0, 4);
    expect(hemisphere.bounds.max[1]).toBeCloseTo(4, 4);
    const plate = computeStats(
      createIR(
        Group({
          children: [
            Plate({
              color: COLOR,
              points: [
                [-3, -2],
                [3, -2],
                [3, 2],
                [-3, 2],
              ],
              thickness: 0.8,
            }),
          ],
        }),
        palette(COLOR),
      ),
    );
    expect(plate.bounds.size).toEqual([6, 4, 0.8]);
    const capsule = computeStats(
      createIR(Group({ children: [Capsule({ color: COLOR, radius: 1.5, length: 4 })] }), palette(COLOR)),
    );
    expect(capsule.bounds.size).toEqual([3, 7, 3]);
    const wedge = computeStats(
      createIR(Group({ children: [Wedge({ color: COLOR, size: [8, 4], height: 5, frontHeight: 1 })] }), palette(COLOR)),
    );
    expect(wedge.bounds.size).toEqual([8, 5, 4]);
    const tube = computeStats(
      createIR(Group({ children: [Tube({ color: COLOR, outerRadius: 3, innerRadius: 2, height: 6 })] }), palette(COLOR)),
    );
    expect(tube.bounds.size).toEqual([6, 6, 6]);
  });

  it('组旋转 90° 后 AABB 轴交换', () => {
    const ir = createIR(
      Group({
        rotation: [0, 0, Math.PI / 2],
        children: [Box({ size: [4, 2, 1], color: COLOR })],
      }),
      palette(COLOR),
    );
    const stats = computeStats(ir);
    expect(stats.bounds.size[0]).toBeCloseTo(2, 4);
    expect(stats.bounds.size[1]).toBeCloseTo(4, 4);
    expect(stats.bounds.size[2]).toBeCloseTo(1, 4);
  });

  it('预算检查：超部件/三角面时报 issue', () => {
    const many = Array.from({ length: 49 }, () => Box({ size: [1, 1, 1], color: COLOR }));
    const oversized = createIR(Group({ children: many }), palette(COLOR));
    const issues = checkBudgets(oversized);
    expect(issues.some((issue) => issue.code === 'CLAY_BUDGET_PARTS')).toBe(true);
    // 49 × 1004 = 49196 < 80000：三角面尚未超限。
    expect(issues.some((issue) => issue.code === 'CLAY_BUDGET_TRIANGLES')).toBe(false);
    expect(checkBudgets(sampleIR())).toEqual([]);
  });

  it('三角面超预算时给 CLAY_BUDGET_TRIANGLES', () => {
    const cylinders = Array.from({ length: 48 }, () =>
      Cyl({ color: COLOR, segments: 96, radius: 1, height: 1 }),
    );
    const ir = createIR(Group({ children: cylinders }), palette(COLOR));
    const issues = checkBudgets(ir);
    // 48 × 384 = 18432 < 80000；改用高段数球体：48 × (2*96*95=18240) = 875520。
    const spheres = Array.from({ length: 48 }, () =>
      Sphere({ color: COLOR, radius: 1, widthSegments: 96, heightSegments: 96 }),
    );
    const sphereIR = createIR(Group({ children: spheres }), palette(COLOR));
    expect(issues.some((issue) => issue.code === 'CLAY_BUDGET_TRIANGLES')).toBe(false);
    expect(checkBudgets(sphereIR).some((issue) => issue.code === 'CLAY_BUDGET_TRIANGLES')).toBe(true);
  });
});


describe('4 位量化与 schema 上限一致性', () => {
  /** 读取默认 Torus/Sphere 的边界参数。 */
  function boundaryValues(ir: ClayIR): { readonly arc: number; readonly thetaLength: number } {
    if (ir.root.kind !== 'group') throw new Error('测试场景根必须是 group');
    const torus = ir.root.children.find((node) => node.kind === 'torus');
    const sphere = ir.root.children.find((node) => node.kind === 'sphere');
    if (torus?.kind !== 'torus' || sphere?.kind !== 'sphere') throw new Error('测试场景缺少 Torus/Sphere');
    return { arc: torus.arc, thetaLength: sphere.thetaLength };
  }

  it('默认 arc=2π / thetaLength=π 收紧到 1e-4 网格内，且二次规范化不漂移', () => {
    const ir = createIR(
      Group({ children: [Torus({ color: COLOR }), Sphere({ color: COLOR })] }),
      palette(COLOR),
    );
    const values = boundaryValues(ir);
    expect(values.arc).toBe(6.2831);
    expect(values.arc).toBeLessThanOrEqual(Math.PI * 2);
    expect(values.thetaLength).toBe(3.1415);
    expect(values.thetaLength).toBeLessThanOrEqual(Math.PI);
    expect(normalizeIR(JSON.parse(JSON.stringify(ir)))).toEqual(ir);
  });

  it('显式 2π/π 同样收紧；超过半个量化单位的输入仍拒绝', () => {
    const ir = createIR(
      Group({
        children: [
          Torus({ color: COLOR, arc: Math.PI * 2 }),
          Sphere({ color: COLOR, thetaLength: Math.PI }),
        ],
      }),
      palette(COLOR),
    );
    const values = boundaryValues(ir);
    expect(values.arc).toBe(6.2831);
    expect(values.thetaLength).toBe(3.1415);

    // 越过半个量化单位的上限仍拒绝（组件本身先拒绝；这里验证 normalizeIR 的兜底）。
    const torusRaw = JSON.parse(JSON.stringify(ir)) as {
      root: { children: Array<{ kind: string; arc?: number; thetaLength?: number }> };
    };
    const torusNode = torusRaw.root.children.find((node) => node.kind === 'torus');
    if (torusNode === undefined) throw new Error('测试场景缺少 Torus');
    torusNode.arc = Math.PI * 2 + 0.001;
    expect(() => normalizeIR(torusRaw)).toThrow(ClayIRInvalidError);

    const sphereRaw = JSON.parse(JSON.stringify(ir)) as {
      root: { children: Array<{ kind: string; thetaLength?: number }> };
    };
    const sphereNode = sphereRaw.root.children.find((node) => node.kind === 'sphere');
    if (sphereNode === undefined) throw new Error('测试场景缺少 Sphere');
    sphereNode.thetaLength = Math.PI + 0.001;
    expect(() => normalizeIR(sphereRaw)).toThrow(ClayIRInvalidError);
  });
});

describe('IR v2 稳定哈希 fixture', () => {
  /**
   * 固定的 11 类形状场景（覆盖新增参数；哈希变化必须提升 IR/Kit 版本）。
   *
   * 固定为 `clay-kit/2`：旧 11 类节点的 IR 形状与 irHash 必须继续有效，作为
   * kit 3 新增节点不改变旧内容身份的回归锚点。
   */
  function elevenShapeIR(): ClayIR {
    return createIR(
      Group({
        children: [
          Box({ size: [4, 2, 6], radius: 0, chamfer: 0.4, color: COLOR }),
          Cyl({ color: COLOR, radius: 2, height: 4, segments: 12 }),
          Sphere({ color: COLOR, radius: 2, widthSegments: 12, heightSegments: 8, thetaLength: Math.PI / 2 }),
          Lathe({ color: COLOR, points: [[0, 0], [2, 1], [0, 2]], segments: 12 }),
          Torus({ color: COLOR, radius: 2, tube: 0.5, radialSegments: 8, tubularSegments: 16, arc: Math.PI }),
          Circle({ color: COLOR, radius: 2, innerRadius: 1, segments: 16 }),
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
                [-1, -1],
                [1, -1],
                [1, 1],
                [-1, 1],
              ],
            ],
            thickness: 0.8,
          }),
          Wedge({ color: COLOR, size: [4, 3], height: 2, frontHeight: 0.5 }),
          Capsule({ color: COLOR, radius: 1, length: 2, radialSegments: 16, capSegments: 6 }),
          Tube({ color: COLOR, outerRadius: 2, innerRadius: 1.2, height: 3, segments: 16 }),
        ],
      }),
      palette(COLOR),
      'clay-kit/2',
    );
  }

  it('固定场景的 irHash 与统计稳定（canonical JSON + 4 位量化）', () => {
    const ir = elevenShapeIR();
    expect(hashIR(ir)).toBe('60bbdf7591d72f3764c72a743de4dbff0cffd5bc4fddd279366784fef737ed45');
    expect(hashIR(elevenShapeIR())).toBe(hashIR(ir));
    expect(canonicalJson(ir)).toBe(canonicalJson(elevenShapeIR()));
    expect(computeStats(ir)).toMatchObject({
      nodes: 11,
      parts: 10,
      triangles: 1164,
      maxDepth: 1,
      bounds: { min: [-2.5, -2, -3], max: [2.5, 2.5, 3], size: [5, 4.5, 6] },
      colors: [COLOR],
    });
  });

  it('版本向量变化（kitVersion）改变 irHash', () => {
    const ir = elevenShapeIR();
    expect(hashIR({ ...ir, kitVersion: 'clay-kit/3' })).not.toBe(hashIR(ir));
    expect(hashIR({ ...ir, version: 2 })).toBe(hashIR(ir));
  });
});

describe('kit 3+ 节点：三角面/AABB/版本门禁', () => {
  /** 4 个新节点的固定场景。 */
  function kit3IR(): ClayIR {
    return createIR(
      Group({
        children: [
          Cable({
            points: [
              [0, 0, 0],
              [4, 0, 0],
              [8, 2, 0],
            ],
            radius: 0.5,
            cap: 'round',
            capSegments: 2,
            radialSegments: 8,
            color: COLOR,
          }),
          Strap({
            points: [
              [0, 0, 0],
              [10, 0, 0],
              [10, 0, 4],
            ],
            width: 2,
            thickness: 0.4,
            color: COLOR,
          }),
          Frame({ width: 12, height: 6, cornerRadius: 2, rimWidth: 1, depth: 0.8, cornerSegments: 4, color: COLOR }),
          Coil({ radius: 2, wireRadius: 0.3, turns: 2, pitch: 1, color: COLOR }),
        ],
      }),
      palette(COLOR),
    );
  }

  it('三角面公式与渲染契约一致', () => {
    // cable：spans=2，radial=8，round capSegments=2 → 2*8*2 + 2*8*3 = 80。
    expect(cableTriangleCount(3, 8, 'round', 2)).toBe(80);
    expect(cableTriangleCount(3, 8, 'flat', 2)).toBe(48);
    expect(cableTriangleCount(3, 8, 'none', 2)).toBe(32);
    // strap：spans=2，flat → 2*8 + 4 = 20；none → 16。
    expect(strapTriangleCount(3, 'flat')).toBe(20);
    expect(strapTriangleCount(3, 'none')).toBe(16);
    // frame：N = 4*4*2 = 32 → 8*N = 256。
    expect(frameTriangleCount(4)).toBe(256);
    // coil：ceil(2*16)+1=33 点 → spans=32；flat → 32*12*2 + 24 = 792。
    expect(coilTriangleCount(2, 16, 12, 'flat', 4)).toBe(792);
    expect(nodeTriangleCount(Coil({ radius: 2, wireRadius: 0.3, turns: 2, pitch: 1, color: COLOR }) as never)).toBe(792);
  });

  it('computeStats 统计节点/部件/三角面与保守 AABB', () => {
    const stats = computeStats(kit3IR());
    expect(stats.nodes).toBe(5);
    expect(stats.parts).toBe(4);
    // cable 80 + strap 20 + frame 256 + coil 792。
    expect(stats.triangles).toBe(80 + 20 + 256 + 792);
    const cable = computeStats(
      createIR(
        Group({
          children: [Cable({ points: [[0, 0, 0], [10, 0, 0]], radius: 0.5, color: COLOR })],
        }),
        palette(COLOR),
      ),
    );
    expect(cable.bounds.min).toEqual([-0.5, -0.5, -0.5]);
    expect(cable.bounds.max).toEqual([10.5, 0.5, 0.5]);
    const strap = computeStats(
      createIR(
        Group({
          children: [Strap({ points: [[0, 0, 0], [10, 0, 0]], width: 2, thickness: 0.4, color: COLOR })],
        }),
        palette(COLOR),
      ),
    );
    // 截面外接圆半径 = hypot(width/2, thickness/2) ≈ 1.0198。
    expect(strap.bounds.min[1]).toBeCloseTo(-1.0198, 4);
    expect(strap.bounds.max[1]).toBeCloseTo(1.0198, 4);
    const frame = computeStats(
      createIR(Group({ children: [Frame({ width: 12, height: 6, cornerRadius: 2, rimWidth: 1, depth: 0.8, color: COLOR })] }), palette(COLOR)),
    );
    expect(frame.bounds.min).toEqual([-6, -3, -0.4]);
    expect(frame.bounds.max).toEqual([6, 3, 0.4]);
    const coil = computeStats(
      createIR(Group({ children: [Coil({ radius: 2, wireRadius: 0.3, turns: 2, pitch: 1, color: COLOR })] }), palette(COLOR)),
    );
    expect(coil.bounds.min).toEqual([-2.3, -1.3, -2.3]);
    expect(coil.bounds.max).toEqual([2.3, 1.3, 2.3]);
  });

  it('规范化幂等（4 位量化/默认值）', () => {
    const ir = kit3IR();
    expect(normalizeIR(JSON.parse(JSON.stringify(ir)))).toEqual(ir);
  });

  it('旧 kitVersion 拒绝新节点，旧 IR 继续可读', () => {
    const cable = Cable({ points: [[0, 0, 0], [1, 0, 0]], radius: 0.2, color: COLOR });
    expect(() => createIR(Group({ children: [cable] }), palette(COLOR), 'clay-kit/2')).toThrow(/clay-kit\/3/u);
    const legacy = JSON.parse(JSON.stringify(kit3IR())) as { kitVersion: string };
    legacy.kitVersion = 'clay-kit/2';
    expect(() => normalizeIR(legacy)).toThrow(/clay-kit\/3/u);
    // 旧 11 节点场景在 clay-kit/2 下仍可规范化。
    const old = createIR(Group({ children: [Box({ size: [2, 2, 2], color: COLOR })] }), palette(COLOR), 'clay-kit/2');
    expect(normalizeIR(JSON.parse(JSON.stringify(old)))).toEqual(old);
  });
});
