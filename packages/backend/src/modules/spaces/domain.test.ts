import { describe, expect, it } from 'vitest';

import { cellLabel, cellLabelScale, defaultStructure, sceneContentEtag } from './domain.js';

/**
 * 格位中文标签单测：确保展示文案可读且**不包含 raw cell_key 片段**（rc0 / rr0:c0 / cab-）。
 */
describe('cellLabel', () => {
  it('层板按分区/行列生成可读标签（多分区、多格行）', () => {
    expect(
      cellLabel(
        { sectionIndex: 0, rowIndex: 1, slotIndex: 0, kind: 'shelf' },
        { sectionCount: 2, slotCount: 2 },
      ),
    ).toBe('左区 · 第 2 层 · 左');
    expect(
      cellLabel(
        { sectionIndex: 1, rowIndex: 0, slotIndex: 2, kind: 'shelf' },
        { sectionCount: 3, slotCount: 4 },
      ),
    ).toBe('中区 · 第 1 层 · 第 3 格');
  });

  it('抽屉/挂衣区使用类型语义文案', () => {
    expect(
      cellLabel({ sectionIndex: 0, rowIndex: 2, slotIndex: 0, kind: 'drawer' }, { sectionCount: 1, slotCount: 1 }),
    ).toBe('抽屉 3');
    expect(
      cellLabel({ sectionIndex: 0, rowIndex: 0, slotIndex: 0, kind: 'hanging' }, { sectionCount: 1, slotCount: 1 }),
    ).toBe('挂衣区');
  });

  it('缺省结构规模回退为可读层级文案，绝不输出 raw cell_key', () => {
    const label = cellLabel({ sectionIndex: 0, rowIndex: 0, slotIndex: 1, kind: 'shelf' });
    expect(label).toBe('第 1 层');
    for (const raw of ['c0', 'c1', 'r0', 'rr0:c0', 'cab-']) {
      expect(label).not.toContain(raw);
    }
    expect(label).not.toMatch(/[a-z]+[0-9]+:[a-z]+[0-9]+/u);
  });

  it('cellLabelScale 从柜体结构取分区总数与行内格数', () => {
    const structure = defaultStructure('bookshelf');
    const scale = cellLabelScale(structure, { sectionIndex: 1, rowIndex: 0 });
    expect(scale.sectionCount).toBe(3);
    expect(scale.slotCount).toBe(1);
  });
});

/**
 * 场景 ETag 内容完整性：ETag 必须随场景聚合内容变化。
 *
 * 场景条件读旧数据根因：旧实现只取柜体 version/结构修订/counts，物品改名、容器叠放等
 * 不更新 cabinets 行的写操作不会换 ETag，客户端条件读命中 304 后复用旧场景。
 */
describe('sceneContentEtag', () => {
  const baseScene = () => ({
    cabinet: { id: 'cab-1', name: '衣柜', version: 3, room: { id: 'room-1', name: '主卧' } },
    cells: [{ key: 'cab-1:r0:c0', kind: 'shelf' }],
    containers: [{ id: 'container-1', name: '第一箱', placementLayer: 0 }],
    items: [{ id: 'item-1', name: '毛衣', cellKey: 'cab-1:r0:c0', quantity: 2 }],
    counts: { items: 1, containers: 1, cells: 1, inboxItems: 0, inboxContainers: 0 },
    generatedAt: '2026-01-01T00:00:00.000Z',
  });

  it('内容一致（仅 generatedAt 不同）时 ETag 稳定，可走 304', () => {
    const first = sceneContentEtag(baseScene());
    const second = sceneContentEtag({
      ...baseScene(),
      generatedAt: '2026-06-06T06:06:06.000Z',
    });
    expect(first).toBe(second);
    expect(first.startsWith('W/"')).toBe(true);
  });

  it('物品改名（不改变柜体行）时 ETag 必须变化', () => {
    const base = sceneContentEtag(baseScene());
    const renamed = sceneContentEtag({
      ...baseScene(),
      items: [{ id: 'item-1', name: '改后的毛衣', cellKey: 'cab-1:r0:c0', quantity: 2 }],
    });
    expect(renamed).not.toBe(base);
  });

  it('物品移动/数量/模型绑定变化时 ETag 必须变化', () => {
    const base = sceneContentEtag(baseScene());
    const moved = sceneContentEtag({
      ...baseScene(),
      items: [{ id: 'item-1', name: '毛衣', cellKey: 'cab-1:r1:c0', quantity: 2 }],
    });
    const counted = sceneContentEtag({
      ...baseScene(),
      items: [{ id: 'item-1', name: '毛衣', cellKey: 'cab-1:r0:c0', quantity: 1 }],
    });
    expect(moved).not.toBe(base);
    expect(counted).not.toBe(base);
  });

  it('容器改名/叠放移动与房间改名（不改变柜体行）时 ETag 必须变化', () => {
    const base = sceneContentEtag(baseScene());
    const containerRenamed = sceneContentEtag({
      ...baseScene(),
      containers: [{ id: 'container-1', name: '改后的箱', placementLayer: 0 }],
    });
    const containerMoved = sceneContentEtag({
      ...baseScene(),
      containers: [{ id: 'container-1', name: '第一箱', placementLayer: 1 }],
    });
    const roomRenamed = sceneContentEtag({
      ...baseScene(),
      cabinet: { id: 'cab-1', name: '衣柜', version: 3, room: { id: 'room-1', name: '次卧' } },
    });
    expect(containerRenamed).not.toBe(base);
    expect(containerMoved).not.toBe(base);
    expect(roomRenamed).not.toBe(base);
  });

  it('模型绑定/占位状态变化时 ETag 必须变化（3D 几何来源）', () => {
    const base = sceneContentEtag(baseScene());
    const bound = sceneContentEtag({
      ...baseScene(),
      items: [
        {
          id: 'item-1',
          name: '毛衣',
          cellKey: 'cab-1:r0:c0',
          quantity: 2,
          model: { modelId: 'model-1', revision: 1, resolvedStatus: 'resolved' },
        },
      ],
    });
    expect(bound).not.toBe(base);
  });
});
