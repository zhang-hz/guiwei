/**
 * IR v2 基础形状在编译层的接入测试。
 *
 * 覆盖：normalizeScene 接受 11 类节点并补默认值、非法新增参数拒绝、measureScene 的新形状
 * AABB/三角面口径，以及包含 Plate/Wedge/Capsule/Tube 与既有 7 类形状的配方经包运行时真实编译。
 */

import { describe, expect, it } from 'vitest';

import { safeParseClayIR } from '@guiwei/shared/schemas/clay-ir';

import { measureScene, localAabbOf, estimateTriangles } from './measure.js';
import { normalizeScene } from './normalize.js';
import { compile } from './compile.js';
import type { ClayNode, ClayScene } from './types.js';

const KIT = 'clay-kit/3';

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

/** 包装为完整 IR。 */
function wrap(children: readonly ClayNode[]): ClayScene {
  return {
    format: 'guiwei.clay.scene',
    version: 2,
    kitVersion: KIT,
    units: 'cm',
    palette: { ...PALETTE },
    root: { kind: 'group', children: [...children] },
  } as ClayScene;
}

/** 新形状节点（完整参数）。 */
const NODES: readonly ClayNode[] = [
  {
    kind: 'box',
    size: [4, 2, 6],
    radius: 0,
    chamfer: 0.4,
    smoothness: 3,
    material: { color: PALETTE.primary },
  },
  {
    kind: 'sphere',
    radius: 2,
    widthSegments: 12,
    heightSegments: 8,
    thetaStart: 0,
    thetaLength: 1.5708,
    material: { color: PALETTE.secondary },
  },
  {
    kind: 'circle',
    radius: 2,
    innerRadius: 1,
    segments: 16,
    material: { color: PALETTE.paper },
  },
  {
    kind: 'plate',
    points: [[-2, -2], [2, -2], [2, 2], [-2, 2]],
    holes: [[[-1, -1], [1, -1], [1, 1], [-1, 1]]],
    thickness: 0.8,
    material: { color: PALETTE.accent },
  },
  {
    kind: 'wedge',
    size: [4, 3],
    height: 2,
    frontHeight: 0.5,
    material: { color: PALETTE.ink },
  },
  {
    kind: 'capsule',
    radius: 1,
    length: 2,
    radialSegments: 16,
    capSegments: 6,
    material: { color: PALETTE.dark },
  },
  {
    kind: 'tube',
    outerRadius: 2,
    innerRadius: 1.2,
    height: 3,
    segments: 16,
    material: { color: PALETTE.rubber },
  },
];

describe('normalizeScene / measureScene 新形状', () => {
  it('接受 11 类节点并补默认值', () => {
    const raw = {
      format: 'guiwei.clay.scene',
      version: 2,
      kitVersion: KIT,
      units: 'cm',
      palette: { ...PALETTE },
      root: {
        kind: 'group',
        children: [
          { kind: 'box', size: [2, 2, 2], material: { color: '#d8c7b2' } },
          { kind: 'sphere', radius: 2, material: { color: '#d8c7b2' } },
          { kind: 'circle', radius: 2, material: { color: '#d8c7b2' } },
          {
            kind: 'plate',
            points: [[-2, -2], [2, -2], [2, 2], [-2, 2]],
            thickness: 0.8,
            material: { color: '#d8c7b2' },
          },
          { kind: 'wedge', size: [2, 2], material: { color: '#d8c7b2' } },
          { kind: 'capsule', radius: 1, length: 2, material: { color: '#d8c7b2' } },
          { kind: 'tube', outerRadius: 2, innerRadius: 1, height: 2, material: { color: '#d8c7b2' } },
        ],
      },
    };
    const result = normalizeScene(raw, KIT);
    expect(result.ok, JSON.stringify(result.issues)).toBe(true);
    const children = result.scene?.root.kind === 'group' ? result.scene.root.children : [];
    const box = children[0];
    expect(box?.kind === 'box' ? box.chamfer : -1).toBe(0);
    const sphere = children[1];
    expect(sphere?.kind === 'sphere' ? sphere.thetaStart : -1).toBe(0);
    expect(sphere?.kind === 'sphere' ? sphere.thetaLength : -1).toBeCloseTo(Math.PI, 3);
    const circle = children[2];
    expect(circle?.kind === 'circle' ? circle.innerRadius : -1).toBe(0);
    const plate = children[3];
    expect(plate?.kind === 'plate' ? plate.holes : null).toEqual([]);
    const wedge = children[4];
    expect(wedge?.kind === 'wedge' ? wedge.frontHeight : -1).toBe(0);
    const capsule = children[5];
    expect(capsule?.kind === 'capsule' ? capsule.capSegments : -1).toBe(8);
    const tube = children[6];
    expect(tube?.kind === 'tube' ? tube.segments : -1).toBe(24);
  });

  it('非法新增参数被拒绝（不做猜测修正）', () => {
    const base = () => ({
      format: 'guiwei.clay.scene',
      version: 2,
      kitVersion: KIT,
      units: 'cm',
      palette: { ...PALETTE },
      root: {
        kind: 'group',
        children: [{ kind: 'box', size: [2, 2, 2], radius: 1, chamfer: 0.2, material: { color: '#d8c7b2' } }],
      },
    });
    expect(normalizeScene(base(), KIT).ok).toBe(false);
    const badSphere = base() as unknown as { root: { children: unknown[] } };
    badSphere.root.children = [
      { kind: 'sphere', radius: 2, thetaStart: 2, thetaLength: 2, material: { color: '#d8c7b2' } },
    ];
    expect(normalizeScene(badSphere, KIT).ok).toBe(false);
    const badTube = base() as unknown as { root: { children: unknown[] } };
    badTube.root.children = [
      { kind: 'tube', outerRadius: 2, innerRadius: 2, height: 2, material: { color: '#d8c7b2' } },
    ];
    expect(normalizeScene(badTube, KIT).ok).toBe(false);
    const badPlate = base() as unknown as { root: { children: unknown[] } };
    badPlate.root.children = [
      {
        kind: 'plate',
        points: [[0, 0], [4, 4], [4, 0], [0, 4]],
        thickness: 0.8,
        material: { color: '#d8c7b2' },
      },
    ];
    expect(normalizeScene(badPlate, KIT).ok).toBe(false);
  });

  it('AABB 与三角面公式和 Kit 一致', () => {
    const scene = wrap(NODES);
    const measurement = measureScene(scene);
    expect(measurement.parts).toHaveLength(NODES.length);
    expect(measurement.triangles).toBe(NODES.reduce((sum, node) => sum + estimateTriangles(node), 0));
    const plate = NODES[3];
    expect(plate?.kind === 'plate' ? localAabbOf(plate) : null).toEqual({
      min: [-2, -2, -0.4],
      max: [2, 2, 0.4],
    });
    const wedge = NODES[4];
    expect(wedge?.kind === 'wedge' ? localAabbOf(wedge) : null).toEqual({
      min: [-2, -1, -1.5],
      max: [2, 1, 1.5],
    });
    const capsule = NODES[5];
    expect(capsule?.kind === 'capsule' ? localAabbOf(capsule) : null).toEqual({
      min: [-1, -2, -1],
      max: [1, 2, 1],
    });
    const tube = NODES[6];
    expect(tube?.kind === 'tube' ? localAabbOf(tube) : null).toEqual({
      min: [-2, -1.5, -2],
      max: [2, 1.5, 2],
    });
  });
});

describe('compile：Plate/Wedge/Capsule/Tube 经包运行时', () => {
  it('5 部件配方编译通过并产出新节点', async () => {
    const source = `import { Capsule, Group, Plate, Tube, Wedge, shade, palette } from '@guiwei/clay-kit';

export default function recipe(props) {
  return (
    <Group>
      <Wedge size={[16, 16]} height={6} position={[0, 4, 0]} color={props.color} />
      <Tube outerRadius={2} innerRadius={1.2} height={4} position={[8, 6, 0]} color={shade(props.color, -0.3)} />
      <Capsule radius={1.5} length={4} position={[0, 10, 0]} color={palette().ink} />
      <Plate
        points={[[-2, -1], [2, -1], [2, 1], [-2, 1]]}
        holes={[[[-0.8, -0.4], [0.8, -0.4], [0.8, 0.4], [-0.8, 0.4]]]}
        thickness={0.5}
        position={[0, 10, 1.5]}
        color={shade(props.color, 0.3)}
      />
      <Capsule radius={1} length={2} position={[-6, 8, 0]} color={palette().paper} />
    </Group>
  );
}
`;
    const result = await compile({ source, color: '#D8C7B2', runCount: 1 });
    expect(result.ok, JSON.stringify(result.issues)).toBe(true);
    expect(result.stats?.parts).toBe(5);
    const kinds = new Set<string>();
    const visit = (node: ClayNode | undefined): void => {
      if (node === undefined) return;
      kinds.add(node.kind);
      if (node.kind === 'group') node.children.forEach(visit);
    };
    visit(result.ir?.root);
    expect([...kinds].sort()).toEqual(['capsule', 'group', 'plate', 'tube', 'wedge']);
  }, 60_000);

  it('旧 7 类形状（Box/Cyl/Sphere/Lathe/Torus/Circle + Group）编译通过', async () => {
    const source = `import { Box, Circle, Cyl, Group, Lathe, Sphere, Torus, palette, shade } from '@guiwei/clay-kit';

export default function recipe(props) {
  return (
    <Group>
      <Box size={[16, 8, 16]} color={props.color} />
      <Cyl radius={3} height={10} position={[9, 5, 0]} color={shade(props.color, 0.18)} />
      <Sphere radius={2} position={[-9, 4, 0]} color={shade(props.color, -0.16)} />
      <Lathe points={[[0, 0], [2, 0], [2, 4], [0, 4]]} position={[0, 8, 0]} color={palette().ink} />
      <Torus radius={3} tube={0.6} position={[0, 2, 9]} color={palette().rubber} />
      <Circle radius={2} position={[0, 5, 8.4]} color={palette().glow} />
    </Group>
  );
}
`;
    const result = await compile({ source, color: '#D8C7B2', size: [24, 20, 24], runCount: 1 });
    expect(result.ok, JSON.stringify(result.issues)).toBe(true);
    const kinds = new Set<string>();
    const visit = (node: ClayNode | undefined): void => {
      if (node === undefined) return;
      kinds.add(node.kind);
      if (node.kind === 'group') node.children.forEach(visit);
    };
    visit(result.ir?.root);
    expect([...kinds].sort()).toEqual(['box', 'circle', 'cylinder', 'group', 'lathe', 'sphere', 'torus']);
  }, 60_000);
});

describe('形状参数边界与 schema 一致性', () => {
  /** 构造完整 IR 外壳。 */
  function scene(children: readonly unknown[]): unknown {
    return {
      format: 'guiwei.clay.scene',
      version: 2,
      kitVersion: KIT,
      units: 'cm',
      palette: { ...PALETTE },
      root: { kind: 'group', children },
    };
  }

  /** 各形状接近上限/下限的合法参数（π/2π 用精确值，量化后必须仍在 schema 内）。 */
  function boundaryChildren(): unknown[] {
    return [
      { kind: 'box', size: [4, 2, 6], chamfer: 1.9, smoothness: 6, material: { color: PALETTE.primary, roughness: 1, metalness: 1, opacity: 1 } },
      { kind: 'cylinder', radius: 99, radiusTop: 98.99999, height: 0.00001, segments: 96, material: { color: PALETTE.secondary } },
      { kind: 'sphere', radius: 99, widthSegments: 96, heightSegments: 96, thetaStart: 0, thetaLength: Math.PI, material: { color: PALETTE.accent } },
      { kind: 'sphere', radius: 0.00001, widthSegments: 3, heightSegments: 2, thetaStart: Math.PI, thetaLength: 0.00001, material: { color: PALETTE.paper } },
      { kind: 'lathe', points: [[0, -99], [99, 0], [0, 99]], segments: 96, material: { color: PALETTE.ink } },
      { kind: 'torus', radius: 3, tube: 0.6, radialSegments: 48, tubularSegments: 128, material: { color: PALETTE.dark } },
      { kind: 'torus', radius: 99, tube: 0.00001, arc: Math.PI * 2, radialSegments: 3, tubularSegments: 3, material: { color: PALETTE.rubber } },
      { kind: 'circle', radius: 99, innerRadius: 98.9999, segments: 96, material: { color: PALETTE.glow } },
      { kind: 'plate', points: [[-99, -99], [99, -99], [99, 99], [-99, 99]], holes: [[[-1, -1], [1, -1], [1, 1], [-1, 1]]], thickness: 0.00001, material: { color: PALETTE.primary } },
      { kind: 'wedge', size: [99, 98.99999], height: 99, frontHeight: 98.9999, material: { color: PALETTE.secondary } },
      { kind: 'capsule', radius: 0.00001, length: 99, radialSegments: 96, capSegments: 32, material: { color: PALETTE.accent } },
      { kind: 'tube', outerRadius: 99, innerRadius: 98.9999, height: 0.00001, segments: 96, material: { color: PALETTE.paper } },
    ];
  }

  /** 收集指定 kind 的节点。 */
  function nodesOfKind(root: ClayNode, kind: ClayNode['kind']): ClayNode[] {
    const found: ClayNode[] = [];
    const visit = (node: ClayNode): void => {
      if (node.kind === kind) found.push(node);
      if (node.kind === 'group') node.children.forEach(visit);
    };
    visit(root);
    return found;
  }

  it('11 类形状默认/接近上限参数经 normalize 后 safeParseClayIR 通过', () => {
    const result = normalizeScene(scene(boundaryChildren()), KIT);
    expect(result.ok, JSON.stringify(result.issues)).toBe(true);
    const normalized = result.scene;
    expect(normalized).not.toBeNull();
    expect(safeParseClayIR(normalized)).not.toBeNull();

    const torusArcs = nodesOfKind(normalized.root, 'torus').map((node) =>
      node.kind === 'torus' ? node.arc : -1,
    );
    expect(torusArcs).toEqual([6.2831, 6.2831]);
    expect(torusArcs.every((arc) => arc <= Math.PI * 2)).toBe(true);

    const sphereLengths = nodesOfKind(normalized.root, 'sphere').map((node) =>
      node.kind === 'sphere' ? node.thetaLength : -1,
    );
    expect(sphereLengths).toEqual([3.1415, 0.0001]);
    expect(sphereLengths.every((length) => length <= Math.PI)).toBe(true);
  });

  it('真正超限的参数仍被拒绝（不因量化容差放行）', () => {
    const cases: unknown[] = [
      { kind: 'torus', radius: 2, tube: 0.5, arc: Math.PI * 2 + 0.001, material: { color: PALETTE.primary } },
      { kind: 'torus', radius: 2, tube: 0.5, arc: 6.2832, material: { color: PALETTE.primary } },
      { kind: 'sphere', radius: 2, thetaStart: Math.PI + 0.001, material: { color: PALETTE.primary } },
      { kind: 'sphere', radius: 2, thetaLength: Math.PI + 0.001, material: { color: PALETTE.primary } },
      { kind: 'cylinder', radius: 2, height: 4, material: { color: PALETTE.primary, opacity: 1.001 } },
      { kind: 'cylinder', radius: 2, height: 4, material: { color: PALETTE.primary, roughness: 1.001 } },
      { kind: 'box', size: [0, 2, 2], material: { color: PALETTE.primary } },
      { kind: 'cylinder', radius: 2, height: 0, material: { color: PALETTE.primary } },
    ];
    for (const part of cases) {
      expect(normalizeScene(scene([part]), KIT).ok, JSON.stringify(part)).toBe(false);
    }
  });

  it('默认与显式 2π 的全环 Torus 编译成功且 IR 可进入 drafting 门禁', async () => {
    const source = `import { Group, Torus, palette } from '@guiwei/clay-kit';

export default function recipe(props) {
  return (
    <Group>
      <Torus radius={3} tube={0.6} position={[0, 2, 9]} color={palette().rubber} />
      <Torus radius={2} tube={0.4} arc={Math.PI * 2} position={[0, 2, -9]} color={palette().ink} />
    </Group>
  );
}
`;
    const result = await compile({ source, color: '#D8C7B2', runCount: 1 });
    expect(result.ok, JSON.stringify(result.issues)).toBe(true);
    expect(result.stats?.triangles).toBeGreaterThan(0);
    const parsed = safeParseClayIR(result.ir);
    expect(parsed).not.toBeNull();
    const torusArcs = nodesOfKind(parsed.root as unknown as ClayNode, 'torus').map((node) =>
      node.kind === 'torus' ? node.arc : -1,
    );
    expect(torusArcs).toHaveLength(2);
    expect(torusArcs).toEqual([6.2831, 6.2831]);
  }, 60_000);
});

describe('kit 3+ 新节点（cable/strap/frame/coil）', () => {
  /** 4 个新节点的完整参数。 */
  const NEW_NODES: readonly ClayNode[] = [
    {
      kind: 'cable',
      points: [[0, 0, 0], [4, 0, 0], [8, 2, 0]],
      radius: 0.5,
      cap: 'round',
      radialSegments: 8,
      capSegments: 2,
      material: { color: PALETTE.primary },
    },
    {
      kind: 'strap',
      points: [[0, 0, 0], [10, 0, 0]],
      width: 2,
      thickness: 0.4,
      up: [0, 1, 0],
      cap: 'flat',
      material: { color: PALETTE.secondary },
    },
    {
      kind: 'frame',
      width: 12,
      height: 6,
      cornerRadius: 2,
      rimWidth: 1,
      depth: 0.8,
      cornerSegments: 4,
      material: { color: PALETTE.ink },
    },
    {
      kind: 'coil',
      radius: 2,
      wireRadius: 0.3,
      turns: 2,
      pitch: 1,
      segmentsPerTurn: 16,
      radialSegments: 12,
      cap: 'round',
      capSegments: 2,
      handedness: 'left',
      material: { color: PALETTE.rubber },
    },
  ];

  /** 完整 IR 外壳（默认 kit 3）。 */
  function scene(children: readonly unknown[], kit: string = KIT): unknown {
    return {
      format: 'guiwei.clay.scene',
      version: 2,
      kitVersion: kit,
      units: 'cm',
      palette: { ...PALETTE },
      root: { kind: 'group', children },
    };
  }

  it('normalizeScene 接受 4 类新节点并按契约补默认值', () => {
    const raw = {
      format: 'guiwei.clay.scene',
      version: 2,
      kitVersion: KIT,
      units: 'cm',
      palette: { ...PALETTE },
      root: {
        kind: 'group',
        children: [
          { kind: 'cable', points: [[0, 0, 0], [1, 0, 0]], radius: 0.2, material: { color: '#d8c7b2' } },
          { kind: 'strap', points: [[0, 0, 0], [1, 0, 0]], width: 1, thickness: 0.2, material: { color: '#d8c7b2' } },
          { kind: 'frame', width: 4, height: 2, rimWidth: 0.5, depth: 0.4, material: { color: '#d8c7b2' } },
          { kind: 'coil', radius: 1, wireRadius: 0.1, turns: 1, pitch: 0.5, material: { color: '#d8c7b2' } },
        ],
      },
    };
    const result = normalizeScene(raw, KIT);
    expect(result.ok, JSON.stringify(result.issues)).toBe(true);
    const children = result.scene?.root.kind === 'group' ? result.scene.root.children : [];
    expect(children[0]).toMatchObject({ kind: 'cable', cap: 'flat', radialSegments: 12, capSegments: 4 });
    expect(children[1]).toMatchObject({ kind: 'strap', up: [0, 1, 0], cap: 'flat' });
    expect(children[2]).toMatchObject({ kind: 'frame', cornerRadius: 0, cornerSegments: 6 });
    expect(children[3]).toMatchObject({
      kind: 'coil',
      segmentsPerTurn: 16,
      radialSegments: 12,
      cap: 'flat',
      capSegments: 4,
      handedness: 'right',
    });
    expect(safeParseClayIR(result.scene)).not.toBeNull();
  });

  it('新节点在 clay-kit/2 下被拒绝，旧 11 节点不变', () => {
    const result = normalizeScene(
      scene([{ kind: 'cable', points: [[0, 0, 0], [1, 0, 0]], radius: 0.2, material: { color: '#d8c7b2' } }], 'clay-kit/2'),
      'clay-kit/2',
    );
    expect(result.ok).toBe(false);
    expect(result.issues.some((issue) => issue.code === 'CLAY_VERSION_UNSUPPORTED' && issue.path.endsWith('.kind'))).toBe(true);
    // 旧节点在 clay-kit/2 下仍可规范化。
    const legacy = normalizeScene(
      scene([{ kind: 'box', size: [2, 2, 2], material: { color: '#d8c7b2' } }], 'clay-kit/2'),
      'clay-kit/2',
    );
    expect(legacy.ok).toBe(true);
  });

  it('退化/越界参数被拒绝（不静默修正）', () => {
    const cases: unknown[] = [
      { kind: 'cable', points: [[0, 0, 0], [0, 0, 0]], radius: 0.2, material: { color: '#d8c7b2' } },
      { kind: 'cable', points: [[0, 0, 0], [1, 0, 0]], radius: 0, material: { color: '#d8c7b2' } },
      { kind: 'strap', points: [[0, 0, 0], [0, 1, 0]], width: 1, thickness: 0.2, material: { color: '#d8c7b2' } },
      { kind: 'strap', points: [[0, 0, 0], [1, 0, 0]], width: 1, thickness: 0, material: { color: '#d8c7b2' } },
      { kind: 'frame', width: 10, height: 10, rimWidth: 5, depth: 1, material: { color: '#d8c7b2' } },
      { kind: 'frame', width: 10, height: 10, cornerRadius: 6, rimWidth: 1, depth: 1, material: { color: '#d8c7b2' } },
      { kind: 'coil', radius: 1, wireRadius: 0.1, turns: 20, pitch: 1, segmentsPerTurn: 64, material: { color: '#d8c7b2' } },
      { kind: 'coil', radius: 1, wireRadius: 0.1, turns: 0, pitch: 1, material: { color: '#d8c7b2' } },
    ];
    for (const part of cases) {
      expect(normalizeScene(scene([part]), KIT).ok, JSON.stringify(part)).toBe(false);
    }
  });

  it('measure：AABB 与三角面公式和 Kit 一致', () => {
    const measurement = measureScene(wrap(NEW_NODES));
    expect(measurement.parts.map((part) => part.kind)).toEqual(['cable', 'strap', 'frame', 'coil']);
    expect(measurement.triangles).toBe(NEW_NODES.reduce((sum, node) => sum + estimateTriangles(node), 0));
    // cable：3 点 spans=2，radial=8，round capSegments=2 → 2*8*2 + 2*8*3 = 80。
    expect(estimateTriangles(NEW_NODES[0] as ClayNode)).toBe(80);
    // strap：2 点 spans=1，flat → 8 + 4 = 12。
    expect(estimateTriangles(NEW_NODES[1] as ClayNode)).toBe(12);
    // frame：N=4*4*2=32 → 8*N = 256。
    expect(estimateTriangles(NEW_NODES[2] as ClayNode)).toBe(256);
    // coil：ceil(2*16)+1=33 点 spans=32，round → 32*12*2 + 2*12*3 = 840。
    expect(estimateTriangles(NEW_NODES[3] as ClayNode)).toBe(840);

    const cable = localAabbOf(NEW_NODES[0] as ClayNode);
    expect(cable).toEqual({ min: [-0.5, -0.5, -0.5], max: [8.5, 2.5, 0.5] });
    const frame = localAabbOf(NEW_NODES[2] as ClayNode);
    expect(frame).toEqual({ min: [-6, -3, -0.4], max: [6, 3, 0.4] });
    const coil = localAabbOf(NEW_NODES[3] as ClayNode);
    expect(coil).toEqual({ min: [-2.3, -1.3, -2.3], max: [2.3, 1.3, 2.3] });
  });

  it('4 部件配方经包运行时与白名单编译通过', async () => {
    const source = `import { Cable, Coil, Frame, Group, Strap, palette, shade } from '@guiwei/clay-kit';

export default function recipe(props) {
  return (
    <Group>
      <Cable points={[[-6, 0, 0], [0, 2, 0], [6, 0, 0]]} radius={0.4} position={[0, 2, 0]} color={props.color} />
      <Strap
        points={[[-5, 0, 0], [0, 4, 0], [5, 0, 0]]}
        width={1.2}
        thickness={0.3}
        up={[0, 0, 1]}
        position={[0, 10, 0]}
        color={shade(props.color, -0.2)}
      />
      <Frame
        width={8}
        height={5}
        cornerRadius={1.5}
        rimWidth={0.8}
        depth={0.6}
        position={[0, 14, 0]}
        color={palette().ink}
      />
      <Coil radius={2} wireRadius={0.25} turns={2} pitch={0.6} position={[0, 4, 6]} color={palette().rubber} />
    </Group>
  );
}
`;
    const result = await compile({ source, color: '#D8C7B2', size: [12, 16, 10], runCount: 1 });
    expect(result.ok, JSON.stringify(result.issues)).toBe(true);
    expect(result.stats?.parts).toBe(4);
    const kinds = new Set<string>();
    const visit = (node: ClayNode | undefined): void => {
      if (node === undefined) return;
      kinds.add(node.kind);
      if (node.kind === 'group') node.children.forEach(visit);
    };
    visit(result.ir?.root);
    expect([...kinds].sort()).toEqual(['cable', 'coil', 'frame', 'group', 'strap']);
    // 编译产物仍满足共享 schema（kit 3 + 新节点）。
    expect(safeParseClayIR(result.ir)).not.toBeNull();
    expect(result.ir?.kitVersion).toBe('clay-kit/3');
  }, 60_000);

  it('字符串枚举属性（cap/handedness）在白名单内，其他字符串仍拒绝', async () => {
    const allowed = `import { Cable, Group } from '@guiwei/clay-kit';

export default function recipe(props) {
  return (
    <Group>
      <Cable points={[[0, 0, 0], [6, 0, 0]]} radius={0.3} cap="round" color={props.color} />
    </Group>
  );
}
`;
    const result = await compile({ source: allowed, color: '#D8C7B2', size: [7, 2, 2], runCount: 1 });
    expect(result.ok, JSON.stringify(result.issues)).toBe(true);
    expect(result.ir?.root.kind === 'group' ? result.ir.root.children[0] : null).toMatchObject({ kind: 'cable', cap: 'round' });

    const rejected = `import { Group } from '@guiwei/clay-kit';

export default function recipe(props) {
  return (
    <Group>
      <Group rotationDeg={[0, 0, 0]} color="red" />
    </Group>
  );
}
`;
    const bad = await compile({ source: rejected, color: '#D8C7B2', runCount: 1 });
    expect(bad.ok).toBe(false);
  });
});
