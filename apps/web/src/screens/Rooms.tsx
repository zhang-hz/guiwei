/**
 * 房间管理 `/rooms`（推入页）：列表、新建/编辑、排序与删除。
 *
 * 数据流：`GET /rooms` + `GET /cabinets`（仅用于空房间提示与删除前解释），
 * 写操作经 `features/rooms/mutations`：创建/修改（If-Match）/删除（非空 409 可读原因）/整组重排。
 * 权限：路由守卫已限定 editor+；页面内仍保留只读提示路径，避免角色在会话中途变化时出现半可用界面。
 *
 * 布局：根结构是 ScreenScaffold（pushed 变体）。导航行固定在安全区之下，滚动只发生在
 * `[data-scroll-root]`；页面不再直接渲染 NavBar，也不写导航/底部留白。
 */
import { useState } from "react";

import { usePlatformBack } from "../platform/usePlatformNavigate";
import { usePlatform } from "../platform/PlatformContext";
import { useSession } from "../app/providers/SessionProvider";
import { useOnlineStatus } from "../lib/use-online-status";
import { PageState } from "../app/states/PageState";
import { IconCircle } from "../components/Bits";
import { ListRow, ScreenScaffold } from "../components/layout";
import { Icon } from "../lib/icons";
import { can, sessionRole } from "../features/session/model";
import type { Room } from "@guiwei/shared";
import { useCabinetListQuery, useRoomsQuery } from "../features/rooms/queries";
import { useReorderRoomsMutation } from "../features/rooms/mutations";
import {
  describeRoomWriteError,
  isRoomListEmpty,
  moveRoomIds,
  reorderRoomIds,
  roomIconName,
} from "../features/rooms/model";
import { RoomEditorSheet } from "../features/rooms/components/RoomEditorSheet";
import { RoomRowActions, RoomRowLeading } from "../components/screens/RoomRowParts";
import { roomTint } from "../features/cabinets/model";
import "../features/rooms/rooms.css";

type Feedback = { tone: "error" | "notice"; text: string };

/** 房间列表页。 */
export function RoomsScreen() {
  const goBack = usePlatformBack("/spaces");
  const { isPhone } = usePlatform();
  const { session } = useSession();
  const online = useOnlineStatus();
  const role = sessionRole(session);
  const canWrite = can(session, "editor") && role !== null;
  const rooms = useRoomsQuery();
  const cabinets = useCabinetListQuery();
  const reorder = useReorderRoomsMutation();
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  /** undefined=关闭；null=新建；Room=编辑。 */
  const [sheet, setSheet] = useState<Room | null | undefined>(undefined);
  const [dragRoomId, setDragRoomId] = useState<string | null>(null);

  const cabinetCountByRoom = new Map<string, number>();
  for (const cabinet of cabinets.data?.items ?? []) {
    cabinetCountByRoom.set(cabinet.roomId, (cabinetCountByRoom.get(cabinet.roomId) ?? 0) + 1);
  }

  const submitOrder = (ids: string[] | null) => {
    if (!ids) return;
    if (!online) {
      setFeedback({ tone: "notice", text: "当前离线，排序需要联网；恢复网络后再试。" });
      return;
    }
    reorder.mutate(
      { ids },
      {
        onError: (error) => {
          setFeedback({ tone: "error", text: describeRoomWriteError(error) });
          if (error.status === 409) void rooms.refetch();
        },
      },
    );
  };

  const move = (room: Room, direction: "up" | "down") => {
    submitOrder(moveRoomIds(rooms.data?.items ?? [], room.id, direction));
  };

  const dropOn = (targetId: string) => {
    if (!dragRoomId || dragRoomId === targetId) {
      setDragRoomId(null);
      return;
    }
    submitOrder(reorderRoomIds(rooms.data?.items ?? [], dragRoomId, targetId));
    setDragRoomId(null);
  };

  const loading = rooms.isPending || cabinets.isPending;
  const failed = rooms.isError || cabinets.isError;

  return (
    <ScreenScaffold
      kind="pushed"
      measure="form"
      className="rooms-screen"
      testId="rooms-screen"
      title="房间管理"
      subtitle="拖动或上下移动，调整房间在空间页的顺序"
      onBack={goBack}
      navRight={
        <IconCircle
          icon="plus"
          label={canWrite ? "新建房间" : "你是只读成员，不能新建房间"}
          tone="glass"
          size={40}
          onClick={() => {
            if (!canWrite) {
              setFeedback({ tone: "notice", text: "你是只读成员，不能修改房间。" });
              return;
            }
            if (!online) {
              setFeedback({ tone: "notice", text: "当前离线，新建房间需要联网；恢复网络后再试。" });
              return;
            }
            setSheet(null);
          }}
        />
      }
    >
      {feedback && (
        <div
          className={`inline-feedback inline-feedback--${feedback.tone}`}
          data-testid="rooms-feedback"
          data-tone={feedback.tone}
          role={feedback.tone === "error" ? "alert" : "status"}
        >
          <Icon name={feedback.tone === "error" ? "shield" : "check"} size={14} strokeWidth={2} />
          <span>{feedback.text}</span>
        </div>
      )}

      {!online && (
        <div data-testid="rooms-offline">
          <PageState
            state="offline-readonly"
            title="离线 · 只读"
            description="显示的是上次同步的房间；新建、改名与排序需要联网。"
          />
        </div>
      )}

      {loading ? (
        <PageState state="loading" silent />
      ) : failed ? (
        <PageState
          state="error"
          error={rooms.error ?? cabinets.error}
          actionLabel="重试"
          onAction={() => {
            void rooms.refetch();
            void cabinets.refetch();
          }}
        />
      ) : isRoomListEmpty(rooms.data?.items) ? (
        <PageState
          state="empty"
          title="还没有房间"
          description="先建房间，再建柜子。"
          actionLabel={canWrite ? "新建房间" : "只读成员不能新建"}
          onAction={canWrite ? () => setSheet(null) : undefined}
        />
      ) : (
        <div className="rooms-list list-group" data-density="compact">
          {(rooms.data?.items ?? []).map((room, index) => {
            const cabinetCount = cabinetCountByRoom.get(room.id) ?? 0;
            const meta = `${cabinetCount} 个柜子${room.note ? ` · ${room.note}` : ""}`;
            return (
              <ListRow
                key={room.id}
                leading={<RoomRowLeading color={roomTint(room)} icon={roomIconName(room.icon)} />}
                title={room.name}
                caption={<span title={meta}>{meta}</span>}
                testId={`room-row-${room.id}`}
                data-dragging={dragRoomId === room.id ? "1" : undefined}
                draggable={canWrite && !isPhone && !reorder.isPending}
                onDragStart={(event) => {
                  if (!canWrite || isPhone) return;
                  setDragRoomId(room.id);
                  if (event.dataTransfer) event.dataTransfer.effectAllowed = "move";
                }}
                onDragOver={(event) => {
                  if (canWrite && !isPhone) event.preventDefault();
                }}
                onDrop={(event) => {
                  event.preventDefault();
                  if (!canWrite || isPhone) return;
                  dropOn(room.id);
                }}
                onDragEnd={() => setDragRoomId(null)}
                trailing={
                  <RoomRowActions
                    roomId={room.id}
                    roomName={room.name}
                    isFirst={index === 0}
                    isLast={index === (rooms.data?.items.length ?? 0) - 1}
                    pending={reorder.isPending}
                    canWrite={canWrite}
                    onMoveUp={() => move(room, "up")}
                    onMoveDown={() => move(room, "down")}
                    onEdit={() => {
                      if (!canWrite) {
                        setFeedback({ tone: "notice", text: "你是只读成员，不能修改房间。" });
                        return;
                      }
                      setSheet(room);
                    }}
                  />
                }
              />
            );
          })}
        </div>
      )}

      {!canWrite && (
        <p className="permission-notice">
          <Icon name="lock" size={13} strokeWidth={2} />
          你是只读成员，不能修改房间。可以让家庭管理员在「家庭 → 成员」里调整权限。
        </p>
      )}

      <RoomEditorSheet
        key={sheet?.id ?? "new"}
        open={sheet !== undefined}
        room={sheet ?? null}
        existingRooms={rooms.data?.items ?? []}
        nextSortOrder={(rooms.data?.items.length ?? 0) + 1}
        cabinetCount={sheet ? (cabinetCountByRoom.get(sheet.id) ?? 0) : 0}
        canManage={canWrite}
        online={online}
        onClose={() => {
          setSheet(undefined);
        }}
        onFeedback={setFeedback}
      />
    </ScreenScaffold>
  );
}
