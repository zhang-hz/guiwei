/**
 * Clay Kit 运行时（经典脚本）与 TypeScript 组件语义对拍。
 *
 * 职责：在 `node:vm` 中执行 `src/runtime.cjs`，对 11 类组件、`shade`/`palette` 与非法参数
 * 逐项与包内实现比较，防止沙箱运行时与 Kit 语义漂移。
 *
 * 边界：不执行用户 Source、不进入编译器沙箱子进程、不渲染；只验证运行时本身。
 */
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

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
import { palette, shade } from './palette.js';

const RUNTIME_SOURCE = readFileSync(new URL('./runtime.cjs', import.meta.url), 'utf8');
const PROPS = { color: '#d8c7b2', size: [20, 20, 20], seed: 1 };

/**
 * 在 vm context 中执行运行时与一段 recipe 体，返回 recipe 返回值。
 *
 * @param body recipe 函数体（返回 kit 节点）。
 * @returns 序列化后的节点对象。
 */
function evaluate(body: string): unknown {
  const context = vm.createContext(Object.create(null), {
    codeGeneration: { strings: false, wasm: false },
  });
  const boilerplate = [
    `var __propsJson = ${JSON.stringify(JSON.stringify(PROPS))};`,
    'var exports = {};',
    'var module = { exports: exports };',
    RUNTIME_SOURCE,
    'var kit = require("@guiwei/clay-kit");',
    `var __value = (function () { var props = JSON.parse(__propsJson); ${body} })();`,
    'var __out = JSON.stringify(__value);',
  ].join('\n');
  vm.runInContext(boilerplate, context, { timeout: 2_000 });
  return JSON.parse(context.__out as string);
}

/**
 * 在 vm 中执行表达式并返回结果。
 *
 * @param expression 表达式文本。
 * @returns 表达式值。
 */
function evaluateExpression(expression: string): unknown {
  return evaluate(`return ${expression};`);
}

describe('runtime：15 类组件与 Kit 逐字段一致', () => {
  const cases: readonly (readonly [string, () => unknown, string])[] = [
    ['Group', () => Group({ children: [Box({ size: [2, 2, 2], color: '#d8c7b2' })] }), 'kit.Group({ children: [kit.Box({ size: [2, 2, 2], color: props.color })] })'],
    ['Box 默认圆角', () => Box({ size: [4, 2, 6], color: '#d8c7b2' }), 'kit.Box({ size: [4, 2, 6], color: props.color })'],
    ['Box 倒角', () => Box({ size: [4, 2, 6], chamfer: 0.4, smoothness: 4, color: '#d8c7b2' }), 'kit.Box({ size: [4, 2, 6], chamfer: 0.4, smoothness: 4, color: props.color })'],
    [
      'Cyl 圆台',
      () => Cyl({ radius: 2, radiusTop: 1, height: 5, segments: 12, color: '#d8c7b2', rotationDeg: [0, 45, 0] }),
      'kit.Cyl({ radius: 2, radiusTop: 1, height: 5, segments: 12, color: props.color, rotationDeg: [0, 45, 0] })',
    ],
    [
      'Sphere 球缺',
      () => Sphere({ radius: 2, widthSegments: 12, heightSegments: 8, thetaStart: 0.2, thetaLength: 1.2, color: '#d8c7b2' }),
      'kit.Sphere({ radius: 2, widthSegments: 12, heightSegments: 8, thetaStart: 0.2, thetaLength: 1.2, color: props.color })',
    ],
    [
      'Lathe',
      () => Lathe({ points: [[0, 0], [2, 0], [2, 4], [0, 4]], segments: 16, color: '#d8c7b2' }),
      'kit.Lathe({ points: [[0, 0], [2, 0], [2, 4], [0, 4]], segments: 16, color: props.color })',
    ],
    [
      'Torus 圆弧',
      () => Torus({ radius: 3, tube: 0.5, radialSegments: 6, tubularSegments: 12, arc: Math.PI, color: '#d8c7b2' }),
      'kit.Torus({ radius: 3, tube: 0.5, radialSegments: 6, tubularSegments: 12, arc: Math.PI, color: props.color })',
    ],
    [
      'Circle 圆环片',
      () => Circle({ radius: 2, innerRadius: 1, segments: 16, color: '#d8c7b2' }),
      'kit.Circle({ radius: 2, innerRadius: 1, segments: 16, color: props.color })',
    ],
    [
      'Plate 带孔',
      () =>
        Plate({
          points: [[-2, -2], [2, -2], [2, 2], [-2, 2]],
          holes: [[[-1, -1], [1, -1], [1, 1], [-1, 1]]],
          thickness: 0.8,
          color: '#d8c7b2',
        }),
      'kit.Plate({ points: [[-2, -2], [2, -2], [2, 2], [-2, 2]], holes: [[[-1, -1], [1, -1], [1, 1], [-1, 1]]], thickness: 0.8, color: props.color })',
    ],
    [
      'Wedge 梯形',
      () => Wedge({ size: [4, 3], height: 2, frontHeight: 0.5, color: '#d8c7b2' }),
      'kit.Wedge({ size: [4, 3], height: 2, frontHeight: 0.5, color: props.color })',
    ],
    [
      'Capsule',
      () => Capsule({ radius: 1, length: 2, radialSegments: 16, capSegments: 6, color: '#d8c7b2' }),
      'kit.Capsule({ radius: 1, length: 2, radialSegments: 16, capSegments: 6, color: props.color })',
    ],
    [
      'Tube',
      () => Tube({ outerRadius: 2, innerRadius: 1.2, height: 3, segments: 16, color: '#d8c7b2' }),
      'kit.Tube({ outerRadius: 2, innerRadius: 1.2, height: 3, segments: 16, color: props.color })',
    ],
    [
      'Cable 圆帽',
      () => Cable({ points: [[0, 0, 0], [4, 0, 0], [8, 2, 0]], radius: 0.5, cap: 'round', radialSegments: 8, capSegments: 2, color: '#d8c7b2' }),
      'kit.Cable({ points: [[0, 0, 0], [4, 0, 0], [8, 2, 0]], radius: 0.5, cap: "round", radialSegments: 8, capSegments: 2, color: props.color })',
    ],
    [
      'Strap 显式 up',
      () => Strap({ points: [[0, 0, 0], [0, 4, 0], [4, 6, 0]], width: 1.2, thickness: 0.3, up: [0, 0, 1], color: '#d8c7b2' }),
      'kit.Strap({ points: [[0, 0, 0], [0, 4, 0], [4, 6, 0]], width: 1.2, thickness: 0.3, up: [0, 0, 1], color: props.color })',
    ],
    [
      'Frame 圆角框',
      () => Frame({ width: 12, height: 6, cornerRadius: 2, rimWidth: 1, depth: 0.8, cornerSegments: 4, color: '#d8c7b2' }),
      'kit.Frame({ width: 12, height: 6, cornerRadius: 2, rimWidth: 1, depth: 0.8, cornerSegments: 4, color: props.color })',
    ],
    [
      'Coil 左旋圆帽',
      () => Coil({ radius: 2, wireRadius: 0.3, turns: 2, pitch: 1, segmentsPerTurn: 8, radialSegments: 6, cap: 'round', capSegments: 2, handedness: 'left', color: '#d8c7b2' }),
      'kit.Coil({ radius: 2, wireRadius: 0.3, turns: 2, pitch: 1, segmentsPerTurn: 8, radialSegments: 6, cap: "round", capSegments: 2, handedness: "left", color: props.color })',
    ],
  ];

  for (const [label, expected, expression] of cases) {
    it(label, () => {
      expect(evaluateExpression(expression)).toEqual(JSON.parse(JSON.stringify(expected())));
    });
  }
});

describe('runtime：颜色与材质', () => {
  it('shade 与 Kit 同值（正负/边界）', () => {
    for (const amount of [-1, -0.5, -0.14, 0, 0.2, 0.5, 1]) {
      expect(evaluateExpression(`kit.shade("#d8c7b2", ${amount})`)).toBe(shade('#d8c7b2', amount));
    }
  });

  it('palette 使用 props.color 派生九色', () => {
    expect(evaluateExpression('kit.palette()')).toEqual(palette('#d8c7b2'));
  });

  it('emissive/opacity 与 Kit 同值', () => {
    expect(
      evaluateExpression('kit.Box({ size: [1, 1, 1], color: props.color, emissive: "#ffcf70", emissiveIntensity: 0.5, opacity: 0.4 })'),
    ).toEqual(
      JSON.parse(
        JSON.stringify(
          Box({ size: [1, 1, 1], color: '#d8c7b2', emissive: '#ffcf70', emissiveIntensity: 0.5, opacity: 0.4 }),
        ),
      ),
    );
  });

  it('非法参数抛 CLAY_* 前缀错误（不吞掉）', () => {
    expect(() => evaluateExpression('kit.Box({ size: [-1, 1, 1], color: props.color })')).toThrow(/CLAY_/u);
    expect(() => evaluateExpression('kit.Group({ children: [] })')).toThrow(/CLAY_/u);
    expect(() => evaluateExpression('kit.Tube({ outerRadius: 1, innerRadius: 1, color: props.color })')).toThrow(/CLAY_/u);
    expect(() => evaluateExpression('kit.shade(props.color, 2)')).toThrow(/CLAY_/u);
  });
});

describe('runtime：版本标记与新增节点错误', () => {
  it('__clayKitVersion 为 clay-kit/3', () => {
    expect(evaluateExpression('__clayKitVersion')).toBe('clay-kit/3');
  });

  it('新节点非法参数抛 CLAY_* 前缀错误（不静默修正）', () => {
    expect(() => evaluateExpression('kit.Cable({ points: [[0,0,0]], radius: 0.3, color: props.color })')).toThrow(/CLAY_/u);
    expect(() => evaluateExpression('kit.Cable({ points: [[0,0,0],[1,0,0]], radius: 0, color: props.color })')).toThrow(/CLAY_/u);
    expect(() =>
      evaluateExpression('kit.Strap({ points: [[0,0,0],[0,1,0]], width: 1, thickness: 0.2, color: props.color })'),
    ).toThrow(/CLAY_/u);
    expect(() =>
      evaluateExpression('kit.Frame({ width: 10, height: 10, rimWidth: 5, depth: 1, color: props.color })'),
    ).toThrow(/CLAY_/u);
    expect(() =>
      evaluateExpression('kit.Coil({ radius: 1, wireRadius: 0.1, turns: 20, pitch: 1, segmentsPerTurn: 64, color: props.color })'),
    ).toThrow(/CLAY_/u);
  });
});
