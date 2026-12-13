import { describe, expect, it } from "vitest";
import { ItemPhoto } from "@guiwei/shared";

import {
  describePhotoError,
  moveDraftFileIds,
  movePhotoPlan,
  photoActionBlockedReason,
  photoAfterRemoval,
  promoteDraftFileId,
  removeDraftFileId,
} from "./photo-model";

function photo(id: string, sortOrder: number, isPrimary = false): ItemPhoto {
  return {
    id,
    fileId: `file-${id}`,
    sortOrder,
    isPrimary,
    url: `https://example.test/${id}.jpg`,
    thumbUrl: `https://example.test/${id}-thumb.jpg`,
    width: 100,
    height: 100,
  };
}

describe("照片排序与主图", () => {
  it("后移一张照片时给出逐行排序计划", () => {
    const photos = [photo("a", 0, true), photo("b", 1), photo("c", 2)];

    expect(movePhotoPlan(photos, "a", "down")).toEqual([
      { photoId: "b", sortOrder: 0 },
      { photoId: "a", sortOrder: 1 },
    ]);
    expect(movePhotoPlan(photos, "b", "up")).toEqual([
      { photoId: "b", sortOrder: 0 },
      { photoId: "a", sortOrder: 1 },
    ]);
  });

  it("越界与未知照片不产生写请求", () => {
    const photos = [photo("a", 0, true), photo("b", 1)];

    expect(movePhotoPlan(photos, "a", "up")).toEqual([]);
    expect(movePhotoPlan(photos, "b", "down")).toEqual([]);
    expect(movePhotoPlan(photos, "missing", "up")).toEqual([]);
  });

  it("删除主图后把最小 sortOrder 升为主图", () => {
    const photos = [photo("a", 0, true), photo("b", 1), photo("c", 2)];
    const result = photoAfterRemoval(photos, "a");

    expect(result.promotedPhotoId).toBe("b");
    expect(result.photos.map((entry) => [entry.id, entry.sortOrder, entry.isPrimary])).toEqual([
      ["b", 0, true],
      ["c", 1, false],
    ]);
    expect(photoAfterRemoval([photo("a", 0, true)], "a")).toEqual({ photos: [], promotedPhotoId: null });
  });
});

describe("照片操作可用性", () => {
  it("只读、离线与上限分别给出可读原因", () => {
    expect(photoActionBlockedReason({ canWrite: false, online: true, count: 1, adding: false })).toContain("只读");
    expect(photoActionBlockedReason({ canWrite: true, online: false, count: 1, adding: false })).toContain("离线");
    expect(photoActionBlockedReason({ canWrite: true, online: true, count: 10, adding: true })).toContain("最多 10 张");
    expect(photoActionBlockedReason({ canWrite: true, online: true, count: 10, adding: false })).toBeNull();
    expect(photoActionBlockedReason({ canWrite: true, online: true, count: 3, adding: true })).toBeNull();
  });

  it("失败文案按稳定状态码解释", () => {
    expect(describePhotoError({ status: 403 })).toContain("不能修改照片");
    expect(describePhotoError({ status: 409 })).toContain("重新加载");
    expect(describePhotoError({ status: 415 })).toContain("格式");
    expect(describePhotoError(null)).toContain("请重试");
  });
});

describe("草稿照片顺序", () => {
  it("设为主图把文件移到最前，排序前后移动，删除移除自身", () => {
    const fileIds = ["f1", "f2", "f3"];

    expect(promoteDraftFileId(fileIds, "f3")).toEqual(["f3", "f1", "f2"]);
    expect(moveDraftFileIds(fileIds, "f3", "up")).toEqual(["f1", "f3", "f2"]);
    expect(moveDraftFileIds(fileIds, "f1", "down")).toEqual(["f2", "f1", "f3"]);
    expect(moveDraftFileIds(fileIds, "f1", "up")).toEqual(["f1", "f2", "f3"]);
    expect(removeDraftFileId(fileIds, "f2")).toEqual(["f1", "f3"]);
    expect(promoteDraftFileId(fileIds, "missing")).toEqual(fileIds);
  });
});
