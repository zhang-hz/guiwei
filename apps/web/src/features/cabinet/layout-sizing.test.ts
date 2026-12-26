import { describe, expect, it } from "vitest";

import { CABINET_STRUCTURE_ID_PATTERN, CABINET_STRUCTURE_LIMITS } from "@guiwei/shared";

import {
  CABINET_ROW_MIN_RATIO,
  CABINET_SECTION_MIN_RATIO,
  addSectionToSections,
  allocateIntegerCm,
  canAddSection,
  canAddShelfRow,
  canIncreaseRowSlots,
  clampDimensionCm,
  cmToRatio,
  formatCm,
  formatCmInput,
  integerCmBounds,
  isDimensionPrecisionValid,
  normalizeRatios,
  ratioBoundsFor,
  ratioToCm,
  removeSectionFromSections,
  rowHeightBounds,
  sectionWidthBounds,
  setRowHeightCm,
  setRowHeightRatio,
  setSectionWidthCm,
  setSectionWidthRatio,
  snapCmToIntegerBounds,
  slotsForNewShelfRow,
  structureScale,
} from "./layout-sizing";
import {
  addShelfToSection,
  normalizeRows,
  normalizeSections,
  removeShelfFromSection,
  resizeRowBoundary,
  resizeSectionBoundary,
  type CabinetRowConfig,
  type CabinetSectionConfig,
} from "./model";

/** 构造一层；默认层板 2 格。 */
function row(overrides: Partial<CabinetRowConfig> = {}): CabinetRowConfig {
  return { kind: "shelf", slots: 2, heightRatio: 1, ...overrides };
}

/** 构造一个分区；默认一行层板。 */
function section(
  id: string,
  rows: CabinetRowConfig[] = [row()],
  widthRatio = 1,
): CabinetSectionConfig {
  return { id, widthRatio, rows };
}

/** 构造若干等高的层；总数不超过共享上限时比例合法。 */
function rows(count: number, overrides: Partial<CabinetRowConfig> = {}): CabinetRowConfig[] {
  return Array.from({ length: count }, (_, index) =>
    row({ id: `r${index}`, heightRatio: 1 / count, ...overrides }),
  );
}

/** 期望比例总和为 1（容差 1e-9）。 */
function expectRatioSum(ratios: number[]): void {
  expect(Math.abs(ratios.reduce((sum, ratio) => sum + ratio, 0) - 1)).toBeLessThan(1e-9);
  expect(ratios.every((ratio) => ratio > 0)).toBe(true);
}

describe("cm 与比例换算", () => {
  it("按柜体总尺寸线性换算", () => {
    expect(ratioToCm(0.5, 180)).toBe(90);
    expect(cmToRatio(90, 180)).toBe(0.5);
    expect(ratioToCm(0.5, 0)).toBe(0);
    expect(cmToRatio(90, 0)).toBe(0);
  });

  it("按共享契约舍入并格式化 1 位小数", () => {
    expect(formatCm(90.04)).toBe("90.0");
    expect(formatCm(90.06)).toBe("90.1");
    expect(formatCm(90)).toBe("90.0");
    expect(formatCmInput(90)).toBe("90");
    expect(formatCmInput(90.5)).toBe("90.5");
    expect(isDimensionPrecisionValid(180.5)).toBe(true);
    expect(isDimensionPrecisionValid(180.55)).toBe(false);
    expect(isDimensionPrecisionValid(Number.NaN)).toBe(false);
  });

  it("尺寸钳制按范围和小数位收敛，非有限值返回 NaN", () => {
    const limits = { min: 30, max: 300 };
    expect(clampDimensionCm(400, limits)).toBe(300);
    expect(clampDimensionCm(20, limits)).toBe(30);
    expect(clampDimensionCm(180.55, limits)).toBe(180.6);
    expect(clampDimensionCm(180.04, limits)).toBe(180);
    expect(Number.isNaN(clampDimensionCm(Number.NaN, limits))).toBe(true);
  });

  it("整数步进范围按 ceil/floor 对齐并保证 min ≤ max", () => {
    expect(integerCmBounds(rowHeightBounds(2, 220))).toEqual({
      min: 18,
      max: 202,
      editable: true,
    });
    expect(integerCmBounds(rowHeightBounds(1, 220))).toEqual({
      min: 220,
      max: 220,
      editable: false,
    });
    const collapsed = integerCmBounds({
      minRatio: 0.1,
      maxRatio: 0.1,
      minCm: 1.2,
      maxCm: 1.2,
      editable: true,
    });
    expect(collapsed.editable).toBe(false);
    expect(collapsed.min).toBeLessThanOrEqual(collapsed.max);
    expect(snapCmToIntegerBounds(220.4, { min: 18, max: 202, editable: true })).toBe(202);
  });
});

describe("分区宽度的范围与重分配", () => {
  it("两个分区按 0.1–0.9 可调，尺寸范围由柜体宽度换算", () => {
    expect(sectionWidthBounds(2, 180)).toEqual({
      minRatio: CABINET_SECTION_MIN_RATIO,
      maxRatio: 0.9,
      minCm: 18,
      maxCm: 162,
      editable: true,
    });
    expect(sectionWidthBounds(3, 180).maxRatio).toBe(0.8);
    expect(sectionWidthBounds(1, 180)).toEqual({
      minRatio: 1,
      maxRatio: 1,
      minCm: 180,
      maxCm: 180,
      editable: false,
    });
  });

  it("修改分区宽后比例和仍为 1，其他分区按比例重分配且不低于 0.1", () => {
    const sections = [
      section("s1", [row()], 0.5),
      section("s2", [row()], 0.3),
      section("s3", [row()], 0.2),
    ];
    const next = setSectionWidthRatio(sections, 0, 0.6);
    expect(next.map((entry) => entry.id)).toEqual(["s1", "s2", "s3"]);
    expect(next[0]!.widthRatio).toBeCloseTo(0.6, 12);
    expect(next[1]!.widthRatio).toBeCloseTo(0.24, 12);
    expect(next[2]!.widthRatio).toBeCloseTo(0.16, 12);
    expectRatioSum(next.map((entry) => entry.widthRatio));
    expect(next.every((entry) => entry.widthRatio >= CABINET_SECTION_MIN_RATIO - 1e-12)).toBe(
      true,
    );
  });

  it("其他分区会跌破下限时先钉在下限，再分配剩余比例", () => {
    const sections = [
      section("s1", [row()], 0.6),
      section("s2", [row()], 0.1),
      section("s3", [row()], 0.3),
    ];
    const next = setSectionWidthRatio(sections, 0, 0.7);
    expectRatioSum(next.map((entry) => entry.widthRatio));
    expect(next[0]!.widthRatio).toBeCloseTo(0.7, 12);
    expect(next[1]!.widthRatio).toBeCloseTo(0.1, 12);
    expect(next[2]!.widthRatio).toBeCloseTo(0.2, 12);
  });

  it("超出 min/max 的分区宽被钳制，单分区固定占满", () => {
    const sections = [section("s1", [row()], 0.5), section("s2", [row()], 0.5)];
    const wide = setSectionWidthRatio(sections, 0, 99);
    expect(wide[0]!.widthRatio).toBeCloseTo(0.9, 12);
    expect(wide[1]!.widthRatio).toBeCloseTo(0.1, 12);
    const narrow = setSectionWidthRatio(sections, 0, 0.01);
    expect(narrow[0]!.widthRatio).toBeCloseTo(0.1, 12);
    expect(narrow[1]!.widthRatio).toBeCloseTo(0.9, 12);

    const single = setSectionWidthRatio([section("s1", [row()], 0.5)], 0, 0.2);
    expect(single[0]!.widthRatio).toBe(1);
    expect(single[0]!.id).toBe("s1");
  });

  it("按 cm 设置分区宽时先换算比例再重分配", () => {
    const sections = [section("s1", [row()], 0.5), section("s2", [row()], 0.5)];
    const next = setSectionWidthCm(sections, 0, 120, 180);
    expect(next[0]!.widthRatio).toBeCloseTo(2 / 3, 12);
    expect(next[1]!.widthRatio).toBeCloseTo(1 / 3, 12);
    expectRatioSum(next.map((entry) => entry.widthRatio));
    const clamped = setSectionWidthCm(sections, 0, 999, 180);
    expect(clamped[0]!.widthRatio).toBeCloseTo(0.9, 12);
  });
});

describe("整数厘米显示值守恒分配", () => {
  it("0.22/0.46/0.32 在总宽 180 下按最大余数法得到 40/83/57 且总和等于总宽", () => {
    const bounds = integerCmBounds(sectionWidthBounds(3, 180));
    expect(bounds).toEqual({ min: 18, max: 144, editable: true });
    const values = allocateIntegerCm([0.22, 0.46, 0.32], 180, bounds);
    expect(values).toEqual([40, 83, 57]);
    expect(values.reduce((sum, value) => sum + value, 0)).toBe(180);
  });

  it("等分宽度与 4 层等高保持整数总量精确守恒", () => {
    const widthBounds = integerCmBounds(sectionWidthBounds(2, 180));
    expect(allocateIntegerCm([0.5, 0.5], 180, widthBounds)).toEqual([90, 90]);

    const rowBounds = integerCmBounds(rowHeightBounds(4, 220));
    const heights = allocateIntegerCm([0.25, 0.25, 0.25, 0.25], 220, rowBounds);
    expect(heights).toEqual([55, 55, 55, 55]);
    expect(heights.reduce((sum, value) => sum + value, 0)).toBe(220);
  });

  it("小数部分并列时按靠前项补足舍入差，总和仍等于总量", () => {
    const values = allocateIntegerCm([1 / 3, 1 / 3, 1 / 3], 100, {
      min: 0,
      max: 100,
      editable: true,
    });
    expect(values).toEqual([34, 33, 33]);
    expect(values.reduce((sum, value) => sum + value, 0)).toBe(100);
  });

  it("触及上界的项不再吸收余量，余量转给可增项", () => {
    const values = allocateIntegerCm([0.9, 0.1], 100, {
      min: 10,
      max: 82,
      editable: true,
    });
    expect(values).toEqual([82, 18]);
    expect(values.reduce((sum, value) => sum + value, 0)).toBe(100);
  });

  it("空比例返回空数组，非法比例按 0 参与分配", () => {
    const bounds = { min: 0, max: 100, editable: true };
    expect(allocateIntegerCm([], 180, bounds)).toEqual([]);
    expect(allocateIntegerCm([0.5, Number.NaN, 0.5, -1], 100, bounds)).toEqual([50, 0, 50, 0]);
  });

  it("总量非正或非有限时返回每项下界，不抛异常", () => {
    const bounds = { min: 18, max: 144, editable: true };
    expect(allocateIntegerCm([0.5, 0.5], 0, bounds)).toEqual([18, 18]);
    expect(allocateIntegerCm([0.5, 0.5], -180, bounds)).toEqual([18, 18]);
    expect(allocateIntegerCm([0.5, 0.5], Number.NaN, bounds)).toEqual([18, 18]);
  });

  it("下界之和已超过总量时逐项收在下界，不强行守恒也不越界", () => {
    const bounds = { min: 30, max: 100, editable: true };
    const values = allocateIntegerCm([0.25, 0.25, 0.25, 0.25], 100, bounds);
    expect(values).toEqual([30, 30, 30, 30]);
    expect(values.every((value) => value >= bounds.min && value <= bounds.max)).toBe(true);
    expect(values.reduce((sum, value) => sum + value, 0)).toBe(120);
  });
});

describe("层高的范围与重分配", () => {
  it("层高范围由柜体高度和 0.08 下限决定；12 层仍可调", () => {
    expect(rowHeightBounds(2, 200)).toEqual({
      minRatio: CABINET_ROW_MIN_RATIO,
      maxRatio: 0.92,
      minCm: 16,
      maxCm: 184,
      editable: true,
    });
    expect(rowHeightBounds(12, 200).maxRatio).toBeCloseTo(1 - 11 * 0.08, 12);
    expect(rowHeightBounds(12, 200).editable).toBe(true);
    expect(rowHeightBounds(1, 220).editable).toBe(false);
  });

  it("修改层高后比例和为 1，既有层 id/类型/格位/容量不变", () => {
    const source = section("s1", [
      { id: "r1", kind: "drawer", slots: 1, heightRatio: 0.5, capacity: 6 },
      { id: "r2", kind: "shelf", slots: 2, heightRatio: 0.5 },
    ]);
    const next = setRowHeightRatio(source, 0, 0.6);
    expect(next.rows.map((entry) => entry.id)).toEqual(["r1", "r2"]);
    expect(next.rows[0]).toMatchObject({ kind: "drawer", slots: 1, capacity: 6 });
    expect(next.rows[0]!.heightRatio).toBeCloseTo(0.6, 12);
    expect(next.rows[1]!.heightRatio).toBeCloseTo(0.4, 12);
    expectRatioSum(next.rows.map((entry) => entry.heightRatio));
  });

  it("层高超出 min/max 被钳制，单层固定占满", () => {
    const source = section("s1", [
      row({ id: "r1", heightRatio: 0.5 }),
      row({ id: "r2", heightRatio: 0.5 }),
    ]);
    const tall = setRowHeightRatio(source, 0, 99);
    expect(tall.rows[0]!.heightRatio).toBeCloseTo(0.92, 12);
    expect(tall.rows[1]!.heightRatio).toBeCloseTo(0.08, 12);
    const short = setRowHeightRatio(source, 0, 0.01);
    expect(short.rows[0]!.heightRatio).toBeCloseTo(0.08, 12);
    expect(short.rows[1]!.heightRatio).toBeCloseTo(0.92, 12);
    const single = setRowHeightRatio(
      section("s1", [row({ id: "r1", heightRatio: 0.5 })]),
      0,
      0.2,
    );
    expect(single.rows[0]!.heightRatio).toBe(1);
    expect(single.rows[0]!.id).toBe("r1");
  });

  it("按 cm 设置层高时先换算比例再重分配", () => {
    const source = section("s1", [
      row({ id: "r1", heightRatio: 0.5 }),
      row({ id: "r2", heightRatio: 0.5 }),
    ]);
    const next = setRowHeightCm(source, 0, 120, 200);
    expect(next.rows[0]!.heightRatio).toBeCloseTo(0.6, 12);
    expect(next.rows[1]!.heightRatio).toBeCloseTo(0.4, 12);
    expectRatioSum(next.rows.map((entry) => entry.heightRatio));
    expect(setRowHeightCm(source, 0, 999, 200).rows[0]!.heightRatio).toBeCloseTo(0.92, 12);
  });
});

describe("normalize 兜底与最小比例一致", () => {
  it("normalizeRatios 抬升低于下限的项并保持总和 1", () => {
    const ratios = normalizeRatios([0.9, 0.01, 0.09], 0.1);
    expectRatioSum(ratios);
    expect(ratios[1]).toBeCloseTo(0.1, 12);
    expect(ratios[2]).toBeCloseTo(0.1, 12);
    expect(ratios[0]).toBeCloseTo(0.8, 12);
  });

  it("超出行数上限时不静默丢行，交由共享校验报错", () => {
    const ratios = normalizeRatios(Array.from({ length: 13 }, () => 0.08), 0.08);
    expect(ratios).toHaveLength(13);
    expectRatioSum(ratios);
  });

  it("normalizeRows / normalizeSections 共用编辑器的 0.08 / 0.1 下限", () => {
    const rowsNormalized = normalizeRows([
      row({ heightRatio: 0.01 }),
      row({ heightRatio: 0.99 }),
    ]);
    expectRatioSum(rowsNormalized.map((entry) => entry.heightRatio));
    expect(rowsNormalized[0]!.heightRatio).toBeCloseTo(0.08, 12);
    const sectionsNormalized = normalizeSections([
      section("s1", [row()], 0.01),
      section("s2", [row()], 0.99),
    ]);
    expectRatioSum(sectionsNormalized.map((entry) => entry.widthRatio));
    expect(sectionsNormalized[0]!.widthRatio).toBeCloseTo(0.1, 12);
  });

  it("拖拽边界调整使用同一最小比例（分区 0.1 / 层高 0.08）", () => {
    const sections = [
      section("s1", [row()], 0.5),
      section("s2", [row()], 0.5),
    ];
    const resizedSections = resizeSectionBoundary(sections, 0, -10);
    expect(resizedSections[0]!.widthRatio).toBeCloseTo(0.1, 12);
    expect(resizedSections[1]!.widthRatio).toBeCloseTo(0.9, 12);
    expectRatioSum(resizedSections.map((entry) => entry.widthRatio));

    const source = section("s1", [
      row({ id: "r1", heightRatio: 0.5 }),
      row({ id: "r2", heightRatio: 0.5 }),
    ]);
    const resizedRows = resizeRowBoundary(source, 0, -10);
    expect(resizedRows.rows[0]!.heightRatio).toBeCloseTo(0.08, 12);
    expect(resizedRows.rows[1]!.heightRatio).toBeCloseTo(0.92, 12);
    expectRatioSum(resizedRows.rows.map((entry) => entry.heightRatio));
  });
});

describe("结构增删与规模约束", () => {
  it("新增层沿用层板格位，非层板新增层固定 1 格，既有 id 不变", () => {
    const shelfSection = section("s1", [row({ id: "r1", slots: 3 })]);
    const addedShelf = addShelfToSection(shelfSection, 0);
    expect(addedShelf.rows).toHaveLength(2);
    expect(addedShelf.rows[0]!.id).toBe("r1");
    expect(addedShelf.rows[1]).toMatchObject({ kind: "shelf", slots: 3 });
    expect(addedShelf.rows[1]!.id).toBeDefined();
    expect(CABINET_STRUCTURE_ID_PATTERN.test(addedShelf.rows[1]!.id!)).toBe(true);
    expect(addedShelf.rows[1]!.id).not.toBe("r1");

    const drawerSection = section("s1", [
      { id: "d1", kind: "drawer", slots: 2, heightRatio: 1 },
    ]);
    expect(addShelfToSection(drawerSection, 0).rows[1]).toMatchObject({
      kind: "drawer",
      slots: 1,
    });
    const hangingSection = section("s1", [
      { id: "h1", kind: "hanging", slots: 2, heightRatio: 1 },
    ]);
    expect(addShelfToSection(hangingSection, 0).rows[1]).toMatchObject({
      kind: "hanging",
      slots: 1,
    });
    expect(slotsForNewShelfRow(undefined)).toBe(2);
  });

  it("连续在首层新增层时新行 id 唯一，原有行 id 保持不变", () => {
    const source = section("s1", [
      row({ id: "r0", heightRatio: 0.5 }),
      row({ id: "r1", heightRatio: 0.5 }),
    ]);
    const once = addShelfToSection(source, 0);
    const twice = addShelfToSection(once, 0);

    expect(twice.rows).toHaveLength(4);
    const ids = twice.rows.map((entry) => entry.id);
    expect(ids[0]).toBe("r0");
    expect(ids[3]).toBe("r1");
    expect(ids.every((id) => id !== undefined && CABINET_STRUCTURE_ID_PATTERN.test(id))).toBe(
      true,
    );
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids[1]).not.toBe("r0");
    expect(ids[1]).not.toBe("r1");
    expect(ids[2]).not.toBe("r0");
    expect(ids[2]).not.toBe("r1");
  });

  it("分区满 12 层时不再新增层，删除层保留其余 id", () => {
    const full = section("s1", rows(CABINET_STRUCTURE_LIMITS.rowsPerSection.max));
    expect(addShelfToSection(full, 0)).toBe(full);
    const removed = removeShelfFromSection(full, 1);
    expect(removed.rows).toHaveLength(CABINET_STRUCTURE_LIMITS.rowsPerSection.max - 1);
    expect(removed.rows[0]!.id).toBe("r0");
    expect(removed.rows[1]!.id).toBe("r2");
    const single = section("s1", [row({ id: "r1" })]);
    expect(removeShelfFromSection(single, 0)).toBe(single);
  });

  it("统计规模时挂衣区按 1 格计", () => {
    const sections = [
      section("s1", [row({ slots: 4 }), { id: "h", kind: "hanging", slots: 4, heightRatio: 0.5 }], 0.5),
      section("s2", [row({ id: "r", slots: 2 })], 0.5),
    ];
    expect(structureScale(sections)).toEqual({ sections: 2, rows: 3, cells: 7 });
  });

  it("到达分区/每分区层数/总层数上限时禁用新增", () => {
    expect(canAddSection([section("s1"), section("s2"), section("s3"), section("s4")], 0)).toBe(
      false,
    );
    expect(canAddSection([section("s1"), section("s2")], 0)).toBe(true);
    // 源分区 12 层时新增分区会超过总层数 20。
    expect(
      canAddSection(
        [section("s1", rows(12)), section("s2", rows(1))],
        0,
      ),
    ).toBe(false);

    expect(
      canAddShelfRow(
        [section("s1", rows(CABINET_STRUCTURE_LIMITS.rowsPerSection.max))],
        0,
        0,
      ),
    ).toBe(false);
    expect(
      canAddShelfRow([section("s1", rows(10)), section("s2", rows(10))], 0, 0),
    ).toBe(false);
    expect(canAddShelfRow([section("s1", rows(1)), section("s2", rows(1))], 0, 0)).toBe(true);
  });

  it("单层格位达到 4 或总格位超过 200 时禁用加格位", () => {
    const fullSlots = section("s1", [row({ slots: CABINET_STRUCTURE_LIMITS.slotsPerRow.max })]);
    expect(canIncreaseRowSlots([fullSlots], 0, 0)).toBe(false);
    const drawer = section("s1", [{ id: "d", kind: "drawer", slots: 1, heightRatio: 1 }]);
    expect(canIncreaseRowSlots([drawer], 0, 0)).toBe(false);
    const roomy = section("s1", [row({ slots: 3 })]);
    expect(canIncreaseRowSlots([roomy], 0, 0)).toBe(true);
    // 构造超过总格位上限的异常结构，验证守卫不会放行（正常契约下总行数已先受限）。
    const overloaded = section("s1", rows(70, { slots: 3 }));
    expect(structureScale([overloaded]).cells).toBeGreaterThan(CABINET_STRUCTURE_LIMITS.totalCells);
    expect(canIncreaseRowSlots([overloaded], 0, 0)).toBe(false);
  });

  it("新增/删除分区保留既有分区与层 id，并维持比例和为 1", () => {
    const sections = [
      section("s1", [row({ id: "a" })], 0.6),
      section("s2", [row({ id: "b" })], 0.4),
    ];
    const added = addSectionToSections(sections, "sec-new", 0);
    expect(added.map((entry) => entry.id)).toEqual(["s1", "s2", "sec-new"]);
    expect(added[0]!.rows[0]!.id).toBe("a");
    expect(added[1]!.rows[0]!.id).toBe("b");
    expect(added[2]!.rows[0]!.id).toBe("a");
    expectRatioSum(added.map((entry) => entry.widthRatio));
    expect(added.every((entry) => entry.widthRatio >= CABINET_SECTION_MIN_RATIO)).toBe(true);

    const removed = removeSectionFromSections(added, 1);
    expect(removed.map((entry) => entry.id)).toEqual(["s1", "sec-new"]);
    expect(removed[0]!.rows[0]!.id).toBe("a");
    expectRatioSum(removed.map((entry) => entry.widthRatio));
    expect(removeSectionFromSections([section("only")], 0)).toHaveLength(1);
  });

  it("分区达到 4 个时不再新增", () => {
    const four = ["s1", "s2", "s3", "s4"].map((id) => section(id, [row()], 0.25));
    expect(addSectionToSections(four, "s5", 0)).toBe(four);
    expect(canAddSection(four, 0)).toBe(false);
  });
});

describe("比例范围辅助", () => {
  it("数量为 1 时不可编辑，数量增加时最大比例下降", () => {
    expect(ratioBoundsFor(1, 0.1)).toEqual({ minRatio: 1, maxRatio: 1, editable: false });
    expect(ratioBoundsFor(2, 0.1)).toEqual({ minRatio: 0.1, maxRatio: 0.9, editable: true });
    expect(ratioBoundsFor(4, 0.1).maxRatio).toBeCloseTo(0.7, 12);
  });
});
