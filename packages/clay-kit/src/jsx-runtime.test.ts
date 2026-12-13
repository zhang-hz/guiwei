/**
 * JSX automatic runtime 测试。
 *
 * 覆盖：jsx/jsxs 组件调用、children 展平、Fragment 语义、jsxDEV 等价性、key 不进入 IR。
 */
import { describe, expect, it } from 'vitest';

import { Box, Group } from './components.js';
import { Fragment, jsx, jsxDEV, jsxs } from './jsx-runtime.js';

const COLOR = '#cbbba1';

describe('jsx-runtime', () => {
  it('jsx 调用组件直接返回 IR 节点', () => {
    const node = jsx(Box, { size: [1, 1, 1], color: COLOR });
    expect(node.kind).toBe('box');
    expect((node as { material: { color: string } }).material.color).toBe(COLOR);
  });

  it('jsxs 多子节点由 Group 展平', () => {
    const node = jsxs(Group, {
      children: [Box({ size: [1, 1, 1], color: COLOR }), [Box({ size: [2, 2, 2], color: COLOR })]],
    });
    expect(node.kind).toBe('group');
    expect((node as { children: unknown[] }).children).toHaveLength(2);
  });

  it('Fragment 返回子节点数组（运行时）', () => {
    const fragment = Fragment({
      children: [Box({ size: [1, 1, 1], color: COLOR }), Box({ size: [2, 2, 2], color: COLOR })],
    });
    expect(Array.isArray(fragment)).toBe(true);
    expect((fragment as unknown as unknown[]).length).toBe(2);
  });

  it('jsxDEV 与 jsx 语义一致', () => {
    const props = { size: [1, 1, 1] as const, color: COLOR };
    expect(jsxDEV(Box, props)).toEqual(jsx(Box, props));
    expect(jsxDEV(Box, props, 'k', true, {}, {})).toEqual(jsx(Box, props));
  });

  it('key 不进入 IR（同 props 同结果）', () => {
    const props = { size: [1, 1, 1] as const, color: COLOR };
    expect(jsx(Box, props, 'a')).toEqual(jsx(Box, props, 'b'));
  });
});
