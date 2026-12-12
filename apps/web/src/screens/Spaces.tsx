/**
 * 空间页 `/spaces`（真实数据版）。
 *
 * 数据流：`GET /rooms` + `GET /cabinets` 分组展示；统计与待归位计数来自
 * `GET /home/summary`（单一计数口径，不在客户端重算）。
 * 页面只编排 queries 与平台入口；写权限用共享权限矩阵判定并禁用+解释。
 *
 * 布局：根结构是 ScreenScaffold（tab 变体）。页头、滚动视口与底部 chrome 留白都由
 * 脚手架承担；本页不再自建 `.screen` 滚动容器、不写导航/底部 padding 魔数，也不直接消费
 * `env(safe-area-inset-*)`。房间与工具区块用 CardSection/SettingsRow 原语组织。
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";

import { usePlatformNavigate } from "../platform/usePlatformNavigate";
import { useSession } from "../app/providers/SessionProvider";
import { PageState } from "../app/states/PageState";
import { IconCircle } from "../components/Bits";
import { IsoCabinet } from "../components/IsoCabinet";
import { PullToRefresh } from "../components/PullToRefresh";
import { SyncIndicator } from "../components/SyncIndicator";
import {
  CardSection,
  MediaCard,
  PageHeader,
  RoomCard,
  ScreenScaffold,
  StatBlock,
} from "../components/layout";
import { Button } from "../components/ui";
import { Icon } from "../lib/icons";
import { useOnlineStatus } from "../data/query/use-online-status";
import { can } from "../features/session/model";
import { useHomeSummaryQuery } from "../features/home/queries";
import { useCabinetListQuery, useRoomsQuery } from "../features/rooms/queries";
import { useCabinetSceneSummaryQuery } from "../features/cabinet/scene/queries";
import { readableCellLabel } from "../features/catalog/location-label";
import { CreateContainerSheet } from "../features/cabinet/components/CreateContainerSheet";
import {
  cabinetCellCount,
  cabinetVisual,
  groupCabinetsByRoom,
  roomTint,
  roomTintSoft,
  spacesPageState,
} from "../features/cabinets/model";
import {
  spaceModelGenerateHref,
  type SpaceModelTarget,
} from "../features/cabinets/space-model";
import { SpaceModelSheet } from "../features/cabinets/components/SpaceModelSheet";
import {
  SpacesCabinetActions,
  SpacesRoomHeadActions,
  SpacesToolRows,
} from "../components/screens/SpacesActions";
import { inboxTotal } from "../features/home/model";
import "../features/cabinets/spaces-page.css";

export function SpacesScreen() {
  const navigate = usePlatformNavigate();
  const { session } = useSession();
  const online = useOnlineStatus();
  const [params] = useSearchParams();
  const rooms = useRoomsQuery();
  const cabinets = useCabinetListQuery();
  const summary = useHomeSummaryQuery();
  const canWrite = can(session, "editor");
  const canManage = can(session, "admin");
  const [modelTarget, setModelTarget] = useState<SpaceModelTarget | null>(null);
  // 柜子卡快捷「新建收纳盒」：按需读取该柜体摘要拿格位，不在空间页预载全部场景。
  const [containerTarget, setContainerTarget] = useState<{ id: string; name: string } | null>(null);
  const containerScene = useCabinetSceneSummaryQuery(containerTarget?.id);
  // 滚动离开顶部后禁用手势下拉，避免把列表上滑误判为刷新（刷新容器不再是滚动根）。
  const [scrolled, setScrolled] = useState(false);
  /**
   * 房间卡定位反馈：目标分组短暂描边（`focus-flash`，视觉在 L1 feedback.css）。
   * 房间卡本身不再导航——同页 `?room=` 跳转会先触发转场层的回顶，看起来「点了没反应」。
   */
  const [flashRoomId, setFlashRoomId] = useState<string | null>(null);
  const flashTimerRef = useRef<number | null>(null);
  const flashFrameRef = useRef<number | null>(null);

  const groups = useMemo(
    () => groupCabinetsByRoom(rooms.data?.items ?? [], cabinets.data?.items ?? []),
    [rooms.data, cabinets.data],
  );
  const counts = summary.data?.counts;
  const inbox = inboxTotal(counts);
  const roomList = rooms.data?.items ?? [];
  const cabinetList = cabinets.data?.items ?? [];
  const cabinetCountByRoom = useMemo(() => {
    const map = new Map<string, number>();
    for (const cabinet of cabinetList) {
      map.set(cabinet.roomId, (map.get(cabinet.roomId) ?? 0) + 1);
    }
    return map;
  }, [cabinetList]);
  const modelCabinet =
    modelTarget?.kind === "cabinet"
      ? (cabinetList.find((cabinet) => cabinet.id === modelTarget.id) ?? null)
      : null;
  const modelRoom =
    modelTarget?.kind === "room"
      ? (roomList.find((room) => room.id === modelTarget.id) ?? null)
      : null;
  const containerCells = useMemo(
    () =>
      (containerScene.data?.cells ?? []).map((cell) => ({
        key: cell.key,
        label: readableCellLabel(undefined, cell.key, cell.kind),
        itemCount: cell.itemCount,
        containerCount: cell.containerCount,
      })),
    [containerScene.data],
  );

  /** 打开模型面板：只记录目标，能力检测与出口在面板内完成。 */
  const openSpaceModel = (target: SpaceModelTarget) => setModelTarget(target);

  const generateSpaceModel = (target: SpaceModelTarget) => {
    navigate(spaceModelGenerateHref(target));
    setModelTarget(null);
  };

  /** 清掉描边计时器（切换房间、重复点击、卸载时都要清，避免掉帧后闪回）。 */
  const clearFlashTimers = useCallback(() => {
    if (flashTimerRef.current !== null) {
      window.clearTimeout(flashTimerRef.current);
      flashTimerRef.current = null;
    }
    if (flashFrameRef.current !== null) {
      window.cancelAnimationFrame(flashFrameRef.current);
      flashFrameRef.current = null;
    }
  }, []);

  useEffect(() => clearFlashTimers, [clearFlashTimers]);

  /**
   * 定位到某个房间的柜子分组：滚动 + 短暂描边。
   *
   * 为什么不用路由跳转：`/spaces?room=` 是同页 PUSH，转场层的滚动恢复会先把内容回顶，
   * 用户只看到地址变了、页面没动。这里就地滚动，反馈完全由本页控制。
   * 描边类先移除再在下一帧挂上，保证「重复点击同一房间」也能重新播放动画。
   */
  const locateRoom = useCallback(
    (roomId: string) => {
      const element = document.getElementById(`spaces-room-${roomId}`);
      if (!element) return;
      element.scrollIntoView({ behavior: "smooth", block: "start" });
      clearFlashTimers();
      setFlashRoomId(null);
      flashFrameRef.current = window.requestAnimationFrame(() => {
        flashFrameRef.current = window.requestAnimationFrame(() => {
          flashFrameRef.current = null;
          setFlashRoomId(roomId);
          flashTimerRef.current = window.setTimeout(() => {
            setFlashRoomId(null);
            flashTimerRef.current = null;
          }, 1700);
        });
      });
    },
    [clearFlashTimers],
  );

  // 首页房间卡带 ?room=<id> 进入时定位一次（数据就绪后才滚动；重复点击房间卡不再改 URL）。
  const deepLinkRoom = params.get("room");
  const deepLinkHandledRef = useRef<string | null>(null);
  useEffect(() => {
    if (!deepLinkRoom || groups.length === 0) return;
    if (deepLinkHandledRef.current === deepLinkRoom) return;
    deepLinkHandledRef.current = deepLinkRoom;
    // 等转场层的滚动恢复跑完再定位，否则会被回顶覆盖。
    const timer = window.setTimeout(() => locateRoom(deepLinkRoom), 140);
    return () => window.clearTimeout(timer);
  }, [deepLinkRoom, groups.length, locateRoom]);

  /** 下拉刷新/细条重试：三组查询并行重取；失败由查询错误态与细条承载。 */
  const refreshPage = async () => {
    await Promise.allSettled([rooms.refetch(), cabinets.refetch(), summary.refetch()]);
  };

  const pageState = spacesPageState([
    { isPending: rooms.isPending, isError: rooms.isError, hasData: rooms.data !== undefined },
    { isPending: cabinets.isPending, isError: cabinets.isError, hasData: cabinets.data !== undefined },
    { isPending: summary.isPending, isError: summary.isError, hasData: summary.data !== undefined },
  ]);
  const hasContent = Boolean(rooms.data && cabinets.data && summary.data);

  const empty = roomList.length === 0 && cabinetList.length === 0;

  return (
    <ScreenScaffold
      kind="tab"
      measure="page"
      className="spaces"
      testId="spaces-screen"
      onScrolledChange={setScrolled}
      header={
        <PageHeader
          density="regular"
          caption="全部空间"
          title="空间"
          actions={
            <IconCircle
              icon="plus"
              label={canWrite ? "新建柜子" : "你是只读成员，不能新建柜子"}
              tone="glass"
              size={40}
              onClick={() => {
                if (!canWrite) return;
                navigate("/new-cabinet");
              }}
            />
          }
        />
      }
    >
      <PullToRefresh
        className="spaces-pull"
        data-state={pageState}
        onRefresh={refreshPage}
        disabled={scrolled}
      >
        <SyncIndicator
          queries={[rooms, cabinets, summary]}
          hasContent={hasContent}
          onRetry={() => void refreshPage()}
        />

        {!online && (
          <div data-testid="spaces-offline">
            <PageState
              state="offline-readonly"
              title="离线 · 只读"
              description="显示的是上次同步的空间；新增柜子与收纳盒需要联网。"
            />
          </div>
        )}

        {pageState === "loading" ? (
          // 静默骨架：点击进入空间页时不再出现「正在加载空间」整页文案。
          <PageState state="loading" silent />
        ) : pageState === "error" ? (
          <PageState
            state="error"
            error={rooms.error ?? cabinets.error ?? summary.error}
            actionLabel="重试"
            onAction={() => void refreshPage()}
          />
        ) : empty ? (
          <PageState
            state="empty"
            title="空间还是空的"
            description="先新建一个房间，再放下第一个柜子；也可以直接从柜子模板开始。"
            actionLabel={canWrite ? "新建房间" : "只读成员不能新建"}
            onAction={canWrite ? () => navigate("/rooms") : undefined}
            secondaryActionLabel={canWrite ? "新建柜子" : undefined}
            onSecondaryAction={canWrite ? () => navigate("/new-cabinet") : undefined}
          />
        ) : (
          <div className="spaces-content">
            {/*
             * 概览用 `panel` 摘要卡：标题、统计与收件箱入口共享同一张卡片表面和同一水平内边距，
             * 不再出现「标题贴页面边、卡内统计缩进 12pt」的错位观感；统计铺满内容宽度。
             */}
            <CardSection
              title="概览"
              variant="panel"
              testId="spaces-overview"
              action={
                inbox > 0 ? (
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => navigate("/inbox")}
                    testId="spaces-inbox-action"
                  >
                    待归位收件箱
                    <Icon name="chevronRight" size={13} strokeWidth={2.2} />
                  </Button>
                ) : undefined
              }
            >
              <StatBlock
                testId="spaces-stats"
                items={[
                  { key: "rooms", label: "房间", value: counts?.rooms ?? roomList.length },
                  { key: "cabinets", label: "柜子", value: counts?.cabinets ?? cabinetList.length },
                  { key: "items", label: "物品", value: counts?.items ?? 0 },
                  { key: "inbox", label: "待归位", value: inbox > 0 ? `${inbox} 件` : "0 件" },
                ]}
              />
            </CardSection>

            <CardSection
              title="房间"
              variant="plain"
              action={
                <Button variant="ghost" size="sm" onClick={() => navigate("/rooms")}>
                  管理房间
                </Button>
              }
            >
              <div className="room-grid" data-testid="spaces-room-grid">
                {roomList.map((room) => (
                  <RoomCard
                    key={room.id}
                    name={room.name}
                    meta={`${cabinetCountByRoom.get(room.id) ?? 0} 个柜子${room.note ? ` · ${room.note}` : ""}`}
                    tint={roomTint(room)}
                    tintSoft={roomTintSoft(room)}
                    glyph={<IsoCabinet variant="wardrobe" tint={roomTint(room)} />}
                    onClick={() => locateRoom(room.id)}
                    testId={`spaces-room-card-${room.id}`}
                  />
                ))}
                {roomList.length === 0 && (
                  <p className="t-caption t-tertiary">
                    还没有房间；柜子仍可通过「新建柜子」创建到默认房间。
                  </p>
                )}
              </div>
            </CardSection>

            {/* 定位播报：房间卡点击后让读屏用户也知道页面落在哪个房间。 */}
            <p className="sr-only" role="status" data-testid="spaces-room-focus-status">
              {flashRoomId
                ? `已定位到「${roomList.find((room) => room.id === flashRoomId)?.name ?? "该房间"}」的柜子`
                : ""}
            </p>

            <div className="spaces-groups">
              {groups.map((group) => (
                <div
                  key={group.room.id}
                  id={`spaces-room-${group.room.id}`}
                  className="spaces-room-group"
                  data-focused={flashRoomId === group.room.id ? "1" : undefined}
                >
                  <div className={flashRoomId === group.room.id ? "focus-flash" : undefined}>
                    <CardSection
                    title={group.room.name}
                    action={
                      <SpacesRoomHeadActions
                        roomId={group.room.id}
                        roomName={group.room.name}
                        cabinetCount={group.cabinets.length}
                        onOpenModel={() =>
                          openSpaceModel({ kind: "room", id: group.room.id, name: group.room.name })
                        }
                      />
                    }
                  >
                    <div className="spaces-group-grid media-grid">
                      {group.cabinets.map((cabinet) => (
                        <div className="spaces-cabinet" key={cabinet.id}>
                          <MediaCard
                            fallback={
                              <span className="media-card__glyph">
                                <IsoCabinet
                                  variant={cabinetVisual(cabinet.template)}
                                  tint={roomTint(group.room)}
                                />
                              </span>
                            }
                            title={cabinet.name}
                            caption={`${cabinetCellCount(cabinet)} 个格位`}
                            onClick={() => navigate(`/cabinets/${cabinet.id}`)}
                            testId={`spaces-cabinet-card-${cabinet.id}`}
                          />
                          <SpacesCabinetActions
                            cabinetId={cabinet.id}
                            cabinetName={cabinet.name}
                            canWrite={canWrite}
                            onAddContainer={() =>
                              setContainerTarget({ id: cabinet.id, name: cabinet.name })
                            }
                            onOpenModel={() =>
                              openSpaceModel({ kind: "cabinet", id: cabinet.id, name: cabinet.name })
                            }
                          />
                        </div>
                      ))}
                      {group.cabinets.length === 0 && (
                        <p className="t-caption t-tertiary spaces-group-empty">这个房间还没有柜子。</p>
                      )}
                    </div>
                    </CardSection>
                  </div>
                </div>
              ))}
            </div>

            <CardSection title="工具" variant="plain">
              <SpacesToolRows
                inbox={inbox}
                canWrite={canWrite}
                canManage={canManage}
                onInbox={() => navigate("/inbox")}
                onNotifications={() => navigate("/notifications")}
                onTrash={() => {
                  if (!canManage) return;
                  navigate("/trash");
                }}
                onScan={() => {
                  if (!canWrite) return;
                  navigate("/scan");
                }}
                onScanLabel={() => navigate("/scan/code")}
                onImport={() => {
                  if (!canWrite) return;
                  navigate("/import");
                }}
              />
            </CardSection>

          </div>
        )}
      </PullToRefresh>

      <SpaceModelSheet
        open={modelTarget !== null}
        target={modelTarget}
        cabinet={modelCabinet}
        room={modelRoom}
        canWrite={canWrite}
        online={online}
        onClose={() => setModelTarget(null)}
        onOpen3d={(cabinetId) => {
          setModelTarget(null);
          navigate(`/cabinets/${cabinetId}`);
        }}
        onGenerate={generateSpaceModel}
      />

      <CreateContainerSheet
        open={containerTarget !== null}
        cabinetId={containerTarget?.id ?? ""}
        cabinetName={containerTarget?.name ?? ""}
        cells={containerCells}
        cellsLoading={containerScene.isPending}
        cellsError={
          containerScene.isError ? "柜子格位没有加载出来，请检查网络后重试。" : null
        }
        onRetryCells={() => void containerScene.refetch()}
        canWrite={canWrite}
        online={online}
        onClose={() => setContainerTarget(null)}
      />
    </ScreenScaffold>
  );
}
