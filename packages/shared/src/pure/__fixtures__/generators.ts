/**
 * 测试用 fast-check 生成器：合法柜体结构、合法叠放容器、批次集合与条码校验位。
 *
 * 用途：PT-CELL / PT-LAYOUT / PT-STR / PT-INV-04 属性测试的输入生成；
 * 生成器保证满足 schema 边界（比例和、行数上限、层连续、units 范围），使属性断言聚焦算法本身。
 * 约束：仅测试消费（`tsconfig` 与构建排除本目录）。
 */
import fc from 'fast-check';

import type { CabinetTemplate, CellKind, ContainerKind } from '../../enums.js';
import type { CabinetStructure } from '../../schemas/cabinet-structure.js';
import type { InventoryLot } from '../inventory.js';
import type { StackContainerInput } from '../layout.js';

/** 柜体模板集合。 */
const TEMPLATES: readonly CabinetTemplate[] = [
  'wardrobe',
  'drawer_unit',
  'wall_cabinet',
  'bookshelf',
  'shoe_rack',
  'custom',
];

/** 把权重数组归一化为和 = 1 的比例数组（浮点误差在 ±0.001 容差内）。 */
function normalizeWeights(weights: readonly number[]): number[] {
  const sum = weights.reduce((total, weight) => total + weight, 0);
  return weights.map((weight) => weight / sum);
}

/** 尺寸 cm：0.5 的整数倍，落在 schema 允许区间内。 */
function dimensionArb(min: number, max: number): fc.Arbitrary<number> {
  return fc.integer({ min: min * 2, max: max * 2 }).map((value) => value / 2);
}

/** 行生成：高度权重、类型、格数（hanging 固定 1）与可选容量。 */
const rowArb = fc
  .tuple(
    fc.integer({ min: 1, max: 10 }),
    fc.constantFrom<CellKind>('shelf', 'drawer', 'hanging'),
    fc.integer({ min: 1, max: 4 }),
    fc.option(fc.integer({ min: 1, max: 20 }), { nil: undefined }),
  )
  .map(([heightWeight, kind, slots, capacity]) => ({
    heightWeight,
    kind,
    slots: kind === 'hanging' ? 1 : slots,
    capacity,
  }));

/** 分区生成：宽度权重 + 1–5 行。 */
const sectionArb = fc.tuple(
  fc.integer({ min: 1, max: 10 }),
  fc.array(rowArb, { minLength: 1, maxLength: 5 }),
);

/** 任意合法柜体结构；行总数 ≤20、格位总数 ≤200 由生成规模保证。 */
export function arbitraryStructure(): fc.Arbitrary<CabinetStructure> {
  return fc
    .tuple(
      fc.array(sectionArb, { minLength: 1, maxLength: 4 }),
      fc.constantFrom<CabinetTemplate>(...TEMPLATES),
      fc.record({
        w: dimensionArb(30, 300),
        h: dimensionArb(30, 300),
        d: dimensionArb(15, 100),
      }),
      fc.record({
        type: fc.constantFrom('none' as const, 'hinged' as const, 'sliding' as const),
        count: fc.integer({ min: 1, max: 4 }),
        handle: fc.constantFrom('edge' as const, 'bar' as const, 'knob' as const, 'none' as const),
        openAngleDeg: fc.option(fc.integer({ min: 60, max: 120 }), { nil: undefined }),
      }),
      fc.constantFrom('cream' as const, 'oak' as const, 'walnut' as const, 'ash' as const),
    )
    .map(([sections, template, dimsCm, doors, finish]) => {
      const widthRatios = normalizeWeights(sections.map(([weight]) => weight));
      return {
        schema: 'guiwei.cabinet/2',
        generatorVersion: 1,
        template,
        dimsCm,
        sections: sections.map(([, rows], sectionIndex) => {
          const heightRatios = normalizeWeights(rows.map((row) => row.heightWeight));
          return {
            id: `s${sectionIndex}`,
            widthRatio: widthRatios[sectionIndex] as number,
            rows: rows.map((row, rowIndex) => ({
              id: `r${rowIndex}`,
              heightRatio: heightRatios[rowIndex] as number,
              kind: row.kind,
              slots: row.slots,
              ...(row.capacity === undefined ? {} : { capacity: row.capacity }),
            })),
          };
        }),
        doors,
        material: { carcass: finish, front: finish, handle: 'metal' as const },
        options: { showBackPanel: true, skirtingCm: 0 },
      } satisfies CabinetStructure;
    });
}

/** 任意合法顶层容器集合：层号连续（0..k-1）、每层 1–8 个、units 1–4、列序连续。 */
export function arbitraryStackContainers(): fc.Arbitrary<StackContainerInput[]> {
  return fc
    .array(fc.array(fc.integer({ min: 1, max: 4 }), { minLength: 1, maxLength: 8 }), {
      minLength: 1,
      maxLength: 4,
    })
    .map((layers) =>
      layers.flatMap((unitsPerContainer, layer) =>
        unitsPerContainer.map((units, column) => ({
          id: `container-${layer}-${column}`,
          placement: { layer, column, units },
          createdAt: `2026-01-${String((layer % 9) + 1).padStart(2, '0')}T00:00:00Z`,
        })),
      ),
    );
}

/** 任意批次集合：数量 1–50、到期日可空、创建时间可空。 */
export function arbitraryLots(): fc.Arbitrary<InventoryLot[]> {
  return fc
    .array(
      fc.tuple(
        fc.integer({ min: 1, max: 50 }),
        fc.option(
          fc.date({ min: new Date('2025-01-01'), max: new Date('2028-12-31'), noInvalidDate: true }),
          { nil: null },
        ),
        fc.integer({ min: 0, max: 27 }),
      ),
      { minLength: 0, maxLength: 8 },
    )
    .map((entries) =>
      entries.map(([quantity, expiry, dayOffset], index) => ({
        id: `lot-${index}`,
        quantity,
        expiresAt: expiry === null ? null : expiry.toISOString().slice(0, 10),
        createdAt: `2026-01-${String(dayOffset + 1).padStart(2, '0')}T00:00:00Z`,
      })),
    );
}

/** 任意容器类型（用于容量占位属性）。 */
export const arbitraryContainerKind: fc.Arbitrary<ContainerKind> = fc.constantFrom<ContainerKind>(
  'box',
  'basket',
  'divider',
  'stack',
);

/**
 * 独立实现的 GTIN 校验位计算（与 `pure/barcode.ts` 的实现路径不同，用于交叉验证）。
 *
 * @param payload 不含校验位的数字串（EAN-8 为 7 位、EAN-13/UPC-A 为 11–12 位）。
 * @returns 0–9 的校验位。
 */
export function independentCheckDigit(payload: string): number {
  const digits = [...payload].map((character) => Number.parseInt(character, 10));
  const oddSum = digits.filter((_digit, index) => index % 2 === 0).reduce((sum, digit) => sum + digit, 0);
  const evenSum = digits.filter((_digit, index) => index % 2 === 1).reduce((sum, digit) => sum + digit, 0);
  const total = payload.length % 2 === 0 ? oddSum + evenSum * 3 : oddSum * 3 + evenSum;
  return (10 - (total % 10)) % 10;
}
