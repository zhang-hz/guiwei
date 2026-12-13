import { describe, expect, it } from "vitest";
import type { Room } from "@guiwei/shared";

import {
  createRoomDraft,
  describeRoomWriteError,
  draftToCreateRequest,
  draftToPatch,
  hasDuplicateRoomName,
  isRoomListEmpty,
  moveRoomIds,
  reorderRoomIds,
  ROOM_ICONS,
  roomDeleteConfirmText,
  roomIconName,
  roomToDraft,
  validateRoomDraft,
} from "./model";
import { AppError } from "../../data/http/app-error";

function room(id: string, overrides: Partial<Room> = {}): Room {
  return {
    id,
    name: `房间-${id}`,
    icon: null,
    color: "#c9805c",
    sortOrder: 1,
    coverFileId: null,
    note: null,
    version: 1,
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:00:00Z",
    ...overrides,
  };
}

describe("房间草稿与请求映射", () => {
  it("草稿校验：名称必填、上限与备注长度", () => {
    expect(validateRoomDraft(createRoomDraft()).name).toBeTruthy();
    expect(validateRoomDraft({ name: "   ", icon: "living", color: "#c9805c", note: "" }).name).toBeTruthy();
    expect(validateRoomDraft({ name: "x".repeat(25), icon: "living", color: "#c9805c", note: "" }).name).toBeTruthy();
    expect(validateRoomDraft({ name: "厨房", icon: "living", color: "#c9805c", note: "x".repeat(1001) }).note).toBeTruthy();
    expect(validateRoomDraft({ name: "厨房", icon: "living", color: "#c9805c", note: "" })).toEqual({});
  });

  it("创建请求带排序位，备注空串转 null", () => {
    const request = draftToCreateRequest({ name: " 厨房 ", icon: "kitchen", color: "#d2a24c", note: " " }, 4);
    expect(request).toEqual({
      name: "厨房",
      icon: "kitchen",
      color: "#d2a24c",
      note: null,
      sortOrder: 4,
    });
  });

  it("PATCH 只提交变化字段", () => {
    const existing = room("r1", { name: "厨房", color: "#d2a24c", note: null });
    expect(draftToPatch(roomToDraft(existing), existing)).toEqual({});
    const patch = draftToPatch({ name: "厨房", icon: "living", color: "#7d8f72", note: "防潮" }, existing);
    expect(patch).toEqual({ icon: "living", color: "#7d8f72", note: "防潮" });
  });
});

describe("房间排序", () => {
  const rooms = [room("a"), room("b"), room("c")];

  it("上移/下移生成覆盖全集的新顺序", () => {
    expect(moveRoomIds(rooms, "b", "up")).toEqual(["b", "a", "c"]);
    expect(moveRoomIds(rooms, "b", "down")).toEqual(["a", "c", "b"]);
  });

  it("拖动排序把源放到目标位置并覆盖全集", () => {
    expect(reorderRoomIds(rooms, "a", "c")).toEqual(["b", "c", "a"]);
    expect(reorderRoomIds(rooms, "c", "a")).toEqual(["c", "a", "b"]);
    expect(reorderRoomIds(rooms, "a", "a")).toBeNull();
    expect(reorderRoomIds(rooms, "missing", "a")).toBeNull();
  });

  it("边界与未知 id 不产生写请求", () => {
    expect(moveRoomIds(rooms, "a", "up")).toBeNull();
    expect(moveRoomIds(rooms, "c", "down")).toBeNull();
    expect(moveRoomIds(rooms, "missing", "up")).toBeNull();
  });
});

describe("房间图标与重名", () => {
  it("图标预设写入草稿并回读；未知图标回退客厅", () => {
    expect(createRoomDraft().icon).toBe(ROOM_ICONS[0]?.value);
    const draft = roomToDraft(room("r1", { icon: "kitchen" }));
    expect(draft.icon).toBe("kitchen");
    expect(roomIconName("kitchen")).toBe("sun");
    expect(roomIconName("unknown")).toBe("home");
  });

  it("重名检测忽略自身，仅提示不阻止", () => {
    const rooms = [room("r1", { name: "厨房" }), room("r2", { name: "书房" })];
    expect(hasDuplicateRoomName(rooms, "厨房")).toBe(true);
    expect(hasDuplicateRoomName(rooms, " 厨房 ")).toBe(true);
    expect(hasDuplicateRoomName(rooms, "厨房", "r1")).toBe(false);
    expect(hasDuplicateRoomName(rooms, "   ")).toBe(false);
    expect(hasDuplicateRoomName(rooms, "次卧")).toBe(false);
  });
});

describe("房间写错误与删除提示", () => {
  it("非空房间与版本冲突给可读原因", () => {
    expect(
      describeRoomWriteError(new AppError({ code: "ROOM_NOT_EMPTY", status: 409, title: "x" })),
    ).toContain("房间还有柜子");
    expect(
      describeRoomWriteError(new AppError({ code: "CONFLICT", status: 409, title: "x" })),
    ).toContain("重新加载");
    expect(
      describeRoomWriteError(new AppError({ code: "FORBIDDEN", status: 403, title: "x" })),
    ).toContain("管理员");
    expect(describeRoomWriteError(new AppError({ code: "INTERNAL", status: 0, title: "x" }))).toContain("网络");
  });

  it("删除确认说明影响范围（有柜子时明确会被拒绝）", () => {
    const target = room("r1", { name: "厨房" });
    expect(roomDeleteConfirmText(target, 0)).toContain("确认删除");
    expect(roomDeleteConfirmText(target, 2)).toContain("2 个柜子");
    expect(roomDeleteConfirmText(target, 2)).toContain("需要先移动或删除");
  });

  it("空列表识别", () => {
    expect(isRoomListEmpty(undefined)).toBe(true);
    expect(isRoomListEmpty([])).toBe(true);
    expect(isRoomListEmpty([room("a")])).toBe(false);
  });
});

