/**
 * 房间视图模型：草稿校验、请求映射、排序与错误文案。
 *
 * 权威依据：`data-and-api.md` §7.3（房间端点）、§6.4（If-Match）、§6.5（排序）；
 * `05-system-flows.md` §8（房间管理流程与失败路径）。
 *
 * 约束：房间只做空间分组，不参与容量计算；删除要求房间为空（服务端 409 `ROOM_NOT_EMPTY`），
 * 客户端不静默级联删除。
 */
import type { Room, RoomPatchRequest, RoomWriteRequest } from "@guiwei/shared";

import type { IconName } from "../../lib/icons";
import { isAppError } from "../../data/http/app-error";

/** 房间图标预设：`value` 写入 `Room.icon`，`icon` 只用于界面渲染。 */
export const ROOM_ICONS: readonly {
  value: string;
  label: string;
  icon: IconName;
}[] = [
  { value: "living", label: "客厅", icon: "home" },
  { value: "bedroom", label: "卧室", icon: "moon" },
  { value: "kitchen", label: "厨房", icon: "sun" },
  { value: "study", label: "书房", icon: "folder" },
  { value: "storage", label: "储藏", icon: "box" },
  { value: "bath", label: "浴室", icon: "wave" },
];

/** 未知/空图标回退到客厅，避免渲染空占位。 */
export function roomIconName(icon: string | null | undefined): IconName {
  return ROOM_ICONS.find((entry) => entry.value === icon)?.icon ?? "home";
}

/** 房间可选色调（与设计 token 的六个强调色一致）。 */
export const ROOM_COLORS: readonly { value: string; label: string }[] = [
  { value: "#c9805c", label: "陶土" },
  { value: "#d2a24c", label: "赭石" },
  { value: "#c08479", label: "玫瑰" },
  { value: "#7d8f72", label: "鼠尾草" },
  { value: "#6f8199", label: "石板" },
  { value: "#9786a8", label: "丁香" },
];

/** 房间名上限（设计规格 ≤24 字；服务端 schema 更宽，客户端不放大规格）。 */
export const ROOM_NAME_MAX = 24;

/** 房间表单草稿（只包含页面可编辑字段）。 */
export interface RoomDraft {
  name: string;
  icon: string;
  color: string;
  note: string;
}

/** 新建房间的默认草稿。 */
export function createRoomDraft(): RoomDraft {
  return {
    name: "",
    icon: ROOM_ICONS[0]?.value ?? "living",
    color: ROOM_COLORS[0]?.value ?? "#c9805c",
    note: "",
  };
}

/** 已有房间 → 草稿。 */
export function roomToDraft(room: Room): RoomDraft {
  return {
    name: room.name,
    icon: room.icon ?? "",
    color: room.color ?? ROOM_COLORS[0]?.value ?? "#c9805c",
    note: room.note ?? "",
  };
}

/** 草稿校验：返回字段错误（空对象表示通过）。 */
export function validateRoomDraft(draft: RoomDraft): Record<string, string> {
  const errors: Record<string, string> = {};
  const name = draft.name.trim();
  if (name.length === 0) errors.name = "请填写房间名";
  else if ([...name].length > ROOM_NAME_MAX) errors.name = `房间名最多 ${ROOM_NAME_MAX} 个字符`;
  if (draft.note.length > 1000) errors.note = "备注最多 1000 个字符";
  return errors;
}

/** 是否已有同名房间（重名允许，但 UI 要提示「继续创建？」）。 */
export function hasDuplicateRoomName(
  rooms: readonly Pick<Room, "id" | "name">[],
  name: string,
  exceptId?: string,
): boolean {
  const normalized = name.trim();
  if (normalized.length === 0) return false;
  return rooms.some((room) => room.id !== exceptId && room.name.trim() === normalized);
}

/** 草稿 → 创建请求；`sortOrder` 取当前列表末尾，保持新建房间排在最后。 */
export function draftToCreateRequest(draft: RoomDraft, nextSortOrder: number): RoomWriteRequest {
  return {
    name: draft.name.trim(),
    icon: draft.icon,
    color: draft.color,
    note: draft.note.trim() || null,
    sortOrder: nextSortOrder,
  };
}

/** 草稿 → PATCH 请求（只提交变化字段；If-Match 由调用方带版本）。 */
export function draftToPatch(draft: RoomDraft, room: Room): RoomPatchRequest {
  const patch: RoomPatchRequest = {};
  const name = draft.name.trim();
  if (name !== room.name) patch.name = name;
  if (draft.icon !== (room.icon ?? "")) patch.icon = draft.icon;
  const color = draft.color;
  if (color !== (room.color ?? "")) patch.color = color;
  const note = draft.note.trim() || null;
  if (note !== room.note) patch.note = note;
  return patch;
}

/**
 * 计算「上移/下移」后的完整 id 顺序。
 *
 * 服务端 `POST /rooms/reorder` 要求 ids 覆盖当前集合；已到边界时返回 null（不产生写请求）。
 */
export function moveRoomIds(
  rooms: readonly Room[],
  roomId: string,
  direction: "up" | "down",
): string[] | null {
  const ids = rooms.map((room) => room.id);
  const index = ids.indexOf(roomId);
  if (index < 0) return null;
  const target = direction === "up" ? index - 1 : index + 1;
  if (target < 0 || target >= ids.length) return null;
  const next = [...ids];
  const [moved] = next.splice(index, 1);
  if (!moved) return null;
  next.splice(target, 0, moved);
  return next;
}

/** 拖动排序：把 `sourceId` 放到 `targetId` 的位置，返回覆盖全集的新顺序。 */
export function reorderRoomIds(
  rooms: readonly Room[],
  sourceId: string,
  targetId: string,
): string[] | null {
  const ids = rooms.map((room) => room.id);
  const from = ids.indexOf(sourceId);
  const to = ids.indexOf(targetId);
  if (from < 0 || to < 0 || from === to) return null;
  const next = [...ids];
  const [moved] = next.splice(from, 1);
  if (!moved) return null;
  next.splice(to, 0, moved);
  return next;
}

/** 房间写失败的文案：优先按稳定错误码解释领域原因（05 §8）。 */
export function describeRoomWriteError(error: unknown): string {
  if (isAppError(error)) {
    switch (error.code) {
      case "ROOM_NOT_EMPTY":
        return "房间还有柜子，先把柜子移到其他房间或删除后再试";
      case "CONFLICT":
        return "家人刚修改过这个房间，已重新加载最新内容";
      case "PRECONDITION_REQUIRED":
        return "房间信息已变化，请重新加载后再保存";
      case "FORBIDDEN":
        return "只有家庭管理员或编辑成员可以修改房间";
      case "NOT_FOUND":
        return "房间不存在或已被删除";
      default:
        break;
    }
    if (error.isNetworkError) return "网络连接失败，请检查后重试";
    return error.title;
  }
  return "操作没有完成，请重试";
}

/** 房间删除的二次确认文案（说明影响范围与可逆性）。 */
export function roomDeleteConfirmText(room: Room, cabinetCount: number): string {
  if (cabinetCount > 0) {
    return `「${room.name}」还有 ${cabinetCount} 个柜子，需要先移动或删除柜子后再删除房间。`;
  }
  return `确认删除房间「${room.name}」？房间内没有柜子，删除后不可恢复。`;
}

/** 房间封面用途键：与共享 `FileKind` 对齐（上传预检使用）。 */
export const ROOM_COVER_KIND = "room_cover" as const;

/** 房间列表是否为空。 */
export function isRoomListEmpty(rooms: readonly Room[] | undefined): boolean {
  return !rooms || rooms.length === 0;
}
