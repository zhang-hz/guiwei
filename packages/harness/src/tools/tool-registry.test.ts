/**
 * ToolRegistry 测试。
 *
 * 覆盖：DSH 三重契约校验（输入/输出 schema、副作用等级）、命名空间宿主授权、
 * 唯一性、自带 `tool.result.read`、缺失工具与重复声明。
 */
import { describe, expect, it } from 'vitest';

import { MemoryArtifactStore, SequenceIdGenerator } from '../store/memory.js';
import type { ToolDefinition } from '../contracts/tool.js';
import { createTestTool } from '../testing/__fixtures__/harness-fixtures.js';
import { TOOL_RESULT_READ_NAME, ToolContractError, ToolRegistry } from './tool-registry.js';

/** 构造注册表。 */
function createRegistry(): ToolRegistry {
  return new ToolRegistry(new MemoryArtifactStore(new SequenceIdGenerator('artifact_')));
}

describe('ToolRegistry.register', () => {
  it('注册合法工具并自动注册 tool.result.read', () => {
    const registry = createRegistry();
    const tool = createTestTool();
    registry.register(tool);
    expect(registry.has(tool.name)).toBe(true);
    expect(registry.has(TOOL_RESULT_READ_NAME)).toBe(true);
    expect(registry.size).toBe(2);
  });

  it('拒绝发布类副作用（发布永不在工具集）', () => {
    const registry = createRegistry();
    expect(() => registry.register(createTestTool({ sideEffect: 'publish' }))).toThrow(ToolContractError);
    expect(() => registry.register(createTestTool({ sideEffect: 'publish' }))).toThrow(/发布/);
  });

  it('拒绝重复工具名', () => {
    const registry = createRegistry();
    registry.register(createTestTool({ name: 'shape.lookup' }));
    expect(() => registry.register(createTestTool({ name: 'shape.lookup' }))).toThrow(/重复/);
  });

  it('拒绝非法工具名与非法命名空间', () => {
    const registry = createRegistry();
    expect(() => registry.register(createTestTool({ name: 'Shape Lookup' }))).toThrow(/不合法/);
    const invalidNamespace = createTestTool({ name: 'shape.lookup' });
    const broken = { ...invalidNamespace, namespace: 'forbidden' } as unknown as ToolDefinition;
    expect(() => registry.register(broken)).toThrow(/命名空间不合法/);
  });

  it('拒绝缺失契约字段与非法 timeout/retention', () => {
    const registry = createRegistry();
    const base = createTestTool({ name: 'shape.lookup' });
    expect(() => registry.register({ ...base, timeoutMs: 0 })).toThrow(/timeoutMs/);
    expect(() =>
      registry.register({ ...base, retention: { mode: 'head', maxChars: -1 } }),
    ).toThrow(/retention/);
    expect(() => registry.register({ ...base, description: '  ' })).toThrow(/缺少描述/);
    const noRender = { ...base, render: undefined } as unknown as ToolDefinition;
    expect(() => registry.register(noRender)).toThrow(/缺少 render/);
  });

  it('拒绝不受支持的 JSON Schema 关键字（fail closed）', () => {
    const registry = createRegistry();
    const base = createTestTool({ name: 'shape.lookup' });
    const broken = {
      ...base,
      inputSchema: { type: 'object', properties: { a: { $ref: '#/$defs/a' } } },
    } as unknown as ToolDefinition;
    expect(() => registry.register(broken)).toThrow(/不支持的 JSON Schema 关键字/);
  });

  it('registerAll 任一失败即整体失败（启动 fail fast）', () => {
    const registry = createRegistry();
    expect(() =>
      registry.registerAll([
        createTestTool({ name: 'shape.lookup' }),
        createTestTool({ name: 'shape.lookup' }),
      ]),
    ).toThrow(/重复/);
  });
});

describe('ToolRegistry.resolveVisible', () => {
  it('按宿主授权命名空间：runtime 不可见 production 工具', () => {
    const registry = createRegistry();
    registry.register(createTestTool({ name: 'shape.lookup', namespace: 'production' }));
    registry.register(createTestTool({ name: 'family.lexicon', namespace: 'shared.read' }));
    registry.register(createTestTool({ name: 'camera.capture', namespace: 'runtime' }));
    expect(registry.resolveVisible(['family.lexicon', 'camera.capture'], 'runtime')).toHaveLength(2);
    expect(() => registry.resolveVisible(['shape.lookup'], 'runtime')).toThrow(/不可用/);
    expect(registry.resolveVisible(['shape.lookup', 'family.lexicon'], 'production')).toHaveLength(2);
    expect(() => registry.resolveVisible(['camera.capture'], 'production')).toThrow(/不可用/);
  });

  it('缺失工具时报错而不是静默裁剪', () => {
    const registry = createRegistry();
    expect(() => registry.resolveVisible(['missing.tool'], 'runtime')).toThrow(/未注册/);
  });

  it('重复声明去重且保持声明顺序', () => {
    const registry = createRegistry();
    registry.register(createTestTool({ name: 'a.read' }));
    registry.register(createTestTool({ name: 'b.read' }));
    const resolved = registry.resolveVisible(['b.read', 'a.read', 'b.read'], 'runtime');
    expect(resolved.map((tool) => tool.name)).toEqual(['b.read', 'a.read']);
  });
});

describe('ToolRegistry.list', () => {
  it('列出注册工具（含自带工具）', () => {
    const registry = createRegistry();
    registry.register(createTestTool({ name: 'a.read' }));
    expect(registry.list().map((tool) => tool.name)).toContain('a.read');
    expect(registry.list().map((tool) => tool.name)).toContain(TOOL_RESULT_READ_NAME);
  });
});
