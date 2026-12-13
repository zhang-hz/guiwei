import { describe, expect, it } from "vitest";

import { createDevPreviewDataSource } from "../../../data/datasource/dev-preview";
import { adaptScene, type CabinetSceneModel } from "./adapter";
import { containerChainIds, resolveSceneDeepLink } from "./deep-link";

const CABINET_ID = "cab-bedroom-wardrobe";

async function previewModel(): Promise<CabinetSceneModel> {
  const dataSource = createDevPreviewDataSource();
  const scene = await dataSource.cabinets.getScene(CABINET_ID, { detail: "full" });
  if (scene.notModified) throw new Error("预览场景不应是 304");
  const items = await dataSource.items.list({ cabinetId: CABINET_ID, limit: 100, sort: "updatedAt" });
  return adaptScene({ scene: scene.data, summaries: items.data?.items });
}

describe("柜体 3D 深链参数", () => {
  it("focus 优先：定位物品有效格位、打开抽屉与容器链，不打开格位 Sheet", async () => {
    const model = await previewModel();
    const camping = model.items.find((item) => item.id === "item-preview-camping");
    expect(camping).toBeTruthy();

    const target = resolveSceneDeepLink(model, {
      focusItemId: "item-preview-camping",
      // 即便同时给了别的 cell，也以 focus 物品位置为准。
      cellParam: model.cells.find((cell) => cell.key !== camping!.cellKey)?.key ?? null,
    });

    expect(target.focusItemId).toBe("item-preview-camping");
    expect(target.selectedCellKey).toBe(camping!.cellKey);
    expect(target.sheetOpen).toBe(false);
    expect(target.openContainerIds).toContain(camping!.containerId);
    expect(target.openDrawerKey).toBeNull();
  });

  it("容器链由外到内，包含嵌套分隔盒", async () => {
    const model = await previewModel();
    const divider = model.containers.find((container) => Boolean(container.parentContainerId));
    expect(divider).toBeTruthy();
    expect(containerChainIds(model.containers, divider!.id)).toEqual([
      divider!.parentContainerId!,
      divider!.id,
    ]);
    expect(containerChainIds(model.containers, null)).toEqual([]);
  });

  it("cell 直达：选中并打开格位详情 / 抽屉", async () => {
    const model = await previewModel();
    const drawer = model.cells.find((cell) => cell.kind === "drawer");
    expect(drawer).toBeTruthy();

    const target = resolveSceneDeepLink(model, { focusItemId: null, cellParam: drawer!.key });

    expect(target.focusItemId).toBeNull();
    expect(target.selectedCellKey).toBe(drawer!.key);
    expect(target.sheetOpen).toBe(true);
    expect(target.openDrawerKey).toBe(drawer!.key);
  });

  it("cell 兼容旧版相对 key（`s0:r1:c0`）", () => {
    const cell = {
      key: "cab-x:sa:rr1:c0",
      kind: "drawer",
      sectionIndex: 0,
      rowIndex: 1,
      slotIndex: 0,
    };
    const model = {
      cells: [cell],
      cellByKey: new Map([[cell.key, cell]]),
      items: [],
      containers: [],
    } as unknown as CabinetSceneModel;

    const target = resolveSceneDeepLink(model, { focusItemId: null, cellParam: "s0:r1:c0" });

    expect(target.selectedCellKey).toBe(cell.key);
    expect(target.sheetOpen).toBe(true);
    expect(target.openDrawerKey).toBe(cell.key);
  });

  it("focus 命中后不再退回冲突的 cell；focus 失效时回退 cell；均未命中时清空选择", async () => {
    const model = await previewModel();
    const pouch = model.items.find((item) => item.id === "item-preview-pouch");
    expect(pouch).toBeTruthy();
    const otherCell = model.cells.find((cell) => cell.key !== pouch!.cellKey);

    const target = resolveSceneDeepLink(model, {
      focusItemId: pouch!.id,
      cellParam: otherCell?.key ?? null,
    });
    expect(target.selectedCellKey).toBe(pouch!.cellKey);

    const fallback = resolveSceneDeepLink(model, {
      focusItemId: "missing",
      cellParam: otherCell?.key ?? null,
    });
    expect(fallback.focusItemId).toBeNull();
    expect(fallback.selectedCellKey).toBe(otherCell!.key);

    expect(resolveSceneDeepLink(model, { focusItemId: "missing", cellParam: "不存在" })).toEqual({
      focusItemId: null,
      selectedCellKey: null,
      sheetOpen: false,
      openDrawerKey: null,
      openContainerIds: [],
    });
  });
});
