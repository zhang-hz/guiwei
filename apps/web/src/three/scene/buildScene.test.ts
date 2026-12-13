/**
 * 全局展示坐标系与场景尺寸的纯函数测试。
 *
 * 覆盖：
 * 1) 全局单位固定 1 场景单位 = 1cm（柜体尺寸不再按比例缩放）；
 * 2) 模型展示尺寸改由精确 revision manifest 测量表达，场景纯函数只消费物品真实尺寸；
 * 3) 未绑定/绑定模型都按格位适配，不猜测模型尺寸。
 */
import { describe, expect, it } from "vitest";

import type { Cabinet, Container, Item } from "../../data/model";
import { buildScene, hasAbsoluteModelSize, visualSizeCmOf } from "./buildScene";
import { buildLayout } from "./layout";

/** 构造单格位柜体（尺寸参数用于验证全局 cm 坐标与格位差异）。 */
function cabinet(overrides: Partial<Cabinet> = {}): Cabinet {
  return {
    id: "cab-1",
    roomId: "room-1",
    name: "测试柜",
    template: "shelf",
    dimsCm: [200, 180, 60],
    structure: {
      version: 1,
      sections: [{ id: "s0", widthRatio: 1, rows: [{ id: "r0", heightRatio: 1, kind: "shelf", slots: 1 }] }],
      doors: "none",
      doorCount: 0,
      material: "cream",
    },
    ...overrides,
  };
}

/** 构造物品（绑定模型可带展示尺寸）。 */
function item(overrides: Partial<Item> = {}): Item {
  return {
    id: "item-1",
    name: "收纳盒",
    category: "收纳",
    color: "#D8C7B2",
    size: [10, 5, 3],
    cabinetId: "cab-1",
    roomId: "room-1",
    cellKey: "",
    quantity: 1,
    tags: [],
    addedAt: "2026-01-01T00:00:00Z",
    lastUsed: "2026-01-01T00:00:00Z",
    status: "stored",
    modelScale: 1,
    rotationY: 0,
    ...overrides,
  };
}


describe("全局展示坐标系（1 场景单位 = 1cm）", () => {
  it("柜体布局直接以 cm 作为场景单位，不做 10:1 缩放", () => {
    const layout = buildLayout(cabinet());
    expect(layout.W).toBe(200);
    expect(layout.H).toBe(180);
    expect(layout.D).toBe(60);
  });

  it("模型展示尺寸不再进入场景纯函数：视觉尺寸按物品真实尺寸", () => {
    const bound = item({
      size: [10, 5, 3],
      model: {
        modelId: "m1",
        revisionDigest: "sha256:1111111111111111111111111111111111111111111111111111111111111111",
      },
    });
    expect(visualSizeCmOf(bound)).toEqual([10, 5, 3]);
    expect(hasAbsoluteModelSize(bound)).toBe(false);
    const plain = item({ size: [10, 5, 3] });
    expect(visualSizeCmOf(plain)).toEqual([10, 5, 3]);
    expect(hasAbsoluteModelSize(plain)).toBe(false);
  });

  it("绑定模型仍保留物品级展示缩放", () => {
    const layout = buildLayout(cabinet({ dimsCm: [80, 120, 40] }));
    const cellKey = layout.cells[0]?.key ?? "";
    const scaled = buildScene(
      layout,
      [
        item({
          cabinetId: "cab-1",
          cellKey,
          modelScale: 1.25,
          model: {
            modelId: "m1",
            revisionDigest: "sha256:1111111111111111111111111111111111111111111111111111111111111111",
          },
        }),
      ],
      [],
    );
    expect(scaled.direct[0]?.scale).toBeGreaterThan(0);
  });

  it("容器内物品仍按容器格位适配渲染", () => {
    const layout = buildLayout(cabinet({ dimsCm: [200, 180, 60] }));
    const cellKey = layout.cells[0]?.key ?? "";
    const container: Container = {
      id: "box-1",
      cabinetId: "cab-1",
      cellKey,
      kind: "box",
      name: "收纳盒",
      color: "#C9A77E",
    };
    const inside = item({
      id: "inside-1",
      cabinetId: "cab-1",
      cellKey: "",
      containerId: "box-1",
      model: {
        modelId: "m1",
        revisionDigest: "sha256:1111111111111111111111111111111111111111111111111111111111111111",
      },
    });
    const scene = buildScene(layout, [inside], [container]);
    expect(scene.contained[0]?.scale).toBeGreaterThan(0);
  });
});
