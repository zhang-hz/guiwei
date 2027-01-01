import type { CabinetCell } from '@guiwei/shared';
import { describe, expect, it } from 'vitest';

import {
  allocatePromotedContainerSlots,
  cellLabel,
  cellLabelScale,
  defaultStructure,
  diffMaterializedCells,
  sceneContentEtag,
  type MaterializedCellProjection,
} from './domain.js';

/**
 * 空间域纯函数单测：格位中文标签可读性、场景内容 ETag 稳定性，以及 INV-CELL-2
 * 物化格位与生成器输出的逐项比较（含 numeric 列精度、缺失/多余与 NaN 异常值）。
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

describe('allocatePromotedContainerSlots', () => {
  it('在指定层按列序取空闲槽位，避开已占用槽位', () => {
    expect(
      allocatePromotedContainerSlots({
        occupied: [
          { layer: 0, column: 0 },
          { layer: 0, column: 2 },
        ],
        layer: 0,
        count: 2,
      }),
    ).toEqual([
      { layer: 0, column: 1 },
      { layer: 0, column: 3 },
    ]);
  });

  it('被删盒原槽位仍在占用集合时会被跳过', () => {
    expect(
      allocatePromotedContainerSlots({
        occupied: [
          { layer: 0, column: 0 },
          { layer: 0, column: 1 },
        ],
        layer: 0,
        count: 2,
      }),
    ).toEqual([
      { layer: 0, column: 2 },
      { layer: 0, column: 3 },
    ]);
  });

  it('其它层的占用不影响指定层分配', () => {
    expect(
      allocatePromotedContainerSlots({
        occupied: [{ layer: 1, column: 0 }],
        layer: 2,
        count: 2,
      }),
    ).toEqual([
      { layer: 2, column: 0 },
      { layer: 2, column: 1 },
    ]);
  });

  it('无子盒或数量非法时返回空数组', () => {
    for (const count of [0, -1, 1.5]) {
      expect(
        allocatePromotedContainerSlots({
          occupied: [],
          layer: 0,
          count,
        }),
      ).toEqual([]);
    }
  });

  it('相同输入得到相同槽位序列', () => {
    const input = {
      occupied: [
        { layer: 0, column: 0 },
        { layer: 0, column: 1 },
      ],
      layer: 0,
      count: 3,
    } as const;
    expect(allocatePromotedContainerSlots(input)).toEqual(allocatePromotedContainerSlots(input));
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

/** 生成器输出的基准格位；用于构造差异样本。 */
function generatedCell(overrides: Partial<CabinetCell> = {}): CabinetCell {
  return {
    key: 'cab-0193a1f2-s0:r0:c0',
    sectionIndex: 0,
    rowIndex: 0,
    slotIndex: 0,
    kind: 'shelf',
    x: 0.1,
    y: 0.2,
    w: 0.5,
    h: 0.3,
    capacityPoints: 6,
    structureRevision: 1,
    ...overrides,
  };
}

/** 数据库物化投影的基准格位；与 {@link generatedCell} 默认逐项一致。 */
function materializedCell(
  overrides: Partial<MaterializedCellProjection> = {},
): MaterializedCellProjection {
  return {
    key: 'cab-0193a1f2-s0:r0:c0',
    sectionIndex: 0,
    rowIndex: 0,
    slotIndex: 0,
    kind: 'shelf',
    x: 0.1,
    y: 0.2,
    w: 0.5,
    h: 0.3,
    capacityPoints: 6,
    structureRevision: 1,
    ...overrides,
  };
}

describe('diffMaterializedCells', () => {
  it('活动格位与生成器完全一致时返回空差异', () => {
    expect(diffMaterializedCells([generatedCell()], [materializedCell()])).toEqual([]);
  });

  it('分区/行/格序号、kind 与结构修订号逐项报告，并携带期望/实际值', () => {
    const cases: ReadonlyArray<[Partial<MaterializedCellProjection>, string]> = [
      [{ sectionIndex: 1 }, 'section_index'],
      [{ rowIndex: 1 }, 'row_index'],
      [{ slotIndex: 1 }, 'slot_index'],
      [{ kind: 'drawer' }, 'kind'],
      [{ structureRevision: 2 }, 'structure_revision'],
    ];
    for (const [override, field] of cases) {
      const mismatches = diffMaterializedCells([generatedCell()], [materializedCell(override)]);
      expect(mismatches.map((mismatch) => mismatch.field), field).toEqual([field]);
      expect(mismatches[0]?.key).toBe(generatedCell().key);
    }
    expect(diffMaterializedCells([generatedCell({ rowIndex: 2 })], [materializedCell({ rowIndex: 5 })])).toEqual([
      {
        key: generatedCell().key,
        field: 'row_index',
        expected: '2',
        actual: '5',
      },
    ]);
  });

  it('坐标按 numeric(6,4) 的半个最小单位容差比较，超出容差逐字段报告', () => {
    // 0.00005 恰为 numeric(6,4) 的半个最小单位；浮点误差由比较器余量吸收。
    expect(
      diffMaterializedCells([generatedCell({ x: 0.5 })], [materializedCell({ x: 0.50005 })]),
    ).toEqual([]);
    expect(
      diffMaterializedCells([generatedCell({ x: 0.5 })], [materializedCell({ x: 0.50006 })])[0]?.field,
    ).toBe('x');

    for (const field of ['x', 'y', 'w', 'h'] as const) {
      const row = materializedCell();
      const mismatches = diffMaterializedCells(
        [generatedCell()],
        [{ ...row, [field]: row[field] + 0.001 }],
      );
      expect(mismatches.map((mismatch) => mismatch.field), field).toEqual([field]);
    }
  });

  it('容量按 numeric(5,1) 的半个最小单位容差比较，超出容差报告 capacity_points', () => {
    expect(
      diffMaterializedCells(
        [generatedCell({ capacityPoints: 8 })],
        [materializedCell({ capacityPoints: 8.05 })],
      ),
    ).toEqual([]);
    expect(
      diffMaterializedCells(
        [generatedCell({ capacityPoints: 8 })],
        [materializedCell({ capacityPoints: 8.06 })],
      )[0]?.field,
    ).toBe('capacity_points');
  });

  it('坐标或容量为 NaN 时一律判为不一致', () => {
    for (const field of ['x', 'y', 'w', 'h', 'capacityPoints'] as const) {
      const row = materializedCell();
      const mismatches = diffMaterializedCells(
        [generatedCell()],
        [{ ...row, [field]: Number.NaN }],
      );
      const expectedField = field === 'capacityPoints' ? 'capacity_points' : field;
      expect(mismatches.map((mismatch) => mismatch.field), field).toEqual([expectedField]);
    }
  });

  it('按 key 报告缺失与多余的物化格位', () => {
    const missing = diffMaterializedCells(
      [generatedCell(), generatedCell({ key: 'cab-0193a1f2-s0:r1:c0', rowIndex: 1 })],
      [materializedCell()],
    );
    expect(missing).toEqual([
      { key: 'cab-0193a1f2-s0:r1:c0', field: 'missing', expected: '存在', actual: '缺失' },
    ]);

    const unexpected = diffMaterializedCells(
      [generatedCell()],
      [
        materializedCell(),
        materializedCell({ key: 'cab-0193a1f2-s0:r9:c0', rowIndex: 9 }),
      ],
    );
    expect(unexpected).toEqual([
      { key: 'cab-0193a1f2-s0:r9:c0', field: 'unexpected', expected: '缺失', actual: '存在' },
    ]);
  });
});
