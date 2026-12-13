// @vitest-environment node
import { describe, expect, it } from "vitest";
import { CabinetDTO, Room as RoomSchema, type CabinetDTO as Cabinet, type Room } from "@guiwei/shared";

import {
  CABINET_SORT_OPTIONS,
  cabinetCells,
  cabinetCountLabel,
  cabinetDimLabel,
  cabinetRowCount,
  cabinetTemplateLabel,
  defaultRoomId,
  filterCabinets,
  nextCabinetSort,
  parseCabinetViewState,
  roomNameById,
  structureImpactLabel,
  writeCabinetViewState,
} from "./cabinet-view-model";

/** 测试柜体：两分区（一列两层 + 一列一层），共 3 个格位。 */
function cabinet(overrides: Record<string, unknown> = {}): Cabinet {
  return CabinetDTO.parse({
    id: "cab-1",
    roomId: "room-bed",
    name: "次卧衣柜",
    template: "wardrobe",
    structure: {
      schema: "guiwei.cabinet/2",
      generatorVersion: 1,
      template: "wardrobe",
      dimsCm: { w: 180, h: 220, d: 60 },
      sections: [
        {
          id: "s1",
          widthRatio: 0.5,
          rows: [
            { id: "r1", heightRatio: 0.5, kind: "shelf", slots: 2 },
            { id: "r2", heightRatio: 0.5, kind: "hanging", slots: 1 },
          ],
        },
        {
          id: "s2",
          widthRatio: 0.5,
          rows: [{ id: "r3", heightRatio: 1, kind: "drawer", slots: 1 }],
        },
      ],
      doors: { type: "hinged", count: 2, handle: "edge" },
      material: { carcass: "cream", front: "cream", handle: "metal" },
      options: { showBackPanel: true, skirtingCm: 0 },
    },
    structureRevision: 2,
    generatorVersion: 1,
    version: 3,
    coverFileId: null,
    sortOrder: 0,
    note: null,
    deletedAt: null,
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-05T00:00:00Z",
    ...overrides,
  });
}

function room(id: string, name: string): Room {
  return RoomSchema.parse({
    id,
    name,
    sortOrder: 0,
    version: 1,
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:00:00Z",
  });
}

const rooms = [room("room-bed", "次卧"), room("room-kitchen", "厨房")];

describe("柜子视图 URL 状态", () => {
  it("默认值回落", () => {
    expect(parseCabinetViewState(new URLSearchParams())).toEqual({
      q: "",
      roomId: "",
      sort: "updated",
      dir: "desc",
      selectedId: null,
    });
  });

  it("非法排序与方向回落到默认，合法值保留", () => {
    const parsed = parseCabinetViewState(
      new URLSearchParams("q=衣柜&room=room-bed&sort=cells&dir=asc&cabinet=cab-1&sort2=bad"),
    );
    expect(parsed).toEqual({
      q: "衣柜",
      roomId: "room-bed",
      sort: "cells",
      dir: "asc",
      selectedId: "cab-1",
    });
    expect(parseCabinetViewState(new URLSearchParams("sort=bogus&dir=up")).sort).toBe("updated");
    expect(parseCabinetViewState(new URLSearchParams("sort=bogus&dir=up")).dir).toBe("desc");
  });

  it("写回 URL 时删除默认值并保留其它参数", () => {
    const current = new URLSearchParams("density=compact&q=旧&cabinet=cab-9");
    const next = writeCabinetViewState(current, {
      q: "",
      roomId: "",
      sort: "updated",
      dir: "desc",
      selectedId: null,
    });
    expect(next.get("density")).toBe("compact");
    expect(next.get("q")).toBeNull();
    expect(next.get("sort")).toBeNull();
    expect(next.get("dir")).toBeNull();
    expect(next.get("cabinet")).toBeNull();
  });

  it("排序选项稳定且唯一", () => {
    const values = CABINET_SORT_OPTIONS.map((option) => option.value);
    expect(new Set(values).size).toBe(values.length);
  });
});

describe("柜子筛选与排序", () => {
  const rows = [
    cabinet(),
    cabinet({
      id: "cab-2",
      roomId: "room-kitchen",
      name: "厨房吊柜",
      template: "wall_cabinet",
      updatedAt: "2026-01-09T00:00:00Z",
    }),
  ];

  it("关键词匹配名称/房间名/模板名，大小写不敏感", () => {
    expect(filterCabinets(rows, rooms, { q: "厨房", roomId: "", sort: "updated", dir: "desc" }).map((row) => row.id)).toEqual(["cab-2"]);
    expect(filterCabinets(rows, rooms, { q: "吊柜", roomId: "", sort: "updated", dir: "desc" }).map((row) => row.id)).toEqual(["cab-2"]);
    expect(filterCabinets(rows, rooms, { q: "次卧", roomId: "", sort: "updated", dir: "desc" }).map((row) => row.id)).toEqual(["cab-1"]);
  });

  it("房间筛选优先于关键词", () => {
    expect(
      filterCabinets(rows, rooms, { q: "", roomId: "room-bed", sort: "updated", dir: "desc" }),
    ).toHaveLength(1);
    expect(
      filterCabinets(rows, rooms, { q: "厨房", roomId: "room-bed", sort: "updated", dir: "desc" }),
    ).toHaveLength(0);
  });

  it("按更新时间/名称/格位排序，方向可切换", () => {
    expect(
      filterCabinets(rows, rooms, { q: "", roomId: "", sort: "updated", dir: "desc" })[0]?.id,
    ).toBe("cab-2");
    expect(
      filterCabinets(rows, rooms, { q: "", roomId: "", sort: "updated", dir: "asc" })[0]?.id,
    ).toBe("cab-1");
    expect(
      filterCabinets(rows, rooms, { q: "", roomId: "", sort: "name", dir: "asc" }).map(
        (row) => row.id,
      ),
    ).toEqual(["cab-2", "cab-1"]);
  });

  it("点击同列切换方向，新列用默认方向", () => {
    expect(nextCabinetSort({ sort: "updated", dir: "desc" }, "updated")).toEqual({
      sort: "updated",
      dir: "asc",
    });
    expect(nextCabinetSort({ sort: "updated", dir: "asc" }, "name")).toEqual({
      sort: "name",
      dir: "asc",
    });
    expect(nextCabinetSort({ sort: "name", dir: "asc" }, "cells")).toEqual({
      sort: "cells",
      dir: "desc",
    });
  });
});

describe("柜子展示文案", () => {
  it("尺寸/模板/格位/层数来自共享数据", () => {
    const row = cabinet();
    expect(cabinetDimLabel(row)).toBe("180 × 220 × 60 cm");
    expect(cabinetTemplateLabel(row.template)).toBe("衣柜");
    expect(cabinetCells(row)).toBe(4);
    expect(cabinetRowCount(row)).toBe(3);
    expect(roomNameById(rooms, row.roomId)).toBe("次卧");
    expect(roomNameById(rooms, "missing")).toBe("未知房间");
    expect(defaultRoomId(rooms)).toBe("room-bed");
    expect(defaultRoomId([])).toBe("");
  });

  it("计数文案区分筛选与全部", () => {
    expect(cabinetCountLabel(3, 3)).toContain("共 3");
    expect(cabinetCountLabel(1, 3)).toContain("1 / 3");
  });

  it("结构迁移摘要覆盖新增/移除与待归位", () => {
    expect(
      structureImpactLabel({ itemsMovedToInbox: 2, containersMovedToInbox: 1, added: 4, removed: 3 }),
    ).toBe("新增 4 个格位；移除 3 个格位；2 件物品进入待归位；1 个收纳盒进入待归位");
    expect(
      structureImpactLabel({ itemsMovedToInbox: 0, containersMovedToInbox: 0, added: 1, removed: 0 }),
    ).toBe("新增 1 个格位；移除 0 个格位");
  });
});
