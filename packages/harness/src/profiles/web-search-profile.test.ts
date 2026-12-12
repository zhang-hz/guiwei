/**
 * web.search 工具契约与 Profile 白名单证据（REQ-0934、ADR-137）。
 *
 * 职责：在 Harness 侧验证：
 * - 共享工具注册表把 `web.search` 归类为只读共享读工具（不进发布/业务写分类）；
 * - 内置 Profile 白名单（ai.add_item / ai.complete_item / ai.model_author）包含 web.search；
 * - web.search 在 runtime 与 production 宿主均可见（只读命名空间不因宿主被裁剪）。
 */
import { AI_TOOL_REGISTRY } from '@guiwei/shared';
import { describe, expect, it } from 'vitest';

import { MemoryArtifactStore, SequenceIdGenerator } from '../store/memory.js';
import { createTestTool } from '../testing/__fixtures__/harness-fixtures.js';
import { ToolRegistry } from '../tools/tool-registry.js';
import { BUILTIN_PROFILE_DEFINITIONS } from './builtin.js';

describe('web.search 工具契约与 Profile 白名单（ADR-137）', () => {
  it('共享注册表声明为只读、共享读命名空间', () => {
    const definition = AI_TOOL_REGISTRY['web.search'];
    expect(definition.name).toBe('web.search');
    expect(definition.sideEffect).toBe('read');
    expect(definition.namespace).toBe('shared.read');
  });

  it('内置 Profile 白名单包含 web.search（add_item/complete_item/model_author）', () => {
    for (const profileId of ['ai.add_item', 'ai.complete_item', 'ai.model_author']) {
      const profile = BUILTIN_PROFILE_DEFINITIONS.find((item) => item.id === profileId);
      expect(profile, `缺少内置 Profile ${profileId}`).toBeDefined();
      expect(profile?.tools).toContain('web.search');
    }
  });

  it('web.search 在 runtime 与 production 宿主均可见（只读工具不被宿主裁剪）', () => {
    const tools = new ToolRegistry(new MemoryArtifactStore(new SequenceIdGenerator('artifact_')));
    tools.register(createTestTool({ name: 'web.search', namespace: 'shared.read' }));
    expect(tools.resolveVisible(['web.search'], 'runtime').map((tool) => tool.name)).toEqual(['web.search']);
    expect(tools.resolveVisible(['web.search'], 'production').map((tool) => tool.name)).toEqual([
      'web.search',
    ]);
  });
});
