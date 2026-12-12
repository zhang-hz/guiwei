/**
 * 添加物品（新建）阶段的照片管理。
 *
 * 新建流程还没有物品 id，照片以「已上传文件 id 列表」的形式保存在草稿里：
 * 第一张即主图，其余按顺序成为附图。上传仍走 `features/media/upload-flow`
 * （kind=item_photo），保存时整体作为 `CreateItemRequest.photoFileIds` 提交。
 *
 * 与编辑流程的差异：这里没有照片服务端 id，删除只是从草稿列表移除；
 * 编辑流程直接写服务端照片（见 `ItemPhotoGallery` 的 `ItemPhotoManager`）。
 */
import { useMemo, useState } from "react";

import { useDataSource } from "../../../data/datasource/context";
import { createPhotoUploader } from "../../media/upload-flow";
import { ItemPhotoManagerView, draftPhotos, type ItemFeedback } from "./ItemPhotoGallery";
import { describePhotoError, describePhotoUploadError, moveDraftFileIds, promoteDraftFileId, removeDraftFileId } from "../photo-model";

/** 草稿照片管理器：只维护文件 id 顺序，不触达服务端照片接口。 */
export function DraftPhotoManager({
  fileIds,
  canWrite,
  online,
  showHeading = true,
  onChange,
  onFeedback,
}: {
  fileIds: string[];
  canWrite: boolean;
  online: boolean;
  /** 由表单分组标题承担标题时不渲染组件内标题行。 */
  showHeading?: boolean;
  onChange: (next: string[]) => void;
  onFeedback?: (feedback: ItemFeedback) => void;
}) {
  const dataSource = useDataSource();
  const uploader = useMemo(
    () => createPhotoUploader(dataSource.media, dataSource.media.devContentWriter),
    [dataSource],
  );
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const photos = useMemo(() => draftPhotos(fileIds), [fileIds]);
  const busy = progress !== null;

  const addFiles = async (files: File[]) => {
    setError(null);
    // 本地累加：一次选择多张时不能每次都基于渲染时的旧 fileIds 覆盖前一张。
    let next = [...fileIds];
    for (const file of files) {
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
        onChange(next);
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
      onSetPrimary={(photo) => onChange(promoteDraftFileId(fileIds, photo.fileId))}
      onRemove={(photo) => onChange(removeDraftFileId(fileIds, photo.fileId))}
      onMove={(photo, direction) => onChange(moveDraftFileIds(fileIds, photo.fileId, direction))}
    />
  );
}
