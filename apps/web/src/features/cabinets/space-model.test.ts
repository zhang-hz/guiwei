import { describe, expect, it } from "vitest";
import { CabinetListResponse, RoomListResponse, type CabinetDTO, type Room } from "@guiwei/shared";

import {
  spaceModelCapability,
  spaceModelGenerateHref,
  spaceModelRef,
  spaceModelWriteReason,
} from "./space-model";

const CABINET = CabinetListResponse.parse({
  items: [
    {
      id: "cab-1",
      roomId: "room-1",
      name: "文件柜",
      template: "wardrobe",
      structure: {
        schema: "guiwei.cabinet/2",
        generatorVersion: 1,
        template: "wardrobe",
        dimsCm: { w: 120, h: 200, d: 50 },
        sections: [
          {
            id: "s1",
            widthRatio: 1,
            rows: [{ id: "r1", heightRatio: 1, kind: "shelf", slots: 2 }],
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
    },
  ],
}).items[0]!;

const ROOM = RoomListResponse.parse({
  items: [
    {
      id: "room-1",
      name: "书房",
      color: "#7d8f72",
      note: null,
      sortOrder: 1,
      version: 1,
      createdAt: "2026-01-01T00:00:00Z",
      updatedAt: "2026-01-01T00:00:00Z",
    },
  ],
}).items[0]!;

describe("空间模型能力检测", () => {
  it("当前 CabinetDTO 没有 model 字段：柜体与房间都返回能力缺口", () => {
    expect(spaceModelRef(CABINET)).toBeNull();
    const cabinet = spaceModelCapability({ kind: "cabinet", id: "cab-1", name: "文件柜" }, CABINET);
    expect(cabinet.available).toBe(false);
    if (cabinet.available) return;
    expect(cabinet.reason).toContain("3D 场景");

    const room = spaceModelCapability({ kind: "room", id: "room-1", name: "书房" }, CABINET);
    expect(room.available).toBe(false);
    if (room.available) return;
    expect(room.reason).toContain("房间的样子");
  });

  it("服务端未来下发 model 扩展字段时自动启用查看", () => {
    const withModel = { ...CABINET, model: { modelId: "model-1", revision: 2 } } as CabinetDTO;
    expect(spaceModelRef(withModel)).toEqual({ modelId: "model-1", revision: 2 });
    const capability = spaceModelCapability(
      { kind: "cabinet", id: "cab-1", name: "文件柜" },
      withModel,
    );
    expect(capability.available).toBe(true);

    const roomWithModel = { ...ROOM, model: { modelId: "model-room", revision: 1 } } as Room;
    const roomCapability = spaceModelCapability(
      { kind: "room", id: "room-1", name: "书房" },
      null,
      roomWithModel,
    );
    expect(roomCapability.available).toBe(true);
    if (!roomCapability.available) return;
    expect(roomCapability.model.modelId).toBe("model-room");
  });

  it("形状非法的扩展字段不当成模型", () => {
    expect(
      spaceModelRef({ ...CABINET, model: { modelId: "", revision: 1 } } as unknown as CabinetDTO),
    ).toBeNull();
    expect(
      spaceModelRef({ ...CABINET, model: { modelId: "m", revision: "1" } } as unknown as CabinetDTO),
    ).toBeNull();
    expect(spaceModelRef({ ...CABINET, model: "m" } as unknown as CabinetDTO)).toBeNull();
    expect(spaceModelRef(null)).toBeNull();
  });
});

describe("空间模型入口", () => {
  it("生成入口携带空间来源与目标 id，不预填房间/柜体名称", () => {
    const href = spaceModelGenerateHref({ kind: "cabinet", id: "cab-1", name: "文件柜" });
    expect(href).toContain("source=spaces");
    expect(href).toContain("cabinet=cab-1");
    expect(href).not.toContain("name=");

    const roomHref = spaceModelGenerateHref({ kind: "room", id: "room-1", name: "书房" });
    expect(roomHref).toContain("room=room-1");
  });

  it("权限优先于离线，viewer/离线都有可读原因", () => {
    expect(spaceModelWriteReason({ canWrite: false, online: false })).toContain("只读成员");
    expect(spaceModelWriteReason({ canWrite: true, online: false })).toContain("离线");
    expect(spaceModelWriteReason({ canWrite: true, online: true })).toBeNull();
  });
});
