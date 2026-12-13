/**
 * 房间新建/编辑面板（Sheet）。
 *
 * 职责：编排房间草稿、封面上传（复用 data 层上传状态机）与保存/删除命令；
 * 校验规则来自 `features/rooms/model.ts`，权限由调用方传入（写控件禁用 + 原因）。
 *
 * 反馈边界：保存/上传/删除失败与离线原因**留在 Sheet 内**（操作条上方），不再写到
 * Sheet 背后的页面顶部——用户看不到背后页面，会误以为按钮无效。页面级反馈只保留
 * 关闭 Sheet 之后的成功结果。
 *
 * 确认边界：删除是不可逆动作，走共享 `ConfirmDialog`（对象+后果+默认焦点在取消）；
 * 关闭有草稿的 Sheet 前确认一次，避免遮罩误触丢内容。
 */
import { useEffect, useMemo, useState } from "react";
import type { Room } from "@guiwei/shared";

import { Icon } from "../../../lib/icons";
import { Sheet } from "../../../components/layout/Sheet";
import { ChipsScroller, FormField } from "../../../components/layout";
import { ConfirmDialog } from "../../../components/layout/ConfirmDialog";
import { LinkButton } from "../../../components/ui/LinkButton";
import { Button } from "../../../components/ui";
import { useDataSource } from "../../../data/datasource/context";
import { createXhrContentWriter, precheckUploadFile, UploadClient } from "../../../data/index";
import {
  createRoomDraft,
  describeRoomWriteError,
  draftToCreateRequest,
  draftToPatch,
  hasDuplicateRoomName,
  ROOM_COLORS,
  ROOM_ICONS,
  roomDeleteConfirmText,
  roomToDraft,
  validateRoomDraft,
  type RoomDraft,
} from "../model";
import {
  useCreateRoomMutation,
  useDeleteRoomMutation,
  usePatchRoomMutation,
} from "../mutations";
import { isAppError } from "../../../data/http/app-error";
import styles from "../../../components/screens/RoomEditorSheet.module.css";

export type RoomSheetFeedback = (feedback: { tone: "error" | "notice"; text: string }) => void;

/** 编辑器初始态：新建用默认草稿；编辑态从目标房间回填名称/色调/备注/封面。 */
export function roomEditorInitialState(room: Room | null): {
  draft: RoomDraft;
  coverFileId: string | null;
} {
  return {
    draft: room ? roomToDraft(room) : createRoomDraft(),
    coverFileId: room?.coverFileId ?? null,
  };
}

/** 判断草稿是否相对初始态有修改（关闭前确认用）。 */
function isRoomDraftDirty(
  draft: RoomDraft,
  coverFileId: string | null,
  initial: { draft: RoomDraft; coverFileId: string | null },
): boolean {
  return (
    draft.name !== initial.draft.name ||
    draft.icon !== initial.draft.icon ||
    draft.color !== initial.draft.color ||
    draft.note !== initial.draft.note ||
    coverFileId !== initial.coverFileId
  );
}

export function RoomEditorSheet({
  open,
  room,
  existingRooms = [],
  nextSortOrder,
  cabinetCount,
  canManage,
  online = true,
  onClose,
  onFeedback,
}: {
  open: boolean;
  /** 空表示新建。 */
  room: Room | null;
  /** 当前家庭房间（重名提示用；提示不阻止创建）。 */
  existingRooms?: readonly Pick<Room, "id" | "name">[];
  nextSortOrder: number;
  cabinetCount: number;
  canManage: boolean;
  /** 浏览器在线状态；离线时保存/删除禁用并说明。 */
  online?: boolean;
  onClose: () => void;
  onFeedback: RoomSheetFeedback;
}) {
  const dataSource = useDataSource();
  const createRoom = useCreateRoomMutation();
  const patchRoom = usePatchRoomMutation();
  const deleteRoom = useDeleteRoomMutation();
  const uploadClient = useMemo(
    () => new UploadClient(dataSource.media, createXhrContentWriter()),
    [dataSource],
  );
  const [initial] = useState(() => roomEditorInitialState(room));
  const [draft, setDraft] = useState<RoomDraft>(initial.draft);
  const [coverFileId, setCoverFileId] = useState<string | null>(initial.coverFileId);
  const [coverState, setCoverState] = useState<"idle" | "uploading">("idle");
  const [errors, setErrors] = useState<Record<string, string>>({});
  /** Sheet 内联错误：保存/上传/删除失败与离线原因都显示在操作条上方。 */
  const [sheetError, setSheetError] = useState<string | null>(null);
  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false);
  const [leaveConfirmOpen, setLeaveConfirmOpen] = useState(false);
  const busy = createRoom.isPending || patchRoom.isPending || deleteRoom.isPending;
  const duplicateName = hasDuplicateRoomName(existingRooms, draft.name, room?.id);
  const dirty = isRoomDraftDirty(draft, coverFileId, initial);
  const saveDisabled = !canManage || busy || !online;
  const deleteBlocked = cabinetCount > 0;

  const reset = () => {
    const next = roomEditorInitialState(room);
    setDraft(next.draft);
    setCoverFileId(next.coverFileId);
    setErrors({});
    setSheetError(null);
    setDeleteConfirmOpen(false);
    setLeaveConfirmOpen(false);
  };

  // 编辑目标变化（切换房间/从新建切编辑）时必须重新回填：draft 只在首次挂载初始化
  // 会导致名称/色调/备注/封面全部沿用上一个目标（UI-0396~0402）。
  useEffect(() => {
    const next = roomEditorInitialState(room);
    setDraft(next.draft);
    setCoverFileId(next.coverFileId);
    setErrors({});
    setSheetError(null);
    setDeleteConfirmOpen(false);
    setLeaveConfirmOpen(false);
  }, [room]);

  /** 关闭：有草稿先确认，确认后丢弃并真正关闭。 */
  const requestClose = () => {
    if (busy) return;
    if (dirty) {
      setLeaveConfirmOpen(true);
      return;
    }
    reset();
    onClose();
  };

  const discardAndClose = () => {
    setLeaveConfirmOpen(false);
    reset();
    onClose();
  };

  const uploadCover = async (file: File) => {
    const precheck = precheckUploadFile({
      fileName: file.name,
      mime: file.type,
      sizeBytes: file.size,
      kind: "room_cover",
    });
    if (!precheck.ok) {
      setSheetError(precheck.message);
      return;
    }
    if (!online) {
      setSheetError("当前离线，上传封面需要联网；恢复网络后再试。");
      return;
    }
    setSheetError(null);
    setCoverState("uploading");
    const task = await uploadClient.upload(
      { fileName: file.name, mime: precheck.mime, sizeBytes: file.size, data: file },
      { kind: "room_cover", localId: `room-cover-${room?.id ?? "new"}` },
    );
    setCoverState("idle");
    if (task.status === "done" && task.fileId) {
      setCoverFileId(task.fileId);
      return;
    }
    setSheetError(task.error?.message ?? "封面上传失败，请重试。");
  };

  const save = () => {
    setSheetError(null);
    if (!online) {
      setSheetError("当前离线，保存需要联网；恢复网络后再试。");
      return;
    }
    if (!canManage) {
      setSheetError("只有家庭管理员或编辑成员可以修改房间。");
      return;
    }
    const validation = validateRoomDraft(draft);
    setErrors(validation);
    if (Object.keys(validation).length > 0) return;
    if (room) {
      const patch = { ...draftToPatch(draft, room), coverFileId };
      if (Object.keys(patch).length === 0) {
        reset();
        onClose();
        return;
      }
      patchRoom.mutate(
        { roomId: room.id, patch, version: room.version },
        {
          onSuccess: () => {
            onFeedback({ tone: "notice", text: "房间已保存" });
            reset();
            onClose();
          },
          onError: (error) => {
            setSheetError(describeRoomWriteError(error));
            if (isAppError(error) && error.status === 409) {
              // 冲突：保留草稿并让列表重取最新版本，用户可再次保存。
              void dataSource.rooms.list();
            }
          },
        },
      );
      return;
    }
    createRoom.mutate(
      { ...draftToCreateRequest(draft, nextSortOrder), coverFileId },
      {
        onSuccess: () => {
          onFeedback({ tone: "notice", text: "房间已创建" });
          reset();
          onClose();
        },
        onError: (error) => setSheetError(describeRoomWriteError(error)),
      },
    );
  };

  const remove = () => {
    if (!room) return;
    setSheetError(null);
    if (!online) {
      setSheetError("当前离线，删除需要联网；恢复网络后再试。");
      return;
    }
    deleteRoom.mutate(
      { roomId: room.id },
      {
        onSuccess: () => {
          setDeleteConfirmOpen(false);
          onFeedback({ tone: "notice", text: "房间已删除" });
          reset();
          onClose();
        },
        onError: (error) => {
          setDeleteConfirmOpen(false);
          setSheetError(describeRoomWriteError(error));
        },
      },
    );
  };

  return (
    <>
      <Sheet
        open={open}
        onClose={requestClose}
        title={room ? "编辑房间" : "新建房间"}
        subtitle={room ? room.name : undefined}
        detent="large"
        footer={
          <div className={styles.editorFooter}>
            {room && canManage && (
              <LinkButton
                tone="danger"
                testId="room-editor-delete"
                disabled={busy || deleteBlocked || !online}
                onClick={() => setDeleteConfirmOpen(true)}
              >
                删除房间
              </LinkButton>
            )}
            <Button
              variant="primary"
              block
              testId="room-editor-save"
              disabled={saveDisabled}
              loading={busy}
              loadingLabel="保存中…"
              onClick={save}
            >
              保存
            </Button>
          </div>
        }
      >
        <div className={styles.editor}>
          {!canManage && (
            <p className="permission-notice">
              <Icon name="lock" size={13} strokeWidth={2} />
              你是只读成员，不能修改房间。可以让家庭管理员在「家庭 → 成员」里调整权限。
            </p>
          )}
          {!online && (
            <p className="inline-feedback inline-feedback--notice" role="status" data-testid="room-editor-offline">
              <Icon name="globe" size={14} strokeWidth={2} />
              当前离线：可以查看房间信息，保存与上传需要联网。
            </p>
          )}
          <FormField label="房间名" htmlFor="room-editor-name" error={errors.name}>
            <input
              id="room-editor-name"
              className="form-input"
              data-testid="room-editor-name"
              value={draft.name}
              maxLength={24}
              disabled={!canManage || busy}
              aria-invalid={Boolean(errors.name)}
              onChange={(event) => {
                setDraft({ ...draft, name: event.target.value });
                setSheetError(null);
              }}
            />
          </FormField>
          {!errors.name && duplicateName && (
            <p className="form-field__hint" data-testid="room-editor-duplicate">
              已有同名房间；保存后可能出现两个同名房间。
            </p>
          )}

          <FormField label="图形">
            <ChipsScroller label="图形" testId="room-editor-icons">
              {ROOM_ICONS.map((entry) => (
                <button
                  key={entry.value}
                  type="button"
                  className="chip chip--plain"
                  data-testid={`room-editor-icon-${entry.value}`}
                  aria-label={entry.label}
                  aria-pressed={draft.icon === entry.value}
                  disabled={!canManage || busy}
                  onClick={() => setDraft({ ...draft, icon: entry.value })}
                >
                  <Icon name={entry.icon} size={14} strokeWidth={2} />
                  {entry.label}
                </button>
              ))}
            </ChipsScroller>
          </FormField>

          <FormField label="色调">
            <ChipsScroller label="色调">
              {ROOM_COLORS.map((color) => (
                <button
                  key={color.value}
                  type="button"
                  className={`${styles.color} tap-target`}
                  data-testid={`room-editor-color-${color.value.replace("#", "")}`}
                  style={{ background: color.value }}
                  aria-label={color.label}
                  aria-pressed={draft.color === color.value}
                  disabled={!canManage || busy}
                  onClick={() => setDraft({ ...draft, color: color.value })}
                />
              ))}
            </ChipsScroller>
          </FormField>

          <FormField label="备注" htmlFor="room-editor-note" error={errors.note}>
            <textarea
              id="room-editor-note"
              className="form-textarea"
              rows={3}
              data-testid="room-editor-note"
              value={draft.note}
              disabled={!canManage || busy}
              placeholder="例如：换季收纳、需要防潮"
              onChange={(event) => setDraft({ ...draft, note: event.target.value })}
            />
          </FormField>

          <FormField label="封面（可选）" hint="JPEG / PNG / WebP / AVIF，≤100MB">
            <div className={styles.coverRow}>
              <span className={styles.coverPreview}>
                {coverFileId ? (
                  <Icon name="check" size={16} strokeWidth={2.2} />
                ) : (
                  <Icon name="image" size={16} strokeWidth={1.9} />
                )}
              </span>
              <span className={styles.coverCaption} data-testid="room-editor-cover-state">
                {coverState === "uploading"
                  ? "正在上传…"
                  : coverFileId
                    ? "已上传封面，保存后生效"
                    : "尚未上传封面"}
              </span>
              <label className={styles.coverAction}>
                {coverFileId ? "更换" : "上传"}
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp,image/avif"
                  hidden
                  disabled={!canManage || busy || coverState === "uploading"}
                  onChange={(event) => {
                    const file = event.target.files?.[0];
                    event.target.value = "";
                    if (file) void uploadCover(file);
                  }}
                />
              </label>
              {coverFileId && (
                <button
                  type="button"
                  className={styles.coverAction}
                  onClick={() => setCoverFileId(null)}
                >
                  移除
                </button>
              )}
            </div>
          </FormField>

          {deleteBlocked && room && (
            <p className="form-field__error" data-testid="room-editor-delete-blocked">
              房间内还有 {cabinetCount} 个柜子，先移动或删除柜子。
            </p>
          )}
          {sheetError !== null && (
            <p className="inline-feedback inline-feedback--error" role="alert" data-testid="room-editor-error">
              <Icon name="shield" size={14} strokeWidth={2} />
              <span>{sheetError}</span>
            </p>
          )}
        </div>
      </Sheet>

      <ConfirmDialog
        open={deleteConfirmOpen}
        title={`删除房间「${room?.name ?? ""}」？`}
        confirmLabel="删除房间"
        cancelLabel="保留房间"
        tone="danger"
        portalTarget=".app"
        testId="room-delete-confirm"
        description={
          room ? <p className="inline-hint">{roomDeleteConfirmText(room, cabinetCount)}</p> : null
        }
        onConfirm={remove}
        onCancel={() => setDeleteConfirmOpen(false)}
      />

      <ConfirmDialog
        open={leaveConfirmOpen}
        title="放弃未保存的房间修改？"
        confirmLabel="放弃并关闭"
        cancelLabel="继续编辑"
        tone="danger"
        portalTarget=".app"
        testId="room-editor-leave-confirm"
        description={<p className="inline-hint">关闭后这次修改不会保存。</p>}
        onConfirm={discardAndClose}
        onCancel={() => setLeaveConfirmOpen(false)}
      />
    </>
  );
}
