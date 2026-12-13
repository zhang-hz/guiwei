/**
 * 编译管线单测：合法/失败阶段/预算/尺寸/确定性/诊断。
 *
 * 注意：依赖 `dist/sandbox-child.js` 与 `@guiwei/clay-kit` 的 `dist/runtime.cjs`（先执行
 * `pnpm --filter @guiwei/clay-compiler build` 与 `pnpm --filter @guiwei/clay-kit build`）。
 */
import { describe, expect, it } from 'vitest';

import { compile } from './compile.js';
import { CLAY_CODES } from './errors.js';
import { CLAY_LIMITS } from './types.js';
import { VALID_BOX_SOURCE, sourceWithImport, wrapRecipe } from './__fixtures__/sources.js';

describe('compile 合法路径', () => {
  it('合法配方：ok/stage/irHash/paletteRemap/stats/versions/双跑', async () => {
    const result = await compile({ source: VALID_BOX_SOURCE, color: '#D8C7B2', size: [20, 20, 20] });
    expect(result.ok).toBe(true);
    expect(result.stage).toBe('done');
    expect(result.sourceHash).toMatch(/^[0-9a-f]{64}$/u);
    expect(result.irHash).toMatch(/^[0-9a-f]{64}$/u);
    expect(result.irJson).toBeDefined();
    expect(result.stats?.parts).toBe(3);
    expect(result.stats?.nodes).toBeGreaterThanOrEqual(4);
    expect(result.stats?.triangles).toBeGreaterThan(0);
    expect(result.stats?.irBytes).toBeGreaterThan(0);
    expect(result.versions.kitVersion).toBe('clay-kit/3');
    expect(result.versions.compilerVersion).toBe('clay-compiler/2');
    expect(result.sandboxMode).toBe('vm-only');
    expect(result.runs).toBe(2);
    expect(result.paletteRemap?.some((entry) => entry.kind === 'primary')).toBe(true);
    expect(result.paletteRemap?.some((entry) => entry.kind === 'semantic' && entry.key === 'paper')).toBe(true);
    // 编译器不再接受 cue/meta/kit 运行时注入字段。
    expect(result).not.toHaveProperty('kitRuntimeMode');
  }, 60_000);

  it('确定性：同一 source/输入两次编译 irHash 相同', async () => {
    const first = await compile({ source: VALID_BOX_SOURCE, runCount: 1 });
    const second = await compile({ source: VALID_BOX_SOURCE, runCount: 1 });
    expect(first.ok).toBe(true);
    expect(second.ok).toBe(true);
    expect(first.irHash).toBe(second.irHash);
    expect(first.irJson).toBe(second.irJson);
    expect(first.paletteRemap).toEqual(second.paletteRemap);
  }, 60_000);

  it('不同颜色产生不同 irHash（palette 进 IR）', async () => {
    const warm = await compile({ source: VALID_BOX_SOURCE, color: '#d8c7b2', runCount: 1 });
    const cool = await compile({ source: VALID_BOX_SOURCE, color: '#8fa9c2', runCount: 1 });
    expect(warm.ok && cool.ok).toBe(true);
    expect(warm.irHash).not.toBe(cool.irHash);
  }, 60_000);

  it('无 @clay-meta 的配方照常编译（编译期无类别路由）', async () => {
    const result = await compile({ source: VALID_BOX_SOURCE, runCount: 1 });
    expect(result.ok).toBe(true);
  }, 60_000);
});

describe('compile 失败阶段与诊断', () => {
  it('非法 import → stage=lint + CLAY_IMPORT_FORBIDDEN + 源码位置', async () => {
    const result = await compile({ source: sourceWithImport("import fs from 'node:fs';"), runCount: 1 });
    expect(result.ok).toBe(false);
    expect(result.stage).toBe('lint');
    const issue = result.issues.find((entry) => entry.code === CLAY_CODES.importForbidden);
    expect(issue).toBeDefined();
    expect(issue?.path).toMatch(/^L\d+:C\d+$/u);
    expect(result.ir).toBeUndefined();
  });

  it('语法错误 → stage=parse + CLAY_SYNTAX_ERROR + L/C 定位', async () => {
    const result = await compile({ source: 'export default function recipe(props) { return (<Group>; }', runCount: 1 });
    expect(result.ok).toBe(false);
    expect(result.stage).toBe('parse');
    const issue = result.issues.find((entry) => entry.code === CLAY_CODES.syntaxError);
    expect(issue?.path).toMatch(/^L\d+:C\d+$/u);
  });

  it('沙箱求值失败（非法 kit 参数）→ stage=eval + CLAY_* 码', async () => {
    const source = wrapRecipe(
      'export default function recipe(props) { return (<Group><Box size={[-1, 2, 3]} color={props.color} /><Box size={[2, 2, 2]} color={props.color} /><Box size={[2, 2, 2]} position={[0, 5, 0]} color={props.color} /></Group>); }',
    );
    const result = await compile({ source, runCount: 1 });
    expect(result.ok).toBe(false);
    expect(result.stage).toBe('eval');
    expect(result.issues.some((entry) => entry.code.startsWith('CLAY_'))).toBe(true);
  }, 60_000);

  it('输入非法（color/size/seed/单位边界）→ stage=precheck 且不启动沙箱', async () => {
    const cases = [
      { color: 'red' },
      { size: [20, 20] as unknown as [number, number, number] },
      { size: [0.5, 20, 20] as [number, number, number] },
      { size: [501, 20, 20] as [number, number, number] },
      { seed: -1 },
    ];
    for (const patch of cases) {
      const result = await compile({ source: VALID_BOX_SOURCE, runCount: 1, ...patch });
      expect(result.ok).toBe(false);
      expect(result.stage).toBe('precheck');
      expect(result.runs).toBe(0);
      expect(result.issues.every((entry) => entry.code.startsWith('CLAY_'))).toBe(true);
    }
  });

  it('AST helper 预算 → stage=lint + CLAY_BUDGET_HELPERS', async () => {
    const helpers = Array.from({ length: CLAY_LIMITS.maxHelpers + 1 }, (_, index) => `const helper${index} = () => 1;`).join('\n');
    const source = wrapRecipe(`${helpers}\nexport default function recipe(props) { return (<Group />); }`);
    const result = await compile({ source, runCount: 1 });
    expect(result.ok).toBe(false);
    expect(result.stage).toBe('lint');
    expect(result.issues.map((entry) => entry.code)).toContain(CLAY_CODES.budgetHelpers);
  });

  it('尺寸越界 → stage=gates；path/meta 可定位到轴', async () => {
    const source = wrapRecipe(
      'export default function recipe(props) { return (<Group><Box size={[2, 2, 2]} color={props.color} /><Box size={[1, 1, 1]} position={[0, 2, 0]} color={shade(props.color, 0.2)} /><Box size={[1, 1, 1]} position={[0, 3, 0]} color={palette().paper} /></Group>); }',
    );
    const result = await compile({ source, size: [20, 20, 20], runCount: 1 });
    expect(result.ok).toBe(false);
    expect(result.stage).toBe('gates');
    const issue = result.issues.find((entry) => entry.code === CLAY_CODES.sizeDeviation);
    expect(issue?.path).toMatch(/^root\.bbox\.size\[\d\]$/u);
    expect(issue?.meta?.['axis']).toMatch(/^[xyz]$/u);
    expect(typeof issue?.meta?.['tolerance']).toBe('number');
  }, 60_000);

  it('预算上限内的大尺寸目标可通过（三轴容差公式）', async () => {
    const source = wrapRecipe(
      'export default function recipe(props) { return (<Group><Box size={[18, 14, 18]} color={props.color} /><Box size={[16, 2, 16]} position={[0, 14.8, 0]} color={shade(props.color, 0.2)} /><Box size={[6, 1, 0.4]} position={[0, 8, 9.22]} color={palette().paper} /></Group>); }',
    );
    const result = await compile({ source, size: [20, 20, 20], runCount: 1 });
    expect(result.ok, JSON.stringify(result.issues)).toBe(true);
  }, 60_000);
});
