/**
 * 添加物品（新建）阶段的照片管理。
 *
 * 新建流程还没有物品 id，照片以「已上传文件 id 列表」的形式保存在草稿里：
 * 第一张即主图，其余按顺序成为附图。上传仍走 `features/media/upload-flow`
 * （kind=item_photo），保存时整体作为 `CreateItemRequest.photoFileIds` 提交。
 *
 * 条码交接下载的商品图独立保存并固定显示在最后一张：用户照片在前、商品图在后，
 * 商品图只锁定排序与设主图，仍可删除；两者合计计入 10 张上限。
 *
 * 与编辑流程的差异：这里没有照片服务端 id，删除只是从草稿列表移除；
 * 编辑流程直接写服务端照片（见 `ItemPhotoGallery` 的 `ItemPhotoManager`）。
 */
import { useMemo, useState } from "react";

import { useDataSource } from "../../../data/datasource/context";
import { ITEM_PHOTO_LIMIT } from "../detail-model";
import { createPhotoUploader } from "../../media/upload-flow";
import { ItemPhotoManagerView, draftPhotos, type ItemFeedback } from "./ItemPhotoGallery";
import { describePhotoError, describePhotoUploadError, moveDraftFileIds, promoteDraftFileId, removeDraftFileId } from "../photo-model";

/** 草稿照片的完整状态：用户照片 + 固定末位的商品图。 */
export interface DraftPhotoSelection {
  fileIds: string[];
  catalogPhotoFileId: string | null;
}

/** 草稿照片管理器：只维护文件 id 顺序，不触达服务端照片接口。 */
export function DraftPhotoManager({
  fileIds,
  catalogFileId = null,
  canWrite,
  online,
  showHeading = true,
  onChange,
  onFeedback,
}: {
  /** 用户照片（有序，第一张为主图）。 */
  fileIds: string[];
  /** 条码交接下载的商品图；固定最后一张，可为空。 */
  catalogFileId?: string | null;
  canWrite: boolean;
  online: boolean;
  /** 由表单分组标题承担标题时不渲染组件内标题行。 */
  showHeading?: boolean;
  onChange: (next: DraftPhotoSelection) => void;
  onFeedback?: (feedback: ItemFeedback) => void;
}) {
  const dataSource = useDataSource();
  const uploader = useMemo(
    () => createPhotoUploader(dataSource.media, dataSource.media.devContentWriter),
    [dataSource],
  );
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const photos = useMemo(() => {
    const combined = [...fileIds];
    if (catalogFileId && !combined.includes(catalogFileId)) combined.push(catalogFileId);
    return draftPhotos(combined).map((photo) =>
      photo.fileId === catalogFileId ? { ...photo, label: "商品图", locked: true } : photo,
    );
  }, [catalogFileId, fileIds]);
  const busy = progress !== null;

  const emit = (nextFileIds: string[], nextCatalogFileId: string | null) => {
    onChange({ fileIds: nextFileIds, catalogPhotoFileId: nextCatalogFileId });
  };

  const addFiles = async (files: File[]) => {
    setError(null);
    // 本地累加：一次选择多张时不能每次都基于渲染时的旧 fileIds 覆盖前一张。
    let next = [...fileIds];
    for (const file of files) {
      if (next.length + (catalogFileId ? 1 : 0) >= ITEM_PHOTO_LIMIT) {
        setError(`每个物品最多 ${ITEM_PHOTO_LIMIT} 张照片，删除后再添加`);
        break;
      }
      try {
        setProgress(0);
        const result = await uploader.upload(file, {
          onTaskChange: (task) => setProgress(Math.round(task.progress * 100)),
        });
        if (!result.ok) {
          if (!result.canceled) setError(describePhotoUploadError(result.error.message));
          continue;
        }
        next = [...next, result.fileId];
        emit(next, catalogFileId);
        onFeedback?.({ tone: "notice", text: "照片已添加" });
      } catch (uploadError) {
        setError(describePhotoError(uploadError));
      } finally {
        setProgress(null);
      }
    }
  };

  return (
    <ItemPhotoManagerView
      photos={photos}
      mode="draft"
      busy={busy}
      uploading={progress}
      error={error}
      canWrite={canWrite}
      online={online}
      showHeading={showHeading}
      onAddFiles={(files) => void addFiles(files)}
      onSetPrimary={(photo) => {
        if (photo.fileId === catalogFileId) return;
        emit(promoteDraftFileId(fileIds, photo.fileId), catalogFileId);
      }}
      onRemove={(photo) => {
        if (photo.fileId === catalogFileId) {
          emit(fileIds, null);
          return;
        }
        emit(removeDraftFileId(fileIds, photo.fileId), catalogFileId);
      }}
      onMove={(photo, direction) => {
        if (photo.fileId === catalogFileId) return;
        // 商品图固定末位：最后一张用户照片不能再后移越过它。
        if (catalogFileId && direction === "down" && fileIds.at(-1) === photo.fileId) return;
        emit(moveDraftFileIds(fileIds, photo.fileId, direction), catalogFileId);
      }}
    />
  );
}
