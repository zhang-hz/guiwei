/**
 * 格位生成与 cellKey 编解码测试：五种模板 golden 快照 + PT-CELL 属性测试。
 *
 * 覆盖：坐标/容量/排序确定性、覆盖性与不重叠、cellKey 往返、默认容量与行级覆盖。
 * 权威：placement-and-capacity §4.3；不变量 INV-CELL-1 / INV-CELL-2。
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import {
  buildCellKey,
  cabinetShortId,
  DEFAULT_CELL_CAPACITY_POINTS,
  generateCells,
  parseCellKey,
} from './cell.js';
import type { CabinetStructure } from '../schemas/cabinet-structure.js';
import { arbitraryStructure } from './__fixtures__/generators.js';
import { GOLDEN_CABINET_ID, GOLDEN_STRUCTURES } from './__fixtures__/golden-structures.js';

/** 判断两个归一化矩形是否重叠（边界相接与浮点误差不算重叠）。 */
function overlaps(
  left: { x: number; y: number; w: number; h: number },
  right: { x: number; y: number; w: number; h: number },
  epsilon = 1e-9,
): boolean {
  const overlapWidth = Math.min(left.x + left.w, right.x + right.w) - Math.max(left.x, right.x);
  const overlapHeight = Math.min(left.y + left.h, right.y + right.h) - Math.max(left.y, right.y);
  return overlapWidth > epsilon && overlapHeight > epsilon;
}

/** 结构中的行数与格位总数。 */
function totalsOf(structure: CabinetStructure): { rows: number; cells: number } {
  let rows = 0;
  let cells = 0;
  for (const section of structure.sections) {
    rows += section.rows.length;
    for (const row of section.rows) {
      cells += row.slots;
    }
  }
  return { rows, cells };
}

describe('generateCells golden', () => {
  for (const fixture of GOLDEN_STRUCTURES) {
    it(`模板 ${fixture.name} 生成完整格位快照`, () => {
      const cells = generateCells(GOLDEN_CABINET_ID, fixture.structure, 1);
      expect(cells).toMatchSnapshot();
    });
  }

  it('衣柜首格 key、坐标与行级容量覆盖符合契约', () => {
    const wardrobe = GOLDEN_STRUCTURES[0]!.structure;
    const cells = generateCells(GOLDEN_CABINET_ID, wardrobe, 7);
    expect(cells[0]?.key).toBe('cab-0193a1f2-s0:r0:c0');
    expect(cells[0]).toMatchObject({
      sectionIndex: 0,
      rowIndex: 0,
      slotIndex: 0,
      kind: 'shelf',
      x: 0,
      y: 0,
      w: 0.5,
      h: 0.3,
      capacityPoints: DEFAULT_CELL_CAPACITY_POINTS.shelf,
      structureRevision: 7,
    });
    const drawer = cells.find((cell) => cell.kind === 'drawer');
    expect(drawer).toMatchObject({ x: 0, y: 0.6, w: 1, h: 0.4, capacityPoints: 8 });
    const capacityOverridden = cells.filter((cell) => cell.rowIndex === 1);
    expect(capacityOverridden.map((cell) => cell.capacityPoints)).toEqual([6, 6, 6]);
  });

  it('cellKey 前缀为柜体 UUID 前 8 位且全局带短 id', () => {
    const cells = generateCells(GOLDEN_CABINET_ID, GOLDEN_STRUCTURES[1]!.structure, 1);
    const shortId = cabinetShortId(GOLDEN_CABINET_ID);
    expect(shortId).toBe('0193a1f2');
    for (const cell of cells) {
      expect(cell.key.startsWith(`cab-${shortId}-s`)).toBe(true);
      expect(parseCellKey(cell.key)?.cabinetShortId).toBe(shortId);
    }
  });

  it('多分区结构按分区顺序给出 x 偏移', () => {
    const shoeRack = GOLDEN_STRUCTURES[4]!.structure;
    const cells = generateCells(GOLDEN_CABINET_ID, shoeRack, 1);
    const leftCells = cells.filter((cell) => cell.sectionIndex === 0);
    const rightCells = cells.filter((cell) => cell.sectionIndex === 1);
    expect(leftCells.map((cell) => cell.x)).toEqual([0, 0.2]);
    expect(rightCells.map((cell) => cell.x)).toEqual([0.4, 0.6, 0.8]);
    expect(rightCells.every((cell) => Math.abs(cell.w - 0.2) < 1e-12)).toBe(true);
  });
});

describe('cabinetShortId / buildCellKey / parseCellKey', () => {
  it('短 id 去连字符并转小写', () => {
    expect(cabinetShortId('0193A1F2-3C4D-7E8F-9A0B-1C2D3E4F5A6B')).toBe('0193a1f2');
  });

  it('buildCellKey 与 parseCellKey 往返一致', () => {
    const key = buildCellKey(GOLDEN_CABINET_ID, 'left', 'r12', 3);
    expect(key).toBe('cab-0193a1f2-sleft:rr12:c3');
    expect(parseCellKey(key)).toEqual({
      cabinetShortId: '0193a1f2',
      sectionId: 'left',
      rowId: 'r12',
      slotIndex: 3,
    });
  });

  it('cellKey 按契约前缀直接拼接稳定 id（id 自带 s/r 前缀时出现双前缀）', () => {
    const key = buildCellKey(GOLDEN_CABINET_ID, 's0', 'r0', 0);
    expect(key).toBe('cab-0193a1f2-ss0:rr0:c0');
    expect(parseCellKey(key)).toEqual({
      cabinetShortId: '0193a1f2',
      sectionId: 's0',
      rowId: 'r0',
      slotIndex: 0,
    });
  });

  it('非法 cellKey 返回 null（历史序号 key 不解析）', () => {
    for (const key of [
      '',
      's0:r0:c0',
      'cab-0193a1f2-s0:r0',
      'cab-0193a1f2-s0:r0:c-1',
      'cab-0193a1f2-s0:r0:c01',
      'cab-0193A1F2-s0:r0:c0',
      'cab-0193a1f2-s:r0:c0',
      'cab-0193a1f2-s0:r0:c0:extra',
    ]) {
      expect(parseCellKey(key)).toBeNull();
    }
  });

  it('PT-CELL-03：随机 id/slot 编解码往返一致', () => {
    fc.assert(
      fc.property(
        fc.stringMatching(/^[A-Za-z0-9_-]{1,16}$/),
        fc.stringMatching(/^[A-Za-z0-9_-]{1,16}$/),
        fc.integer({ min: 0, max: 200 }),
        (sectionId, rowId, slotIndex) => {
          const key = buildCellKey(GOLDEN_CABINET_ID, sectionId, rowId, slotIndex);
          expect(parseCellKey(key)).toEqual({
            cabinetShortId: '0193a1f2',
            sectionId,
            rowId,
            slotIndex,
          });
        },
      ),
      { numRuns: 50 },
    );
  });
});

describe('PT-CELL 属性', () => {
  it('PT-CELL-01：同一结构重复生成结果逐字节相同且顺序稳定', () => {
    fc.assert(
      fc.property(arbitraryStructure(), fc.integer({ min: 1, max: 99 }), (structure, revision) => {
        const first = generateCells(GOLDEN_CABINET_ID, structure, revision);
        const second = generateCells(GOLDEN_CABINET_ID, structure, revision);
        expect(second).toEqual(first);

        for (let index = 1; index < first.length; index += 1) {
          const previous = first[index - 1]!;
          const current = first[index]!;
          const inOrder =
            current.sectionIndex > previous.sectionIndex ||
            (current.sectionIndex === previous.sectionIndex &&
              (current.rowIndex > previous.rowIndex ||
                (current.rowIndex === previous.rowIndex &&
                  current.slotIndex > previous.slotIndex)));
          expect(inOrder).toBe(true);
        }
      }),
      { numRuns: 30 },
    );
  });

  it('PT-CELL-02：坐标不重叠、总面积 = 1、数量 = Σ 行格数', () => {
    fc.assert(
      fc.property(arbitraryStructure(), (structure) => {
        const cells = generateCells(GOLDEN_CABINET_ID, structure, 1);
        const { cells: expectedCells } = totalsOf(structure);
        expect(cells).toHaveLength(expectedCells);

        let area = 0;
        for (const cell of cells) {
          expect(cell.x).toBeGreaterThanOrEqual(0);
          expect(cell.y).toBeGreaterThanOrEqual(0);
          expect(cell.w).toBeGreaterThan(0);
          expect(cell.h).toBeGreaterThan(0);
          expect(cell.x + cell.w).toBeLessThanOrEqual(1 + 1e-9);
          expect(cell.y + cell.h).toBeLessThanOrEqual(1 + 1e-9);
          area += cell.w * cell.h;
        }
        expect(Math.abs(area - 1)).toBeLessThan(1e-9);

        for (let left = 0; left < cells.length; left += 1) {
          for (let right = left + 1; right < cells.length; right += 1) {
            expect(overlaps(cells[left]!, cells[right]!)).toBe(false);
          }
        }
      }),
      { numRuns: 20 },
    );
  });

  it('容量 = 行覆盖值或类型默认值', () => {
    fc.assert(
      fc.property(arbitraryStructure(), (structure) => {
        const cells = generateCells(GOLDEN_CABINET_ID, structure, 1);
        for (const cell of cells) {
          const row = structure.sections[cell.sectionIndex]!.rows[cell.rowIndex]!;
          expect(cell.capacityPoints).toBe(row.capacity ?? DEFAULT_CELL_CAPACITY_POINTS[row.kind]);
        }
      }),
      { numRuns: 20 },
    );
  });
});
