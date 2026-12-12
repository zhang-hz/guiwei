/**
 * 物品照片的纯视图逻辑：排序、主图顺延、增删上限与重排提交计划。
 *
 * 职责：把「设为主图 / 删除 / 上移 / 下移」翻译成服务端可执行的排序更新，
 * 页面与组件只消费结果；不触网、不依赖 React。
 *
 * 契约依据：`PATCH /items/:id/photos/:photoId` 支持 `isPrimary`（整体重排）与
 * `sortOrder`（单行排序值）；`sortOrder=0` 即主图（`docs/architecture/implementation/data-and-api.md` §7.6）。
 * 边界：服务端没有批量重排端点，因此移动一张照片需要在同一排序值空间内逐行写回；
 * 写入顺序保证每步结束时不会出现重复的最终排序值。
 */
import type { ItemPhoto } from "@guiwei/shared";

import { ITEM_PHOTO_LIMIT, sortedPhotos } from "./detail-model";

/** 图片操作的失败文案（按稳定错误码；不展示服务端 detail）。 */
export function describePhotoError(error: unknown): string {
  const status = (error as { status?: number } | null)?.status;
  if (status === 403) return "当前角色不能修改照片，请联系家庭管理员。";
  if (status === 404) return "这件物品或照片已经不存在，刷新后重试。";
  if (status === 409) return "家人刚修改过照片，已重新加载最新顺序，请再试一次。";
  if (status === 413 || status === 415) return "照片格式或大小不支持，请换一张 JPG/PNG/WebP/AVIF 图片。";
  if (status === 422) return "照片数量或排序不合法，请刷新后重试。";
  if (status === 429) return "操作太频繁，请稍后再试。";
  return "照片操作没有完成，请重试。";
}

/** 上传失败文案（上传编排已给出可读原因，这里只兜底）。 */
export function describePhotoUploadError(message: string | null | undefined): string {
  return message?.trim() || "照片上传没有完成，请重试。";
}

/** 新加入照片的排序值：接在最后一张之后。 */
export function nextPhotoSortOrder(photos: readonly ItemPhoto[]): number {
  if (photos.length === 0) return 0;
  return Math.max(...photos.map((photo) => photo.sortOrder)) + 1;
}

/**
 * 把某张照片移到前一位/后一位。
 *
 * @returns 需要按顺序写回的 `{photoId, sortOrder}`；越界时返回空数组。
 */
export function movePhotoPlan(
  photos: readonly ItemPhoto[],
  photoId: string,
  direction: "up" | "down",
): { photoId: string; sortOrder: number }[] {
  const ordered = sortedPhotos(photos);
  const index = ordered.findIndex((photo) => photo.id === photoId);
  if (index < 0) return [];
  const target = direction === "up" ? index - 1 : index + 1;
  if (target < 0 || target >= ordered.length) return [];
  const next = [...ordered];
  const [moving] = next.splice(index, 1);
  if (!moving) return [];
  next.splice(target, 0, moving);
  return next
    .map((photo, position) => ({ photoId: photo.id, sortOrder: position }))
    .filter((entry) => {
      const before = ordered.find((photo) => photo.id === entry.photoId);
      return before ? before.sortOrder !== entry.sortOrder : true;
    });
}

/** 删除后新的主图（服务端会把最小 sortOrder 升为主图；这里用于乐观展示）。 */
export function photoAfterRemoval(
  photos: readonly ItemPhoto[],
  photoId: string,
): { photos: ItemPhoto[]; promotedPhotoId: string | null } {
  const remaining = sortedPhotos(photos).filter((photo) => photo.id !== photoId);
  if (remaining.length === 0) return { photos: [], promotedPhotoId: null };
  const next = remaining.map((photo, index) => ({
    ...photo,
    sortOrder: index,
    isPrimary: index === 0,
  }));
  const removedWasPrimary = photos.some((photo) => photo.id === photoId && photo.isPrimary);
  return { photos: next, promotedPhotoId: removedWasPrimary ? next[0]?.id ?? null : null };
}

/** 照片数量是否已达上限。 */
export function photoLimitReached(count: number): boolean {
  return count >= ITEM_PHOTO_LIMIT;
}

/** 照片操作可用性：只读/离线/上限分别给出禁用原因。 */
export function photoActionBlockedReason(input: {
  canWrite: boolean;
  online: boolean;
  count: number;
  /** 是否为新增动作（受上限约束）。 */
  adding: boolean;
}): string | null {
  if (!input.online) return "当前离线，照片修改需要联网";
  if (!input.canWrite) return "你是只读成员，不能修改照片";
  if (input.adding && photoLimitReached(input.count)) {
    return `每个物品最多 ${ITEM_PHOTO_LIMIT} 张照片，删除后再添加`;
  }
  return null;
}

/** 本地草稿的照片顺序调整（新增/删除/设主图/排序，尚未提交）。 */
export function moveDraftFileIds(
  fileIds: readonly string[],
  fileId: string,
  direction: "up" | "down",
): string[] {
  const index = fileIds.indexOf(fileId);
  if (index < 0) return [...fileIds];
  const target = direction === "up" ? index - 1 : index + 1;
  if (target < 0 || target >= fileIds.length) return [...fileIds];
  const next = [...fileIds];
  const [moving] = next.splice(index, 1);
  if (!moving) return [...fileIds];
  next.splice(target, 0, moving);
  return next;
}

/** 设为主图 = 把文件移到最前（创建请求里第一张即主图）。 */
export function promoteDraftFileId(fileIds: readonly string[], fileId: string): string[] {
  const next = fileIds.filter((id) => id !== fileId);
  return fileIds.includes(fileId) ? [fileId, ...next] : [...fileIds];
}

/** 从草稿里移除一张照片。 */
export function removeDraftFileId(fileIds: readonly string[], fileId: string): string[] {
  return fileIds.filter((id) => id !== fileId);
}
