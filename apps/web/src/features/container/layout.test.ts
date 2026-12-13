import { describe, expect, it } from "vitest";

import {
  addCompartmentColumn,
  addCompartmentRow,
  columnsFromContainer,
  compartmentsFromColumns,
  containerLayoutPreset,
  defaultContainerColumns,
  normalizeContainerColumns,
  removeCompartmentColumn,
  removeCompartmentRow,
  resizeContainerColumnBoundary,
  resizeContainerRowBoundary,
} from "./layout";
import type { Container, ContainerCompartmentColumn } from "../../data/model";

const sum = (values: number[]) => values.reduce((total, value) => total + value, 0);

describe("收纳盒内部隔板归一化", () => {
  it("列宽与行高归一化为 1，空输入回落单格", () => {
    const columns = normalizeContainerColumns([
      { id: "c1", widthRatio: 2, rows: [{ id: "r1", heightRatio: 1 }] },
      { id: "c2", widthRatio: 1, rows: [] },
    ]);
    expect(columns).toHaveLength(2);
    expect(sum(columns.map((column) => column.widthRatio))).toBeCloseTo(1, 6);
    expect(columns[0]?.widthRatio).toBeCloseTo(2 / 3, 6);
    expect(columns[1]?.rows).toHaveLength(1);
    expect(columns[1]?.rows[0]?.heightRatio).toBe(1);

    const fallback = normalizeContainerColumns([]);
    expect(fallback).toHaveLength(1);
    expect(fallback[0]?.rows).toHaveLength(1);
    expect(fallback[0]?.widthRatio).toBe(1);
  });

  it("保存结构只保留归一化后的 columns（供 PATCH compartments 使用）", () => {
    const compartments = compartmentsFromColumns(defaultContainerColumns());
    expect(compartments.columns.length).toBeGreaterThan(0);
    expect(sum(compartments.columns.map((column) => column.widthRatio))).toBeCloseTo(1, 6);
  });

  it("从容器回读隔板；缺省时给默认两格", () => {
    const columns: ContainerCompartmentColumn[] = [
      {
        id: "c1",
        widthRatio: 1,
        rows: [
          { id: "r1", heightRatio: 0.3 },
          { id: "r2", heightRatio: 0.7 },
        ],
      },
    ];
    expect(
      columnsFromContainer({ compartments: { columns } } as unknown as Container),
    ).toEqual(columns);
    expect(columnsFromContainer(undefined)[0]?.rows).toHaveLength(2);
  });
});

describe("收纳盒隔板编辑操作", () => {
  it("四种预设都产生归一化布局", () => {
    for (const preset of ["single", "two", "asymmetric", "grid"] as const) {
      const columns = containerLayoutPreset(preset);
      expect(columns.length).toBeGreaterThan(0);
      expect(sum(columns.map((column) => column.widthRatio))).toBeCloseTo(1, 6);
      for (const column of columns) {
        expect(sum(column.rows.map((row) => row.heightRatio))).toBeCloseTo(1, 6);
      }
    }
  });

  it("加列上限 4、删列保底 1，并保持每列行结构独立", () => {
    let columns = containerLayoutPreset("two");
    columns = addCompartmentColumn(columns);
    expect(columns).toHaveLength(3);
    columns = addCompartmentColumn(columns);
    expect(columns).toHaveLength(4);
    expect(addCompartmentColumn(columns)).toHaveLength(4);
    expect(removeCompartmentColumn(columns, 0)).toHaveLength(3);
    expect(removeCompartmentColumn(containerLayoutPreset("single"), 0)).toHaveLength(1);
  });

  it("加/删隔板保持列内行高归一化", () => {
    const column = defaultContainerColumns()[0]!;
    const added = addCompartmentRow(column);
    expect(added.rows).toHaveLength(column.rows.length + 1);
    expect(sum(added.rows.map((row) => row.heightRatio))).toBeCloseTo(1, 6);
    const removed = removeCompartmentRow(added, 0);
    expect(removed.rows).toHaveLength(column.rows.length);
    expect(sum(removed.rows.map((row) => row.heightRatio))).toBeCloseTo(1, 6);
    expect(removeCompartmentRow({ ...column, rows: [column.rows[0]!] }, 0).rows).toHaveLength(1);
  });

  it("拖动列边界/行边界保持相邻两者总和不变", () => {
    const columns = containerLayoutPreset("two");
    const resizedWidth = resizeContainerColumnBoundary(columns, 0, 0.1);
    expect(resizedWidth[0]!.widthRatio + resizedWidth[1]!.widthRatio).toBeCloseTo(1, 6);
    expect(resizedWidth[0]!.widthRatio).toBeGreaterThan(columns[0]!.widthRatio);

    const column = containerLayoutPreset("grid")[0]!;
    const resizedHeight = resizeContainerRowBoundary(column, 0, 0.05);
    expect(resizedHeight.rows[0]!.heightRatio + resizedHeight.rows[1]!.heightRatio).toBeCloseTo(1, 6);
    expect(resizedHeight.rows[0]!.heightRatio).toBeGreaterThan(column.rows[0]!.heightRatio);
    expect(resizeContainerRowBoundary(column, 5, 0.1)).toBe(column);
  });
});
