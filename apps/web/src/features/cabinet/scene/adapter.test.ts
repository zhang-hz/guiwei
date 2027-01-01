import { describe, expect, it } from "vitest";
import type { SceneResponse, SceneSummaryResponse } from "@guiwei/shared";
import { containerCapacity } from "@guiwei/shared/pure";

import { createDevPreviewDataSource } from "../../../data/datasource/dev-preview";
import {
  adaptCellDetail,
  adaptScene,
  adaptSceneSummary,
  adaptStructure,
  matchCellKey,
  projectColor,
  resolveItemCell,
  toPlacementInput,
  type CabinetSceneModel,
} from "./adapter";

const CABINET_ID = "cab-bedroom-wardrobe";

async function previewScene(): Promise<{ scene: SceneResponse; model: CabinetSceneModel }> {
  const dataSource = createDevPreviewDataSource();
  const result = await dataSource.cabinets.getScene(CABINET_ID, { detail: "full" });
  if (result.notModified) throw new Error("预览场景不应是 304");
  const items = await dataSource.items.list({
    cabinetId: CABINET_ID,
    limit: 100,
    sort: "updatedAt",
  });
  const model = adaptScene({ scene: result.data, summaries: items.data?.items });
  return { scene: result.data, model };
}

describe("场景适配：格位", () => {
  it("使用服务端完整 cellKey 与中文标签，容量只保留展示字段", async () => {
    const { model } = await previewScene();
    expect(model.cells.length).toBeGreaterThan(0);
    for (const cell of model.cells) {
      expect(cell.key.startsWith("cab-")).toBe(true);
      expect(cell.label.length).toBeGreaterThan(0);
      expect(cell.capacity.displayOnly).toBe(true);
      expect(cell.capacity.capacityPoints).toBeGreaterThan(0);
    }
    const first = model.cells[0]!;
    expect(first.cabinetId).toBe(CABINET_ID);
    expect(first.sectionCount).toBeGreaterThanOrEqual(1);
  });

  it("兼容完整 key 与旧版相对 key", async () => {
    const { model } = await previewScene();
    const cell = model.cells.find((entry) => entry.kind === "shelf") ?? model.cells[0]!;
    const legacy = `s${cell.sectionIndex}:r${cell.rowIndex}:c${cell.slotIndex}`;
    expect(matchCellKey(model.cells, cell.key)).toBe(cell.key);
    expect(matchCellKey(model.cells, legacy)).toBe(cell.key);
    expect(matchCellKey(model.cells, "不存在")).toBeNull();
  });
});

describe("场景适配：容器与物品", () => {
  it("容器带版本、格位标签与服务端/共享派生的展示容量", async () => {
    const { model } = await previewScene();
    expect(model.containers.length).toBeGreaterThanOrEqual(2);
    for (const container of model.containers) {
      expect(container.version).toBeGreaterThan(0);
      expect(container.cellLabel).toBeTruthy();
      expect(container.displayCapacity.displayOnly).toBe(true);
      expect(container.kind).toMatch(/box|basket|divider|stack/);
    }
    const box = model.containers.find((entry) => entry.childCount > 0);
    expect(box).toBeTruthy();
    expect(box!.displayCapacity.usedPoints).toBeGreaterThan(0);
  });

  it("修改容器类型后，未配置覆盖按新类型默认容量展示，覆盖值保持", async () => {
    const { scene } = await previewScene();
    const base = scene.containers.find((entry) => entry.cellKey !== null) ?? scene.containers[0]!;
    const changed = {
      ...base,
      kind: "basket" as const,
      capacity: null,
    };
    const model = adaptScene({
      scene: {
        ...scene,
        containers: scene.containers.map((entry) => (entry.id === base.id ? changed : entry)),
      },
    });
    const adapted = model.containers.find((entry) => entry.id === base.id);
    expect(adapted?.kind).toBe("basket");
    expect(adapted?.capacity).toBeUndefined();
    expect(adapted?.displayCapacity.capacityPoints).toBe(containerCapacity("basket", null));

    const overridden: SceneResponse["containers"][number] = {
      ...changed,
      capacity: { usedPoints: 1, capacityPoints: 12, over: 0, displayOnly: true },
    };
    const withOverride = adaptScene({
      scene: {
        ...scene,
        containers: scene.containers.map((entry) =>
          entry.id === base.id ? overridden : entry,
        ),
      },
    });
    expect(
      withOverride.containers.find((entry) => entry.id === base.id)?.displayCapacity
        .capacityPoints,
    ).toBe(12);
  });

  it("物品按容器链解析有效格位，并合并分类/库存/主图摘要", async () => {
    const { model } = await previewScene();
    const camping = model.items.find((item) => item.id === "item-preview-camping");
    expect(camping).toBeTruthy();
    expect(camping!.containerId).toBeTruthy();
    expect(camping!.serverCellKey).toBeNull();
    expect(camping!.resolvedCellKey).toBeTruthy();
    expect(camping!.inbox).toBe(false);
    expect(camping!.category).toBe("户外 / 照明");
    expect(camping!.inventory?.remaining).toBe(3);
    expect(camping!.thumbUrl).toContain("data:image/svg+xml");

    const pouch = model.items.find((item) => item.id === "item-preview-pouch");
    expect(pouch).toBeTruthy();
    expect(pouch!.quantity).toBe(3);
    expect(pouch!.resolvedCellKey).toBe(pouch!.serverCellKey);
    expect(pouch!.category).toContain("收纳");
  });

  it("待归位物品由容器链缺失兜底为 inbox，不臆造格位", () => {
    const empty = new Map();
    expect(resolveItemCell({ cellKey: null, containerId: null }, empty)).toEqual({
      cellKey: null,
      inbox: true,
      containerDepth: null,
    });
    expect(resolveItemCell({ cellKey: null, containerId: "missing" }, empty)).toEqual({
      cellKey: null,
      inbox: true,
      containerDepth: 1,
    });
    expect(
      resolveItemCell(
        { cellKey: null, containerId: "box" },
        new Map([["box", { cellKey: "cab-x-sa:rr1:c0", parentContainerId: null }]]),
      ),
    ).toEqual({ cellKey: "cab-x-sa:rr1:c0", inbox: false, containerDepth: 0 });
  });
});

describe("场景适配：结构、摘要与格位详情", () => {
  it("服务端结构映射为 3D 结构（门型/材质/稳定 id）", async () => {
    const { model, scene } = await previewScene();
    const structure = adaptStructure(scene.cabinet.structure, scene.cabinet.structureRevision);
    expect(structure.version).toBe(scene.cabinet.structureRevision);
    expect(structure.sections.map((section) => section.id)).toEqual(
      scene.cabinet.structure.sections.map((section) => section.id),
    );
    expect(structure.doors).toBe(scene.cabinet.structure.doors.type);
    expect(structure.material).toBe(scene.cabinet.structure.material.front);
    expect(model.cabinet.dimsCm).toEqual([
      scene.cabinet.dimsCm.w,
      scene.cabinet.dimsCm.h,
      scene.cabinet.dimsCm.d,
    ]);
  });

  it("摘要场景不含物品明细，只保留计数与格位摘要", async () => {
    const dataSource = createDevPreviewDataSource();
    const result = await dataSource.cabinets.getScene(CABINET_ID, { detail: "summary" });
    if (result.notModified) throw new Error("摘要场景不应是 304");
    const summary = adaptSceneSummary(result.data as unknown as SceneSummaryResponse);
    expect(summary.cabinet.id).toBe(CABINET_ID);
    expect(summary.cells.length).toBeGreaterThan(0);
    expect(summary.counts.cells).toBe(summary.cells.length);
    expect("items" in summary).toBe(false);
  });

  it("格位详情优先使用服务端容量与容器版本", async () => {
    const { model } = await previewScene();
    const cell = model.cells[0]!;
    const dataSource = createDevPreviewDataSource();
    const detail = await dataSource.cells.get(cell.key);
    if (detail.notModified) throw new Error("格位详情不应是 304");
    const view = adaptCellDetail(detail.data, model);
    expect(view.cell.key).toBe(cell.key);
    expect(view.cell.capacity.displayOnly).toBe(true);
    expect(view.containers.every((container) => container.cellKey === cell.key)).toBe(true);
  });

  it("空场景适配为空数组，不报错", async () => {
    const { scene } = await previewScene();
    const empty = adaptScene({
      scene: {
        ...scene,
        items: [],
        containers: [],
        counts: { ...scene.counts, items: 0, containers: 0, inboxItems: 0 },
      },
    });
    expect(empty.items).toHaveLength(0);
    expect(empty.containers).toHaveLength(0);
    expect(empty.cells.length).toBe(scene.cells.length);
  });

  it("场景与摘要读取支持 ETag/304", async () => {
    const dataSource = createDevPreviewDataSource();
    const full = await dataSource.cabinets.getScene(CABINET_ID, { detail: "full" });
    if (full.notModified) throw new Error("首次读取不应是 304");
    const fullAgain = await dataSource.cabinets.getScene(
      CABINET_ID,
      { detail: "full" },
      { etag: full.etag },
    );
    expect(fullAgain.notModified).toBe(true);

    const summary = await dataSource.cabinets.getScene(CABINET_ID, { detail: "summary" });
    if (summary.notModified) throw new Error("首次摘要不应是 304");
    const summaryAgain = await dataSource.cabinets.getScene(
      CABINET_ID,
      { detail: "summary" },
      { etag: summary.etag },
    );
    expect(summaryAgain.notModified).toBe(true);
  });
});

describe("3D 外观投影", () => {
  it("颜色按名称/分类稳定投影", () => {
    expect(projectColor("露营头灯", "户外 / 照明")).toBe(projectColor("露营头灯", "户外 / 照明"));
  });

  it("叠放输入规整为非负整数与 1–4 占位", () => {
    expect(toPlacementInput({ layer: -1.2, column: 2.8, units: 9 })).toEqual({
      layer: 0,
      column: 2,
      units: 4,
    });
  });
});
