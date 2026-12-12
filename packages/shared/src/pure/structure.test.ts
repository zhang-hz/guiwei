/**
 * 柜体结构校验与迁移差集测试。
 *
 * 覆盖：validateStructure 正例/边界/错误路径、diffStructureCells 集合守恒与 A→B→A 属性（PT-STR 纯函数部分）。
 * 权威：placement-and-capacity §4.2/§7；不变量 INV-SPACE-1、INV-STRUCT-1/2。
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import type { CabinetStructure } from '../schemas/cabinet-structure.js';
import { validateStructure } from '../schemas/cabinet-structure.js';
import { generateCells } from './cell.js';
import { diffStructureCells } from './structure.js';
import { arbitraryStructure } from './__fixtures__/generators.js';
import { GOLDEN_CABINET_ID, GOLDEN_STRUCTURES } from './__fixtures__/golden-structures.js';

/** 深拷贝黄金结构，便于逐项改坏。 */
function cloneStructure(structure: CabinetStructure): CabinetStructure {
  return JSON.parse(JSON.stringify(structure)) as CabinetStructure;
}

/** 生成指定分区数、每分区行数、每行格数的结构（用于规模上限用例）。 */
function uniformStructure(sectionCount: number, rowsPerSection: number, slots: number): unknown {
  return {
    schema: 'guiwei.cabinet/2',
    generatorVersion: 1,
    template: 'custom',
    dimsCm: { w: 100, h: 100, d: 40 },
    sections: Array.from({ length: sectionCount }, (_value, sectionIndex) => ({
      id: `s${sectionIndex}`,
      widthRatio: 1 / sectionCount,
      rows: Array.from({ length: rowsPerSection }, (_row, rowIndex) => ({
        id: `r${rowIndex}`,
        heightRatio: 1 / rowsPerSection,
        kind: 'shelf',
        slots,
      })),
    })),
    doors: { type: 'none', count: 1, handle: 'none' },
    material: { carcass: 'cream', front: 'cream', handle: 'metal' },
    options: { showBackPanel: true, skirtingCm: 0 },
  };
}

describe('validateStructure 正例', () => {
  for (const fixture of GOLDEN_STRUCTURES) {
    it(`模板 ${fixture.name} 合法且统计正确`, () => {
      const result = validateStructure(fixture.structure);
      expect(result.ok).toBe(true);
      expect(result.errors).toEqual([]);
      const cells = generateCells(GOLDEN_CABINET_ID, fixture.structure, 1);
      expect(result.stats.cells).toBe(cells.length);
      expect(result.stats.sections).toBe(fixture.structure.sections.length);
      expect(result.stats.rows).toBe(
        fixture.structure.sections.reduce((sum, section) => sum + section.rows.length, 0),
      );
    });
  }

  it('比例容差 ±0.001 内的浮点误差视为合法', () => {
    const structure = cloneStructure(GOLDEN_STRUCTURES[0]!.structure);
    structure.sections[0]!.widthRatio = 1.0005;
    expect(validateStructure(structure).ok).toBe(true);
  });
});

describe('validateStructure 错误路径', () => {
  const cases: readonly { name: string; mutate: (structure: CabinetStructure) => void; path: string }[] =
    [
      {
        name: '分区宽度比例之和不为 1',
        mutate: (structure) => {
          structure.sections[0]!.widthRatio = 0.5;
        },
        path: 'sections',
      },
      {
        name: '行高度比例之和不为 1',
        mutate: (structure) => {
          structure.sections[0]!.rows[0]!.heightRatio = 0.1;
        },
        path: 'sections.0.rows',
      },
      {
        name: '挂衣区格数不为 1',
        mutate: (structure) => {
          structure.sections[0]!.rows[0] = {
            id: 'hang',
            heightRatio: 0.3,
            kind: 'hanging',
            slots: 2,
          };
        },
        path: 'sections.0.rows.0.slots',
      },
      {
        name: '分区 id 重复',
        mutate: (structure) => {
          structure.sections = [
            { id: 'same', widthRatio: 0.5, rows: [{ id: '0', heightRatio: 1, kind: 'shelf', slots: 1 }] },
            { id: 'same', widthRatio: 0.5, rows: [{ id: '0', heightRatio: 1, kind: 'shelf', slots: 1 }] },
          ];
        },
        path: 'sections.1.id',
      },
      {
        name: '同一分区行 id 重复',
        mutate: (structure) => {
          structure.sections[0]!.rows[1]!.id = structure.sections[0]!.rows[0]!.id;
        },
        path: 'sections.0.rows.1.id',
      },
      {
        name: '分区 id 含非法字符',
        mutate: (structure) => {
          structure.sections[0]!.id = 'Bad Id';
        },
        path: 'sections.0.id',
      },
      {
        name: '尺寸超出范围',
        mutate: (structure) => {
          structure.dimsCm.w = 20;
        },
        path: 'dimsCm.w',
      },
      {
        name: '尺寸小数位超过 1 位',
        mutate: (structure) => {
          structure.dimsCm.h = 100.05;
        },
        path: 'dimsCm.h',
      },
      {
        name: '行级容量越界',
        mutate: (structure) => {
          structure.sections[0]!.rows[0]!.capacity = 21;
        },
        path: 'sections.0.rows.0.capacity',
      },
      {
        name: '门扇数越界',
        mutate: (structure) => {
          structure.doors.count = 5;
        },
        path: 'doors.count',
      },
      {
        name: '结构契约标识错误',
        mutate: (structure) => {
          (structure as { schema: string }).schema = 'guiwei.cabinet/1';
        },
        path: 'schema',
      },
    ];

  for (const testCase of cases) {
    it(testCase.name, () => {
      const structure = cloneStructure(GOLDEN_STRUCTURES[0]!.structure);
      testCase.mutate(structure);
      const result = validateStructure(structure);
      expect(result.ok).toBe(false);
      expect(result.errors.some((error) => error.path === testCase.path)).toBe(true);
      expect(result.errors.every((error) => error.message.length > 0)).toBe(true);
    });
  }

  it('行总数超过 20 被拒绝', () => {
    const result = validateStructure(uniformStructure(4, 6, 1));
    expect(result.ok).toBe(false);
    expect(result.errors.some((error) => error.message.includes('行总数'))).toBe(true);
  });

  it('分区数超过 4 被拒绝', () => {
    expect(validateStructure(uniformStructure(5, 1, 1)).ok).toBe(false);
  });

  it('未知输入返回 ok=false 且统计为 0', () => {
    for (const input of [null, 'x', 42, {}, { sections: [] }]) {
      const result = validateStructure(input);
      expect(result.ok).toBe(false);
      expect(result.stats).toEqual({ sections: 0, rows: 0, cells: 0 });
    }
  });

  it('校验错误消息为中文（Zod 本地化生效）', () => {
    const structure = cloneStructure(GOLDEN_STRUCTURES[0]!.structure);
    structure.dimsCm.w = 20;
    const result = validateStructure(structure);
    expect(result.errors[0]?.message).toMatch(/\P{ASCII}/u);
  });
});

describe('diffStructureCells', () => {
  it('按 key 计算保留/新增/移除并排序', () => {
    const diff = diffStructureCells(
      [{ key: 'a' }, { key: 'b' }, { key: 'c' }],
      [{ key: 'b' }, { key: 'c' }, { key: 'd' }],
    );
    expect(diff).toEqual({ kept: ['b', 'c'], added: ['d'], removed: ['a'] });
  });

  it('空集合边界', () => {
    expect(diffStructureCells([], [])).toEqual({ kept: [], added: [], removed: [] });
    expect(diffStructureCells([{ key: 'a' }], [])).toEqual({ kept: [], added: [], removed: ['a'] });
    expect(diffStructureCells([], [{ key: 'a' }])).toEqual({ kept: [], added: ['a'], removed: [] });
  });

  it('PT-STR-01：差集守恒、无孤儿 key', () => {
    fc.assert(
      fc.property(arbitraryStructure(), arbitraryStructure(), (left, right) => {
        const leftCells = generateCells(GOLDEN_CABINET_ID, left, 1);
        const rightCells = generateCells(GOLDEN_CABINET_ID, right, 1);
        const diff = diffStructureCells(leftCells, rightCells);

        expect(diff.kept.length + diff.removed.length).toBe(leftCells.length);
        expect(diff.kept.length + diff.added.length).toBe(rightCells.length);

        const leftKeys = new Set(leftCells.map((cell) => cell.key));
        const rightKeys = new Set(rightCells.map((cell) => cell.key));
        for (const key of diff.kept) {
          expect(leftKeys.has(key) && rightKeys.has(key)).toBe(true);
        }
        for (const key of diff.removed) {
          expect(leftKeys.has(key)).toBe(true);
          expect(rightKeys.has(key)).toBe(false);
        }
        for (const key of diff.added) {
          expect(leftKeys.has(key)).toBe(false);
          expect(rightKeys.has(key)).toBe(true);
        }
      }),
      { numRuns: 30 },
    );
  });

  it('PT-STR-02：A→B→A 往返后保留集合一致、增删互换', () => {
    fc.assert(
      fc.property(arbitraryStructure(), arbitraryStructure(), (left, right) => {
        const leftCells = generateCells(GOLDEN_CABINET_ID, left, 1);
        const rightCells = generateCells(GOLDEN_CABINET_ID, right, 1);
        const forward = diffStructureCells(leftCells, rightCells);
        const backward = diffStructureCells(rightCells, leftCells);

        expect(backward.kept).toEqual(forward.kept);
        expect(backward.added).toEqual(forward.removed);
        expect(backward.removed).toEqual(forward.added);
      }),
      { numRuns: 30 },
    );
  });
});
