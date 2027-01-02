/**
 * 物品照片图集与照片管理。
 *
 * 两种呈现共用同一套上传/写命令：
 * - `ItemPhotoGallery`（详情页）：默认只展示主图（缩略条叠在主图底部）与右上角半透明
 *   「管理照片」小按钮；主图长按 500ms 也打开同一个照片管理 Sheet。设为主图 / 重拍 /
 *   删除 / 添加全部收进 Sheet，默认界面不摆出编辑动作；点击主图只放大查看，放大层不再
 *   出现编辑动作。只有无照片空态保留「添加照片」主按钮。
 * - `ItemPhotoManager`（添加/编辑表单）：照片网格，操作「新增 / 删除 / 排序 / 设主图」。
 *
 * 数据：上传走 `features/media/upload-flow`（kind=item_photo），挂接/排序/删除走
 * `PATCH|POST|DELETE /items/:id/photos`；服务端没有批量重排端点，排序在 `photo-model` 里
 * 翻译成逐行 `sortOrder` 写回。只读成员与离线时入口可见但禁用并给原因（不隐藏能力）。
 */
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";
import type { ItemDTO, ItemPhoto } from "@guiwei/shared";

import { Sheet } from "../../../components/layout/Sheet";
import { useDataSource } from "../../../data/datasource/context";
import { useItemPhotoMutations } from "../mutations";
import { createPhotoUploader } from "../../media/upload-flow";
import { centerCropSquarePhoto } from "../../media/live-camera";
import { Icon } from "../../../lib/icons";
import {
  canAddPhoto,
  photoCountLabel,
  sortedPhotos,
} from "../detail-model";
import {
  describePhotoError,
  describePhotoUploadError,
  movePhotoPlan,
  photoActionBlockedReason,
} from "../photo-model";
import styles from "../../../components/screens/ItemGallery.module.css";
import "../photo-gallery.css";

/** 长按打开照片管理的判定时长（毫秒）。 */
const PHOTO_LONG_PRESS_MS = 500;
/** 手指/指针移动超过该距离视为滚动或拖拽，取消长按。 */
const PHOTO_PRESS_MOVE_TOLERANCE_PX = 10;

/** 页面级反馈（与物品详情共用同一条反馈通道）。 */
export interface ItemFeedback {
  tone: "error" | "notice";
  text: string;
}

/** 表单照片项：服务端照片与本地草稿照片共用同一形状。 */
export interface ManagedPhoto {
  id: string;
  fileId: string;
  url: string | null;
  isPrimary: boolean;
  sortOrder: number;
  /** 角标文案（如「商品图」）；缺省只显示主图角标。 */
  label?: string;
  /**
   * 锁定排序与设主图（商品图固定末位）。
   *
   * 只影响排序/主图动作，删除仍然可用；计数与新增上限仍按全部照片计算。
   */
  locked?: boolean;
}

/** 把服务端照片转成管理网格项。 */
export function managedPhotos(photos: readonly ItemPhoto[]): ManagedPhoto[] {
  return sortedPhotos(photos).map((photo) => ({
    id: photo.id,
    fileId: photo.fileId,
    url: photo.thumbUrl || photo.url,
    isPrimary: photo.isPrimary,
    sortOrder: photo.sortOrder,
  }));
}

/** 把本地草稿文件 id 转成管理网格项（第一张为主图）。 */
export function draftPhotos(fileIds: readonly string[]): ManagedPhoto[] {
  return fileIds.map((fileId, index) => ({
    id: fileId,
    fileId,
    url: null,
    isPrimary: index === 0,
    sortOrder: index,
  }));
}

/** 详情图集视图（纯展示，便于组件测试）。 */
export function ItemPhotoGalleryView({
  photos,
  name,
  canWrite,
  online,
  busy,
  error,
  addBlockedReason,
  onAddFile,
  onSetPrimary,
  onRemove,
}: {
  photos: ManagedPhoto[];
  name: string;
  canWrite: boolean;
  online: boolean;
  busy: boolean;
  error: string | null;
  addBlockedReason: string | null;
  onAddFile: (file: File) => void;
  onSetPrimary: (photo: ManagedPhoto) => void;
  onRemove: (photo: ManagedPhoto) => void;
}) {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [zoomOpen, setZoomOpen] = useState(false);
  const [manageOpen, setManageOpen] = useState(false);
  const [confirmRemoveId, setConfirmRemoveId] = useState<string | null>(null);
  const albumRef = useRef<HTMLInputElement>(null);
  const cameraRef = useRef<HTMLInputElement>(null);
  const pressTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pressOrigin = useRef<{ x: number; y: number } | null>(null);
  /** 长按已打开管理 Sheet 后，随后的 click 不能再触发放大。 */
  const suppressClick = useRef(false);
  const active = photos.find((photo) => photo.id === selectedId) ?? photos[0] ?? null;
  const actionReason = !online
    ? "当前离线，照片修改需要联网"
    : !canWrite
      ? "你是只读成员，不能修改照片"
      : null;
  const canAdd = canAddPhoto(photos);

  const cancelPress = useCallback(() => {
    if (pressTimer.current !== null) {
      clearTimeout(pressTimer.current);
      pressTimer.current = null;
    }
    pressOrigin.current = null;
  }, []);

  useEffect(() => cancelPress, [cancelPress]);

  const pick = (event: ChangeEvent<HTMLInputElement>) => {
    const files = [...(event.target.files ?? [])];
    event.target.value = "";
    files.forEach((file) => onAddFile(file));
  };

  /** 系统相机文件：先中心裁切为 1:1，再交给与相册相同的上传路径；相册选择不经过这里。 */
  const pickCamera = async (event: ChangeEvent<HTMLInputElement>) => {
    const files = [...(event.target.files ?? [])];
    event.target.value = "";
    for (const file of files) {
      try {
        onAddFile(await centerCropSquarePhoto(file));
      } catch {
        onAddFile(file);
      }
    }
  };

  const openManage = () => {
    cancelPress();
    setConfirmRemoveId(null);
    setManageOpen(true);
  };

  /**
   * 主图长按 = 打开照片管理。
   *
   * - 阻止冒泡：页面级「长按/右键 = 物品上下文菜单」也绑在物品主视觉上，两者不能同时开；
   * - 鼠标只响应左键：右键/双击不能误触照片管理（右键菜单由主图自身吞掉）；
   * - 移动超过容差即取消：滚动图集/页面时不误开 Sheet。
   */
  const onHeroPointerDown = (event: ReactPointerEvent<HTMLButtonElement>) => {
    if (event.pointerType === "mouse" && event.button !== 0) return;
    event.stopPropagation();
    cancelPress();
    suppressClick.current = false;
    pressOrigin.current = { x: event.clientX, y: event.clientY };
    pressTimer.current = setTimeout(() => {
      pressTimer.current = null;
      suppressClick.current = true;
      setZoomOpen(false);
      openManage();
    }, PHOTO_LONG_PRESS_MS);
  };

  const onHeroPointerMove = (event: ReactPointerEvent<HTMLButtonElement>) => {
    const origin = pressOrigin.current;
    if (!origin) return;
    const moved =
      Math.abs(event.clientX - origin.x) > PHOTO_PRESS_MOVE_TOLERANCE_PX ||
      Math.abs(event.clientY - origin.y) > PHOTO_PRESS_MOVE_TOLERANCE_PX;
    if (moved) cancelPress();
  };

  const onHeroClick = () => {
    if (suppressClick.current) {
      suppressClick.current = false;
      return;
    }
    if (active?.url) setZoomOpen(true);
  };

  return (
    <section className="item-gallery" data-testid="item-photo-gallery" data-count={photos.length}>
      {photos.length === 0 ? (
        <div className={`${styles.galleryEmpty} item-gallery__empty`} data-testid="item-photo-empty">
          <span className={`${styles.galleryEmptyIcon} item-gallery__empty-icon`} aria-hidden="true">
            <Icon name="image" size={30} strokeWidth={1.5} />
          </span>
          <span className={styles.galleryEmptyTitle}>还没有照片</span>
          <span className={`${styles.galleryEmptyCaption} item-gallery__empty-caption`}>拍一张或从相册选，主图会显示在列表与找物结果里。</span>
          <button
            type="button"
            className="btn btn--primary btn--sm"
            data-testid="item-photo-add"
            disabled={busy || addBlockedReason !== null}
            onClick={() => albumRef.current?.click()}
          >
            <Icon name="plus" size={14} strokeWidth={2.4} />
            添加照片
          </button>
          {addBlockedReason && (
            <p className={styles.galleryReason} data-testid="item-photo-add-reason">
              {addBlockedReason}
            </p>
          )}
        </div>
      ) : (
        <div className={`${styles.galleryStage} item-gallery__stage`}>
          <button
            type="button"
            className="item-gallery__hero"
            data-testid="item-photo-hero"
            aria-label={`${name} 主图，点击放大；长按管理照片`}
            onPointerDown={onHeroPointerDown}
            onPointerMove={onHeroPointerMove}
            onPointerUp={cancelPress}
            onPointerLeave={cancelPress}
            onPointerCancel={cancelPress}
            onClick={onHeroClick}
            onContextMenu={(event) => {
              // 主图长按已经承担「管理照片」；若右键再打开页面级物品菜单，两个浮层会抢层。
              // 主图吞掉右键菜单，物品菜单仍可由顶栏「更多」或页面其它区域打开。
              event.preventDefault();
              event.stopPropagation();
            }}
          >
            {active?.url ? (
              <img className="item-gallery__hero-img" src={active.url} alt={name} />
            ) : (
              <span className={`${styles.galleryHeroFallback} item-gallery__hero-fallback`}>
                <Icon name="image" size={26} strokeWidth={1.5} />
                照片处理中
              </span>
            )}
          </button>

          <span className={`${styles.galleryCount} item-gallery__count`} data-testid="item-photo-count">
            {photoCountLabel(photos.length)}
          </span>

          <div className="item-gallery__manage">
            <button
              type="button"
              className="item-gallery__manage-btn tap-target"
              data-testid="item-photo-manage"
              aria-label="管理照片"
              onClick={openManage}
            >
              <Icon name="sliders" size={15} strokeWidth={2} />
            </button>
          </div>

          {photos.length > 1 && (
            <div className="item-gallery__strip" data-testid="item-photo-strip" role="list">
              {photos.map((photo) => (
                <button
                  key={photo.id}
                  type="button"
                  role="listitem"
                  className={`${styles.galleryThumb} item-gallery__thumb`}
                  data-testid={`item-photo-thumb-${photo.id}`}
                  aria-pressed={photo.id === active?.id}
                  aria-label={photo.isPrimary ? "主图" : "查看这张照片"}
                  onClick={() => setSelectedId(photo.id)}
                >
                  {photo.url ? <img src={photo.url} alt="" /> : <Icon name="image" size={16} strokeWidth={1.6} />}
                  {photo.isPrimary && <span className={`${styles.galleryPrimaryBadge} item-gallery__primary-badge`}>主图</span>}
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {!manageOpen && busy && (
        <p className={`${styles.galleryNotice} ${styles.galleryBusy}`} data-testid="item-photo-busy" role="status">
          正在保存照片…
        </p>
      )}
      {!manageOpen && error && (
        <p className={`${styles.galleryNotice} ${styles.galleryError}`} data-testid="item-photo-error" role="alert">
          {error}
        </p>
      )}

      <input ref={albumRef} type="file" accept="image/*" multiple hidden onChange={pick} data-testid="item-photo-input" />
      <input
        ref={cameraRef}
        type="file"
        accept="image/*"
        capture="environment"
        hidden
        onChange={(event) => void pickCamera(event)}
        data-testid="item-photo-camera-input"
      />

      <Sheet
        open={manageOpen}
        onClose={() => {
          setManageOpen(false);
          setConfirmRemoveId(null);
        }}
        title="照片"
        subtitle={photoCountLabel(photos.length)}
      >
        <div className="photo-sheet" data-testid="item-photo-manage-sheet" data-count={photos.length}>
          {photos.length === 0 && (
            <p className="photo-sheet__empty" data-testid="item-photo-sheet-empty">
              还没有照片，先添加一张。
            </p>
          )}
          <div className="photo-sheet__grid" role="list">
            {photos.map((photo) => (
              <button
                key={photo.id}
                type="button"
                role="listitem"
                className="photo-sheet__tile"
                data-testid={`item-photo-sheet-thumb-${photo.id}`}
                aria-pressed={photo.id === active?.id}
                aria-label={photo.isPrimary ? "主图" : "查看这张照片"}
                onClick={() => {
                  setSelectedId(photo.id);
                  setConfirmRemoveId(null);
                }}
              >
                {photo.url ? <img src={photo.url} alt="" /> : <Icon name="image" size={20} strokeWidth={1.6} />}
                {photo.isPrimary && <span className="photo-sheet__badge">主图</span>}
              </button>
            ))}
            {canAdd && (
              <button
                type="button"
                className="photo-sheet__tile photo-sheet__tile--add"
                data-testid="item-photo-add-thumb"
                aria-label="添加照片"
                disabled={busy || addBlockedReason !== null}
                onClick={() => albumRef.current?.click()}
              >
                <Icon name="plus" size={20} strokeWidth={2.2} />
                <span>添加</span>
              </button>
            )}
          </div>

          {active && (
            <div className="photo-sheet__actions">
              <button
                type="button"
                className="btn btn--ghost btn--sm"
                data-testid="item-photo-set-primary"
                disabled={busy || active.isPrimary || actionReason !== null}
                onClick={() => onSetPrimary(active)}
              >
                <Icon name="star" size={14} strokeWidth={2} />
                设为主图
              </button>
              <button
                type="button"
                className="btn btn--ghost btn--sm"
                data-testid="item-photo-retake"
                disabled={busy || actionReason !== null || !canAdd}
                onClick={() => cameraRef.current?.click()}
              >
                <Icon name="camera" size={14} strokeWidth={2} />
                重拍
              </button>
              <button
                type="button"
                className="btn btn--ghost btn--sm photo-sheet__danger"
                data-testid="item-photo-remove"
                disabled={busy || actionReason !== null}
                onClick={() => setConfirmRemoveId(active.id)}
              >
                <Icon name="trash" size={14} strokeWidth={2} />
                删除
              </button>
            </div>
          )}

          {active && confirmRemoveId === active.id && (
            <div className="photo-sheet__confirm" data-testid="item-photo-remove-confirm" role="alert">
              <p className="photo-sheet__confirm-text">删除这张照片？</p>
              <div className="photo-sheet__confirm-actions">
                <button
                  type="button"
                  className="btn btn--ghost btn--sm"
                  data-testid="item-photo-remove-cancel"
                  onClick={() => setConfirmRemoveId(null)}
                >
                  取消
                </button>
                <button
                  type="button"
                  className="btn btn--primary btn--sm photo-sheet__danger-solid"
                  data-testid="item-photo-remove-confirm-button"
                  onClick={() => {
                    setConfirmRemoveId(null);
                    onRemove(active);
                  }}
                >
                  删除
                </button>
              </div>
            </div>
          )}

          {actionReason && (
            <p className="photo-sheet__reason" data-testid="item-photo-reason">
              {actionReason}
            </p>
          )}
          {!actionReason && addBlockedReason && (
            <p className="photo-sheet__reason" data-testid="item-photo-limit">
              {addBlockedReason}
            </p>
          )}
          {busy && (
            <p className="photo-sheet__reason" data-testid="item-photo-busy" role="status">
              正在保存照片…
            </p>
          )}
          {error && (
            <p className="photo-sheet__error" data-testid="item-photo-error" role="alert">
              {error}
            </p>
          )}
        </div>
      </Sheet>

      {zoomOpen && active?.url && (
        <div
          className={`${styles.galleryZoom} item-gallery__zoom`}
          role="dialog"
          aria-modal="true"
          aria-label="放大查看照片"
          data-testid="item-photo-zoom"
          onClick={() => setZoomOpen(false)}
        >
          <img src={active.url} alt={name} />
          <button
            type="button"
            className={`${styles.galleryZoomClose} item-gallery__zoom-close`}
            aria-label="关闭放大"
            data-testid="item-photo-zoom-close"
            onClick={() => setZoomOpen(false)}
          >
            <Icon name="close" size={18} strokeWidth={2.2} />
          </button>
        </div>
      )}
    </section>
  );
}

/** 表单照片网格（新增 / 删除 / 排序 / 设主图）。 */
export function ItemPhotoManagerView({
  photos,
  mode = "server",
  busy,
  uploading,
  error,
  canWrite,
  online,
  showHeading = true,
  onAddFiles,
  onSetPrimary,
  onRemove,
  onMove,
}: {
  photos: ManagedPhoto[];
  /** `draft` = 新建流程的本地文件 id；`server` = 编辑流程直接写服务端照片。 */
  mode?: "draft" | "server";
  /**
   * 是否渲染组件内标题行（「照片」+ 计数）。
   * 表单把照片放进带分组标题的 FieldGroup 时传 false，避免出现两个同级标题。
   */
  showHeading?: boolean;
  busy: boolean;
  uploading: number | null;
  error: string | null;
  canWrite: boolean;
  online: boolean;
  onAddFiles: (files: File[]) => void;
  onSetPrimary: (photo: ManagedPhoto) => void;
  onRemove: (photo: ManagedPhoto) => void;
  onMove: (photo: ManagedPhoto, direction: "up" | "down") => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const addReason = photoActionBlockedReason({ canWrite, online, count: photos.length, adding: true });
  const editReason = photoActionBlockedReason({ canWrite, online, count: photos.length, adding: false });

  return (
    <section className="photo-manager" data-testid="add-photo-manager" data-count={photos.length} data-mode={mode}>
      {showHeading && (
        <div className="photo-manager__head">
          <span className="form-label">照片</span>
          <span className={styles.managerCount} data-testid="add-photo-count">
            {photoCountLabel(photos.length)}
          </span>
        </div>
      )}
      <div className="photo-manager__grid">
        {photos.map((photo, index) => {
          const next = photos[index + 1];
          const badge = photo.isPrimary ? (photo.label ? `主图 · ${photo.label}` : "主图") : photo.label;
          return (
            <figure key={photo.id} className="photo-manager__tile" data-testid={`add-photo-tile-${photo.id}`} data-locked={photo.locked ? "1" : undefined}>
              <div className={`${styles.managerThumb} photo-manager__thumb`}>
                {photo.url ? <img src={photo.url} alt="" /> : <Icon name="image" size={20} strokeWidth={1.6} />}
                {badge && <span className={`${styles.managerBadge} photo-manager__badge`}>{badge}</span>}
              </div>
              <div className="photo-manager__tools">
                <button
                  type="button"
                  className={`${styles.managerTool} photo-manager__tool`}
                  title={photo.locked ? "商品图固定在最后一张" : "设为主图"}
                  aria-label={photo.locked ? "商品图固定在最后一张" : "设为主图"}
                  data-testid={`add-photo-primary-${photo.id}`}
                  disabled={busy || photo.isPrimary || photo.locked || editReason !== null}
                  onClick={() => onSetPrimary(photo)}
                >
                  <Icon name="star" size={13} strokeWidth={2} />
                </button>
                <button
                  type="button"
                  className={`${styles.managerTool} photo-manager__tool`}
                  title="前移"
                  aria-label="前移"
                  data-testid={`add-photo-up-${photo.id}`}
                  disabled={busy || index === 0 || photo.locked || editReason !== null}
                  onClick={() => onMove(photo, "up")}
                >
                  <Icon name="chevronLeft" size={13} strokeWidth={2.2} />
                </button>
                <button
                  type="button"
                  className={`${styles.managerTool} photo-manager__tool`}
                  title="后移"
                  aria-label="后移"
                  data-testid={`add-photo-down-${photo.id}`}
                  disabled={busy || index === photos.length - 1 || photo.locked || next?.locked === true || editReason !== null}
                  onClick={() => onMove(photo, "down")}
                >
                  <Icon name="chevronRight" size={13} strokeWidth={2.2} />
                </button>
                <button
                  type="button"
                  className={`${styles.managerTool} photo-manager__tool ${styles.managerToolDanger}`}
                  title="删除"
                  aria-label="删除照片"
                  data-testid={`add-photo-remove-${photo.id}`}
                  disabled={busy || editReason !== null}
                  onClick={() => onRemove(photo)}
                >
                  <Icon name="trash" size={13} strokeWidth={2} />
                </button>
              </div>
            </figure>
          );
        })}
        <button
          type="button"
          className={`${styles.managerAdd} photo-manager__add`}
          data-testid="add-photo-add"
          disabled={busy || addReason !== null}
          onClick={() => inputRef.current?.click()}
        >
          <Icon name="plus" size={20} strokeWidth={2.2} />
          <span>添加照片</span>
        </button>
      </div>
      {uploading !== null && (
        <div className={styles.managerProgress} data-testid="add-photo-uploading" data-progress={uploading} role="status">
          正在上传照片… {uploading}%
        </div>
      )}
      {addReason && (
        <p className={styles.managerReason} data-testid="add-photo-add-reason">
          {addReason}
        </p>
      )}
      {error && (
        <p className={styles.managerError} data-testid="add-photo-error" role="alert">
          {error}
        </p>
      )}
      <input
        ref={inputRef}
        type="file"
        accept="image/*"
        multiple
        hidden
        data-testid="add-photo-input"
        onChange={(event) => {
          const files = [...(event.target.files ?? [])];
          event.target.value = "";
          if (files.length > 0) onAddFiles(files);
        }}
      />
    </section>
  );
}

/**
 * 详情页照片图集（连接数据源）。
 *
 * `onFeedback` 与页面共用反馈条；失败原因按稳定状态码解释。
 */
export function ItemPhotoGallery({
  item,
  canWrite,
  online,
  onFeedback,
}: {
  item: ItemDTO;
  canWrite: boolean;
  online: boolean;
  onFeedback: (feedback: ItemFeedback) => void;
}) {
  const dataSource = useDataSource();
  const mutations = useItemPhotoMutations(item.id);
  const uploader = useMemo(
    () => createPhotoUploader(dataSource.media, dataSource.media.devContentWriter),
    [dataSource],
  );
  const [error, setError] = useState<string | null>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const photos = useMemo(() => managedPhotos(item.photos), [item.photos]);
  const busy = mutations.add.isPending || mutations.update.isPending || mutations.remove.isPending || progress !== null;
  const addBlockedReason = photoActionBlockedReason({
    canWrite,
    online,
    count: photos.length,
    adding: true,
  });

  const uploadAndAttach = async (files: File[]) => {
    setError(null);
    for (const file of files) {
      try {
        setProgress(0);
        const result = await uploader.upload(file, {
          onTaskChange: (task) => setProgress(Math.round(task.progress * 100)),
        });
        setProgress(null);
        if (!result.ok) {
          if (!result.canceled) setError(describePhotoUploadError(result.error.message));
          continue;
        }
        await mutations.add.mutateAsync({ fileIds: [result.fileId] });
        onFeedback({ tone: "notice", text: "照片已添加" });
      } catch (uploadError) {
        setError(describePhotoError(uploadError));
      } finally {
        setProgress(null);
      }
    }
  };

  const setPrimary = (photo: ManagedPhoto) => {
    setError(null);
    mutations.update.mutate(
      { photoId: photo.id, patch: { isPrimary: true } },
      {
        onSuccess: () => onFeedback({ tone: "notice", text: "已设为主图" }),
        onError: (failure) => setError(describePhotoError(failure)),
      },
    );
  };

  const remove = (photo: ManagedPhoto) => {
    setError(null);
    mutations.remove.mutate(
      { photoId: photo.id },
      {
        onSuccess: () => onFeedback({ tone: "notice", text: "照片已删除" }),
        onError: (failure) => setError(describePhotoError(failure)),
      },
    );
  };

  return (
    <ItemPhotoGalleryView
      photos={photos}
      name={item.name}
      canWrite={canWrite}
      online={online}
      busy={busy}
      error={error}
      addBlockedReason={addBlockedReason}
      onAddFile={(file) => void uploadAndAttach([file])}
      onSetPrimary={setPrimary}
      onRemove={remove}
    />
  );
}

/** 表单照片管理（连接数据源；编辑模式直接写服务端照片）。 */
export function ItemPhotoManager({
  item,
  canWrite,
  online,
  showHeading = true,
}: {
  item: ItemDTO;
  canWrite: boolean;
  online: boolean;
  /** 由表单分组标题承担标题时不渲染组件内标题行。 */
  showHeading?: boolean;
}) {
  const dataSource = useDataSource();
  const mutations = useItemPhotoMutations(item.id);
  const uploader = useMemo(
    () => createPhotoUploader(dataSource.media, dataSource.media.devContentWriter),
    [dataSource],
  );
  const [error, setError] = useState<string | null>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const photos = useMemo(() => managedPhotos(item.photos), [item.photos]);
  const busy = mutations.add.isPending || mutations.update.isPending || mutations.remove.isPending || progress !== null;

  const addFiles = async (files: File[]) => {
    setError(null);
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
        await mutations.add.mutateAsync({ fileIds: [result.fileId] });
      } catch (uploadError) {
        setError(describePhotoError(uploadError));
      } finally {
        setProgress(null);
      }
    }
  };

  const move = async (photo: ManagedPhoto, direction: "up" | "down") => {
    setError(null);
    const plan = movePhotoPlan(item.photos, photo.id, direction);
    if (plan.length === 0) return;
    try {
      for (const entry of plan) {
        await mutations.update.mutateAsync({ photoId: entry.photoId, patch: { sortOrder: entry.sortOrder } });
      }
    } catch (failure) {
      setError(describePhotoError(failure));
    }
  };

  return (
    <ItemPhotoManagerView
      photos={photos}
      busy={busy}
      uploading={progress}
      error={error}
      canWrite={canWrite}
      online={online}
      showHeading={showHeading}
      onAddFiles={(files) => void addFiles(files)}
      onSetPrimary={(photo) =>
        mutations.update.mutate(
          { photoId: photo.id, patch: { isPrimary: true } },
          { onError: (failure) => setError(describePhotoError(failure)) },
        )
      }
      onRemove={(photo) =>
        mutations.remove.mutate(
          { photoId: photo.id },
          { onError: (failure) => setError(describePhotoError(failure)) },
        )
      }
      onMove={(photo, direction) => void move(photo, direction)}
    />
  );
}
