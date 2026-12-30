/**
 * 柜体 3D 拾取纯函数测试。
 *
 * 覆盖：旋转视角下的真实射线格位命中（与 z=0 深度平面区分）、物品副本偏移与朝向、
 * 抽屉抽开前移 / 焦点抽屉、物品实际渲染包围盒（占位 / 绑定 IR 量测与渲染尺寸不变量）、
 * 抽屉内顶层与嵌套收纳盒的抽屉偏移、物品 / 收纳盒 / 格位 / 空白优先级、关闭容器与抽屉的
 * 过滤、柜门遮挡以及抽出的抽屉面板不按视差错选相邻格位。
 */
import { describe, expect, it } from "vitest";
import * as THREE from "three";

import type { Cabinet, Cell, Container, Item } from "../../data/model";
import { buildClayObject } from "../../features/clay/clay-scene-mount";
import { builtinIrForShape } from "../../features/clay/clay-model-source";
import { buildScene, drawerOffsetZForCell } from "./buildScene";
import { measureItemRenderBounds } from "./itemRenderBounds";
import { buildLayout, drawerOpenOffsetZ } from "./layout";
import {
  pickScene,
  type ItemRenderBounds,
  type ScenePickInput,
  type ScenePickRay,
} from "./pick";

/** 测试柜体：默认 200×180×60cm，无门；结构只在 buildLayout 缺省格位时使用。 */
function cabinet(): Cabinet {
  return {
    id: "cab-1",
    roomId: "room-1",
    name: "测试柜",
    template: "shelf",
    dimsCm: [200, 180, 60],
    structure: {
      version: 1,
      sections: [
        { id: "s0", widthRatio: 1, rows: [{ id: "r0", heightRatio: 1, kind: "shelf", slots: 1 }] },
      ],
      doors: "none",
      doorCount: 0,
      material: "cream",
    },
  };
}

/** 格位夹具（归一化坐标，buildLayout 会换成场景坐标）。 */
function cell(key: string, overrides: Partial<Cell> = {}): Cell {
  return {
    key,
    cabinetId: "cab-1",
    sectionIndex: 0,
    rowIndex: 0,
    slotIndex: 0,
    kind: "shelf",
    x: 0,
    y: 0,
    w: 1,
    h: 1,
    ...overrides,
  };
}

/** 物品夹具。 */
function item(overrides: Partial<Item> = {}): Item {
  return {
    id: "item-1",
    name: "杯子",
    category: "厨房",
    color: "#C9B6A0",
    size: [4, 4, 4],
    cabinetId: "cab-1",
    roomId: "room-1",
    cellKey: "cell-1",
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

/** 收纳盒夹具。 */
function container(overrides: Partial<Container> = {}): Container {
  return {
    id: "box-1",
    cabinetId: "cab-1",
    cellKey: "cell-1",
    kind: "box",
    name: "收纳盒",
    color: "#C9B6A0",
    ...overrides,
  };
}

/** 用指定格位构造布局。 */
function layoutOf(cells: Cell[]) {
  return buildLayout(cabinet(), cells);
}

/** 从原点指向目标点的射线（方向无需归一化，pickScene 内部处理）。 */
function rayToward(
  origin: readonly [number, number, number],
  target: readonly [number, number, number],
): ScenePickRay {
  return {
    origin,
    direction: [target[0] - origin[0], target[1] - origin[1], target[2] - origin[2]],
  };
}

/** 从前方向 -Z 直射的射线。 */
function frontRay(x: number, y: number): ScenePickRay {
  return { origin: [x, y, 200], direction: [0, 0, -1] };
}

/** 组装拾取输入。 */
function inputOf(options: {
  layout: ReturnType<typeof layoutOf>;
  ray: ScenePickRay;
  items?: Item[];
  containers?: Container[];
  doorsOpen?: boolean;
  doors?: Cabinet["structure"]["doors"];
  openDrawerKey?: string | null;
  focusCell?: ReturnType<typeof layoutOf>["cells"][number] | null;
  openContainerIds?: string[];
  itemRenderBounds?: ReadonlyMap<string, ItemRenderBounds>;
}): ScenePickInput {
  return {
    layout: options.layout,
    built: buildScene(options.layout, options.items ?? [], options.containers ?? []),
    doors: options.doors ?? "none",
    doorsOpen: options.doorsOpen ?? true,
    openDrawerKey: options.openDrawerKey ?? null,
    focusCell: options.focusCell ?? null,
    openContainerIds: options.openContainerIds ?? [],
    itemRenderBounds: options.itemRenderBounds,
    ray: options.ray,
  };
}

describe("柜体 3D 拾取：射线与前表面", () => {
  it("相机旋转后按前表面 z=D/2 交点判格位，不按 z=0 平面", () => {
    const layout = layoutOf([
      cell("cell-left", { w: 0.5 }),
      cell("cell-right", { w: 0.5, x: 0.5 }),
    ]);
    const origin = [300, 90, 200] as const;
    const target = [1, 90, layout.D / 2] as const;
    const ray = rayToward(origin, target);
    const input = inputOf({ layout, ray });
    const result = pickScene(input);

    expect(result.kind).toBe("cell");
    if (result.kind === "cell") {
      expect(result.cellKey).toBe("cell-right");
    }

    // 同一射线在旧实现使用的 z=0 平面上会落入左侧格：用于证明不再使用该平面。
    const directionZ = target[2] - origin[2];
    const tAtZero = (0 - origin[2]) / directionZ;
    const xAtZero = origin[0] + (target[0] - origin[0]) * tAtZero;
    expect(xAtZero).toBeLessThan(layout.cells[0]!.cx + layout.cells[0]!.cw / 2);
  });

  it("点击柜体外空白返回 empty，点击柜体边框返回 blocked", () => {
    const layout = layoutOf([cell("cell-1")]);
    const outside = pickScene(inputOf({ layout, ray: frontRay(500, 500) }));
    expect(outside.kind).toBe("empty");

    const border = pickScene(inputOf({ layout, ray: frontRay(layout.W / 2 - 0.5, 90) }));
    expect(border.kind).toBe("blocked");
  });
});

describe("柜体 3D 拾取：物品位置", () => {
  it("物品副本按 ItemMesh 的副本错位命中，返回对应 copyIndex", () => {
    const layout = layoutOf([cell("cell-1")]);
    const items = [item({ quantity: 2, size: [4, 4, 4] })];
    const built = buildScene(layout, items, []);
    const placement = built.direct[0]!;
    const ray = frontRay(placement.position[0] + 2.4, placement.position[1] + 0.4 + 2);
    const result = pickScene(inputOf({ layout, ray, items }));

    expect(result.kind).toBe("item");
    if (result.kind === "item") {
      expect(result.copyIndex).toBe(1);
      expect(result.itemId).toBe("item-1");
    }
  });

  it("物品朝向参与 OBB 命中：旋转 90° 后横向更宽的位置不再命中", () => {
    const layout = layoutOf([cell("cell-1")]);
    const rotated = item({ size: [20, 4, 4], rotationY: Math.PI / 2 });
    const built = buildScene(layout, [rotated], []);
    const placement = built.direct[0]!;
    const centerY = placement.position[1] + (rotated.size[1] * placement.scale) / 2;

    const hit = pickScene(
      inputOf({
        layout,
        ray: frontRay(placement.position[0], centerY),
        items: [rotated],
      }),
    );
    expect(hit.kind).toBe("item");

    const miss = pickScene(
      inputOf({
        layout,
        ray: frontRay(placement.position[0] + 6, centerY),
        items: [rotated],
      }),
    );
    expect(miss.kind).not.toBe("item");
  });

  it("抽屉抽开后物品随面板前移，按渲染位置命中", () => {
    const layout = layoutOf([cell("drawer-1", { kind: "drawer" })]);
    const items = [item({ cellKey: "drawer-1" })];
    const built = buildScene(layout, items, []);
    const placement = built.direct[0]!;
    const drawerCell = layout.cells[0]!;
    const origin = [20, placement.position[1] + 2, 200] as const;
    const target = [
      placement.position[0],
      placement.position[1] + 2,
      placement.position[2] + drawerOpenOffsetZ(layout),
    ] as const;
    const result = pickScene(
      inputOf({
        layout,
        ray: rayToward(origin, target),
        items,
        openDrawerKey: drawerCell.key,
      }),
    );

    expect(result.kind).toBe("item");
    if (result.kind === "item") {
      expect(result.itemId).toBe("item-1");
    }
  });

  it("找物焦点抽开的抽屉同样可命中其中物品，且不受关闭状态过滤", () => {
    const layout = layoutOf([cell("drawer-1", { kind: "drawer" })]);
    const items = [item({ cellKey: "drawer-1" })];
    const built = buildScene(layout, items, []);
    const placement = built.direct[0]!;
    const drawerCell = layout.cells[0]!;

    const closed = pickScene(
      inputOf({
        layout,
        ray: frontRay(placement.position[0], placement.position[1] + 2),
        items,
      }),
    );
    expect(closed.kind).not.toBe("item");

    const focused = pickScene(
      inputOf({
        layout,
        ray: frontRay(placement.position[0], placement.position[1] + 2),
        items,
        focusCell: drawerCell,
      }),
    );
    expect(focused.kind).toBe("item");
  });

  it("抽屉内顶层与嵌套收纳盒共用抽屉前移，命中位置与渲染一致", () => {
    const layout = layoutOf([
      cell("drawer-1", { kind: "drawer", x: 0.49, w: 0.02 }),
    ]);
    const drawerCell = layout.cells[0]!;
    const containers = [
      container({ id: "box-parent", cellKey: "drawer-1" }),
      container({ id: "box-child", cellKey: "drawer-1", parentContainerId: "box-parent" }),
    ];
    const built = buildScene(layout, [], containers);
    const parentNode = built.containers.find(
      (node) => node.container.id === "box-parent",
    )!;
    const offset = drawerOpenOffsetZ(layout);
    const centerY = parentNode.base[1] + parentNode.dims[1] / 2;
    const origin = [parentNode.base[0] + 100, centerY, 200] as const;
    const target = [parentNode.base[0], centerY, parentNode.base[2] + offset] as const;
    const result = pickScene(
      inputOf({
        layout,
        ray: rayToward(origin, target),
        containers,
        openDrawerKey: drawerCell.key,
      }),
    );

    expect(result.kind).toBe("container");
    if (result.kind === "container") {
      expect(result.containerId).toBe("box-parent");
    }
    // 顶层与嵌套盒同属抽屉格，渲染与拾取都以该偏移前移。
    for (const node of built.containers) {
      expect(node.cell.key).toBe(drawerCell.key);
      expect(drawerOffsetZForCell(node.cell, layout, drawerCell.key, null)).toBe(offset);
    }
  });
});

describe("柜体 3D 拾取：物品渲染包围盒", () => {
  it("渲染量出的尺寸与渲染器包围盒一致（渲染尺寸 = 命中尺寸来源）", () => {
    for (const shape of [null, "jar"] as const) {
      const rendered = buildClayObject(builtinIrForShape(shape));
      const measured = measureItemRenderBounds(rendered.object);
      expect(measured).not.toBeNull();
      const size = rendered.bbox.getSize(new THREE.Vector3());
      const center = rendered.bbox.getCenter(new THREE.Vector3());
      expect(measured!.size[0]).toBeCloseTo(size.x, 5);
      expect(measured!.size[1]).toBeCloseTo(size.y, 5);
      expect(measured!.size[2]).toBeCloseTo(size.z, 5);
      expect(measured!.center[0]).toBeCloseTo(center.x, 5);
      expect(measured!.center[1]).toBeCloseTo(center.y, 5);
      expect(measured!.center[2]).toBeCloseTo(center.z, 5);
      rendered.dispose();
    }
  });

  it("无模型绑定的占位 IR 按实际渲染包围盒命中，小 item.size 的中心仍命中物品", () => {
    const rendered = buildClayObject(builtinIrForShape(null));
    const measured = measureItemRenderBounds(rendered.object);
    expect(measured).not.toBeNull();
    const bounds = measured!;
    const layout = layoutOf([cell("cell-1")]);
    const smallItem = item({ id: "item-small", size: [3, 3, 3], quantity: 1 });
    const built = buildScene(layout, [smallItem], []);
    const placement = built.direct[0]!;
    const boundsMap = new Map<string, ItemRenderBounds>([[smallItem.id, bounds]]);

    const renderedCenterY = placement.position[1] + bounds.center[1] * placement.scale;
    const centerResult = pickScene(
      inputOf({
        layout,
        ray: frontRay(placement.position[0], renderedCenterY),
        items: [smallItem],
        itemRenderBounds: boundsMap,
      }),
    );
    expect(centerResult.kind).toBe("item");
    if (centerResult.kind === "item") {
      expect(centerResult.itemId).toBe("item-small");
    }
    // 旧逻辑只覆盖 item.size 的高度，中心点在 item.size 之外；证明确实使用了渲染几何。
    expect(renderedCenterY).toBeGreaterThan(
      placement.position[1] + smallItem.size[1] * placement.scale,
    );

    const topY =
      placement.position[1] +
      (bounds.center[1] + bounds.size[1] / 2 - 0.5) * placement.scale;
    const topResult = pickScene(
      inputOf({
        layout,
        ray: frontRay(placement.position[0], topY),
        items: [smallItem],
        itemRenderBounds: boundsMap,
      }),
    );
    expect(topResult.kind).toBe("item");

    const aboveY =
      placement.position[1] +
      (bounds.center[1] + bounds.size[1] / 2 + 0.5) * placement.scale;
    const aboveResult = pickScene(
      inputOf({
        layout,
        ray: frontRay(placement.position[0], aboveY),
        items: [smallItem],
        itemRenderBounds: boundsMap,
      }),
    );
    expect(aboveResult.kind).not.toBe("item");
    rendered.dispose();
  });

  it("绑定模型的不同 IR 也以渲染量出的当前包围盒命中", () => {
    const rendered = buildClayObject(builtinIrForShape("jar"));
    const measured = measureItemRenderBounds(rendered.object);
    expect(measured).not.toBeNull();
    const bounds = measured!;
    const layout = layoutOf([cell("cell-1")]);
    const boundItem = item({
      id: "item-bound",
      size: [2, 2, 2],
      model: { modelId: "model-1", manifestUrl: "/models/model-1/manifest" },
      quantity: 1,
    });
    const built = buildScene(layout, [boundItem], []);
    const placement = built.direct[0]!;
    const renderedCenterY = placement.position[1] + bounds.center[1] * placement.scale;

    const result = pickScene(
      inputOf({
        layout,
        ray: frontRay(placement.position[0], renderedCenterY),
        items: [boundItem],
        itemRenderBounds: new Map<string, ItemRenderBounds>([[boundItem.id, bounds]]),
      }),
    );

    expect(result.kind).toBe("item");
    if (result.kind === "item") {
      expect(result.itemId).toBe("item-bound");
    }
    expect(renderedCenterY).toBeGreaterThan(
      placement.position[1] + boundItem.size[1] * placement.scale,
    );
    rendered.dispose();
  });
});

describe("柜体 3D 拾取：优先级与可见性", () => {
  it("打开收纳盒内物品优先于收纳盒；关闭时物品不可命中、收纳盒仍可点击", () => {
    const layout = layoutOf([cell("cell-1")]);
    const items = [item({ cellKey: "cell-1", containerId: "box-1" })];
    const containers = [container()];
    const built = buildScene(layout, items, containers);
    const placement = built.contained[0]!;
    const centerY = placement.position[1] + (items[0]!.size[1] * placement.scale) / 2;
    const ray = frontRay(placement.position[0], centerY);

    const opened = pickScene(
      inputOf({
        layout,
        ray,
        items,
        containers,
        openContainerIds: ["box-1"],
      }),
    );
    expect(opened.kind).toBe("item");

    const closed = pickScene(
      inputOf({ layout, ray, items, containers, openContainerIds: [] }),
    );
    expect(closed.kind).toBe("container");
    if (closed.kind === "container") {
      expect(closed.containerId).toBe("box-1");
    }
  });

  it("收纳盒命中优先于格位，格位命中优先于空白", () => {
    const layout = layoutOf([cell("cell-1")]);
    const containers = [container()];
    const built = buildScene(layout, [], containers);
    const node = built.containers[0]!;
    const boxCenter: [number, number, number] = [
      node.base[0],
      node.base[1] + node.dims[1] / 2,
      node.base[2],
    ];
    const containerHit = pickScene(
      inputOf({ layout, ray: frontRay(boxCenter[0], boxCenter[1]), containers }),
    );
    expect(containerHit.kind).toBe("container");

    const cellHit = pickScene(
      inputOf({ layout, ray: frontRay(0, 90), containers: [] }),
    );
    expect(cellHit.kind).toBe("cell");
    if (cellHit.kind === "cell") {
      expect(cellHit.cellKey).toBe("cell-1");
    }
  });
});

describe("柜体 3D 拾取：遮挡", () => {
  it("关闭的柜门遮挡格位与物品；打开后可正常命中", () => {
    const layout = layoutOf([cell("cell-1")]);
    const ray = frontRay(10, 90);
    const closed = pickScene(
      inputOf({ layout, ray, doors: "hinged", doorsOpen: false }),
    );
    expect(closed.kind).toBe("blocked");
    if (closed.kind === "blocked") {
      expect(closed.reason).toBe("door");
    }

    const opened = pickScene(
      inputOf({ layout, ray, doors: "hinged", doorsOpen: true }),
    );
    expect(opened.kind).toBe("cell");
  });

  it("抽出的抽屉面板命中仍归其自身抽屉格，不按前表面视差错选相邻格", () => {
    const layout = layoutOf([
      cell("cell-left", { w: 0.5 }),
      cell("cell-right", { w: 0.5, x: 0.5, kind: "drawer" }),
    ]);
    const drawerCell = layout.cells[1]!;
    const origin = [150, 90, 200] as const;
    const drawerFacePoint = [
      drawerCell.cx - drawerCell.cw * 0.4,
      drawerCell.cy,
      layout.D / 2 - 1 + drawerOpenOffsetZ(layout),
    ] as const;
    const ray = rayToward(origin, drawerFacePoint);
    const result = pickScene(
      inputOf({ layout, ray, openDrawerKey: drawerCell.key }),
    );

    expect(result.kind).toBe("cell");
    if (result.kind === "cell") {
      expect(result.cellKey).toBe("cell-right");
    }
  });
});
