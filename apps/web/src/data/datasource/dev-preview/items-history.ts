/**
 * DEV 预览的照片排序与历史事件夹具（仅 DEV）。
 *
 * 边界：不含读写状态；供 `items.ts` 与列表/详情预览复用。
 */
import type { ItemHistoryEvent, ItemPhoto } from "@guiwei/shared";

/** 照片视图：按 sortOrder 排序，第一张即主图（与真实端点响应一致）。 */
export function photosOf(photos: readonly ItemPhoto[]): ItemPhoto[] {
  return [...photos]
    .sort((a, b) => a.sortOrder - b.sortOrder)
    .map((photo, index) => ({ ...photo, isPrimary: index === 0 }));
}

/** 历史事件：模型变更（预览用，指向上一可用模型）。 */
export function modelEvent(id: string, at: string): ItemHistoryEvent {
  return {
    id,
    type: "model_changed",
    at,
    actor: { memberId: "member-preview", displayName: "林太" },
    data: { modelId: "model-preview-lamp-legacy", revision: 1 },
  };
}

/** 历史事件：创建。 */
export function createdEvent(id: string, at: string): ItemHistoryEvent {
  return { id, type: "created", at, actor: { memberId: "member-preview", displayName: "林太" }, data: {} };
}

/** 历史事件：移动。 */
export function movedEvent(id: string, at: string): ItemHistoryEvent {
  return { id, type: "moved", at, actor: { memberId: "member-preview", displayName: "林太" }, data: {} };
}

/** 历史事件：状态变化。 */
export function statusEvent(id: string, at: string): ItemHistoryEvent {
  return { id, type: "status_changed", at, actor: null, data: {} };
}
