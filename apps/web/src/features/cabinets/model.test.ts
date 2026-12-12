import { describe, expect, it } from "vitest";
import type { CabinetDTO, Room } from "@guiwei/shared";

import {
  cabinetCellCount,
  cabinetVisual,
  DEFAULT_ROOM_COLOR,
  groupCabinetsByRoom,
  roomTint,
  roomTintSoft,
  spacesPageState,
} from "./model";

function room(id: string, overrides: Partial<Room> = {}): Room {
  return {
    id,
    name: id,
    icon: null,
    color: null,
    sortOrder: 1,
    coverFileId: null,
    note: null,
    version: 1,
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:00:00Z",
    ...overrides,
  };
}

function cabinet(id: string, roomId: string, overrides: Partial<CabinetDTO> = {}): CabinetDTO {
  return {
    id,
    roomId,
    name: `柜子-${id}`,
    template: "wardrobe",
    structure: {
      schema: "guiwei.cabinet/2",
      generatorVersion: 1,
      template: "wardrobe",
      dimsCm: { w: 120, h: 200, d: 50 },
      sections: [
        {
          id: "a",
          widthRatio: 1,
          rows: [
            { id: "r1", heightRatio: 0.5, kind: "shelf", slots: 2 },
            { id: "r2", heightRatio: 0.5, kind: "drawer", slots: 1 },
          ],
        },
      ],
      doors: { type: "hinged", count: 2, handle: "edge" },
      material: { carcass: "cream", front: "cream", handle: "metal" },
      options: { showBackPanel: true, skirtingCm: 0 },
    },
    structureRevision: 1,
    generatorVersion: 1,
    version: 1,
    coverFileId: null,
    sortOrder: 1,
    note: null,
    deletedAt: null,
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:00:00Z",
    ...overrides,
  };
}

describe("柜体分组与格位计数", () => {
  it("按房间顺序分组，未匹配的柜子不丢但不出现在分组", () => {
    const rooms = [room("r1"), room("r2")];
    const cabinets = [cabinet("c1", "r1"), cabinet("c2", "r1"), cabinet("c3", "r2")];
    const groups = groupCabinetsByRoom(rooms, cabinets);
    expect(groups).toHaveLength(2);
    expect(groups[0]?.cabinets.map((item) => item.id)).toEqual(["c1", "c2"]);
    expect(groups[1]?.cabinets.map((item) => item.id)).toEqual(["c3"]);
    expect(groups[0]?.room.id).toBe("r1");
  });

  it("格位数量来自共享确定性算法（2 格 + 1 格）", () => {
    expect(cabinetCellCount(cabinet("c1", "r1"))).toBe(3);
  });

  it("模板映射到微缩插画变体", () => {
    expect(cabinetVisual("drawer_unit")).toBe("drawer");
    expect(cabinetVisual("wall_cabinet")).toBe("kitchen");
    expect(cabinetVisual("bookshelf")).toBe("bookshelf");
    expect(cabinetVisual("shoe_rack")).toBe("shoe");
    expect(cabinetVisual("custom")).toBe("wardrobe");
  });

  it("房间色调为空时使用设计 token 兜底", () => {
    expect(roomTint(room("r1"))).toBe(DEFAULT_ROOM_COLOR);
    expect(roomTint(room("r1", { color: "#7d8f72" }))).toBe("#7d8f72");
    expect(roomTintSoft(room("r1", { color: "#7d8f72" }))).toContain("#7d8f72");
  });
});

describe("空间页页面态", () => {
  const ready = { isPending: false, isError: false, hasData: true };

  it("首次加载且无缓存时进入 loading", () => {
    expect(
      spacesPageState([{ isPending: true, isError: false, hasData: false }, ready, ready]),
    ).toBe("loading");
  });

  it("无缓存的请求失败进入 error", () => {
    expect(
      spacesPageState([ready, { isPending: false, isError: true, hasData: false }, ready]),
    ).toBe("error");
  });

  it("后台重取失败但有旧内容时保持 ready（刷新失败保留旧内容）", () => {
    expect(
      spacesPageState([ready, { isPending: false, isError: true, hasData: true }, ready]),
    ).toBe("ready");
  });

  it("重取中且已有内容时保持 ready，由同步细条提示", () => {
    expect(
      spacesPageState([{ isPending: false, isError: false, hasData: true }, ready, ready]),
    ).toBe("ready");
  });
});
