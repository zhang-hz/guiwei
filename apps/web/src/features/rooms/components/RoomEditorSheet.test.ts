import { describe, expect, it } from "vitest";
import type { Room } from "@guiwei/shared";

import { roomEditorInitialState } from "./RoomEditorSheet";
import { draftToPatch } from "../model";
import { ROOM_COLORS } from "../model";

function room(overrides: Partial<Room> = {}): Room {
  return {
    id: "room-1",
    name: "厨房",
    icon: null,
    color: "#7d8f72",
    sortOrder: 1,
    coverFileId: "file-cover-1",
    note: "换季收纳",
    version: 3,
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:00:00Z",
    ...overrides,
  };
}

describe("RoomEditorSheet 编辑态回填", () => {
  it("新建态使用默认草稿且无封面", () => {
    const state = roomEditorInitialState(null);
    expect(state.draft.name).toBe("");
    expect(state.draft.color).toBe(ROOM_COLORS[0]?.value);
    expect(state.coverFileId).toBeNull();
  });

  it("编辑态回填名称/色调/备注/封面（UI-0396~0402）", () => {
    const state = roomEditorInitialState(room());
    expect(state.draft).toEqual({ name: "厨房", icon: "", color: "#7d8f72", note: "换季收纳" });
    expect(state.coverFileId).toBe("file-cover-1");
  });

  it("切换编辑目标后回填新目标，而不是沿用上一个目标", () => {
    const first = roomEditorInitialState(room());
    const second = roomEditorInitialState(room({ id: "room-2", name: "次卧", color: "#d2a24c", note: null, coverFileId: null }));
    expect(second.draft.name).toBe("次卧");
    expect(second.draft.color).toBe("#d2a24c");
    expect(second.coverFileId).toBeNull();
    expect(first.draft.name).toBe("厨房");
  });

  it("保存 payload 基于回填后的最新编辑（名称/色调/备注）", () => {
    const target = room();
    const state = roomEditorInitialState(target);
    const patch = draftToPatch({ ...state.draft, name: "厨房（改）", color: "#c9805c", note: "防潮" }, target);
    expect(patch).toEqual({ name: "厨房（改）", color: "#c9805c", note: "防潮" });  });
});
