/**
 * 首页 `/`（真实数据版）。
 *
 * 数据流：`GET /home/summary` 提供问候所需的统计/最近归位/提醒/未读数；
 * 房间卡与柜子数量来自房间/柜子列表查询。页面只编排 queries 与展示，不读取原型 store。
 *
 * 状态：loading 骨架 / ready / empty（空家庭三步引导，05 §16）/ error 可重试；
 * 提醒与计数全部消费服务端口径，不在客户端重算低库存/临期/待归位。
 * 布局：宽屏仪表的快捷与提醒共用同一个瓦片网格；提醒行与空态卡只作为网格项，
 * 列宽、间距（`--card-gap`）与换行规则由共享网格样式单处决定。
 */
import { useEffect, useMemo, useState } from "react";

import { usePlatformNavigate } from "../platform/usePlatformNavigate";
import { useSession } from "../app/providers/SessionProvider";
import { PageState } from "../app/states/PageState";
import { AccountMenu } from "../app/shell/AccountMenu";
import { NotificationBell } from "../app/shell/NotificationBell";
import { SectionHeader } from "../components/layout";
import { SearchLauncher } from "../components/GlassSearch";
import { IsoCabinet } from "../components/IsoCabinet";
import {
  ActionTile,
  MediaCard,
  PageHeader,
  ReminderRow,
  RoomCard,
  ScreenScaffold,
  SetupGuide,
  StatBlock,
} from "../components/layout";
import { Button } from "../components/ui";
import { EntryCard } from "../features/home/components/EntryCard";
import { Icon } from "../lib/icons";
import { matchPageRoute } from "../app/router/route-table";
import { can } from "../features/session/model";
import {
  formatHomeDate,
  greetingText,
  inboxTotal,
  isEmptyFamily,
  recentMeta,
  reminderLink,
  reminderTitle,
} from "../features/home/model";
import { useHomeSummaryQuery } from "../features/home/queries";
import { useCabinetListQuery, useRoomsQuery } from "../features/rooms/queries";
import { roomTint, roomTintSoft } from "../features/cabinets/model";
import type { HomeCounts } from "@guiwei/shared";

/**
 * 模型生成快捷入口的文案与目标取自路由表（`/import`，editor+）：
 * 避免首页手写第二份标题；CSV 数据导入已迁到管理台，首页不再提供该入口。
 */
const MODEL_STUDIO_ROUTE = matchPageRoute("/import");

/** 快捷与提醒共用的瓦片网格类：避免两处各自维护容器，导致列宽与间距漂移。 */
const SHARED_TILE_GRID = "tile-grid";

/** 首页组件根。 */
export function HomeScreen() {
  const navigate = usePlatformNavigate();
  const { session } = useSession();
  const summary = useHomeSummaryQuery();
  const rooms = useRoomsQuery();
  const cabinets = useCabinetListQuery();

  const cabinetsByRoom = useMemo(() => {
    const map = new Map<string, number>();
    for (const cabinet of cabinets.data?.items ?? []) {
      map.set(cabinet.roomId, (map.get(cabinet.roomId) ?? 0) + 1);
    }
    return map;
  }, [cabinets.data]);

  // 加载/错误也保留页头身份（问候 + 账号菜单），避免进入首页时页面标题整体跳变。
  const headerInitial = (session?.user.displayName ?? "你").slice(0, 1);
  /*
   * 首次可发现性：从未点过扫码的成员在搜索行下方看到一次性内联提示（按账号记忆，不弹浮层）。
   * 提示只解释“右侧按钮做什么”，不新增第二个入口。
   */
  const scanHintKey = session ? `guiwei:scan-hint:${session.user.id}` : null;
  const [showScanHint, setShowScanHint] = useState(false);
  useEffect(() => {
    if (scanHintKey === null) return;
    try {
      setShowScanHint(window.localStorage.getItem(scanHintKey) !== "1");
    } catch {
      setShowScanHint(true);
    }
  }, [scanHintKey]);
  const dismissScanHint = () => {
    setShowScanHint(false);
    if (scanHintKey === null) return;
    try {
      window.localStorage.setItem(scanHintKey, "1");
    } catch {
      // 存储不可用时本次会话收起即可。
    }
  };

  const loadingHeader = (
    <PageHeader
      className="home-head dashboard-head"
      density="compact"
      caption={formatHomeDate(new Date(), session?.user.timezone)}
      title={greetingText(session)}
      actions={
        <>
          <NotificationBell unread={0} />
          <AccountMenu initial={headerInitial} unread={0} testId="home-account-menu" />
        </>
      }
    />
  );

  if (summary.isPending || rooms.isPending || cabinets.isPending) {
    return (
      <ScreenScaffold
        kind="tab"
        measure="page"
        className="home"
        testId="home-screen"
        header={loadingHeader}
        state={<PageState state="loading" silent />}
      >
        {null}
      </ScreenScaffold>
    );
  }

  if (summary.isError || rooms.isError || cabinets.isError) {
    return (
      <ScreenScaffold
        kind="tab"
        measure="page"
        className="home"
        testId="home-screen"
        header={loadingHeader}
        state={
          <PageState
            state="error"
            error={summary.error ?? rooms.error ?? cabinets.error}
            actionLabel="重试"
            onAction={() => {
              void summary.refetch();
              void rooms.refetch();
              void cabinets.refetch();
            }}
          />
        }
      >
        {null}
      </ScreenScaffold>
    );
  }

  const data = summary.data;
  if (!data) {
    return (
      <ScreenScaffold
        kind="tab"
        measure="page"
        className="home"
        testId="home-screen"
        state={
          <PageState state="empty" title="还没有内容" description="添加房间与柜子后，这里会显示家庭概览。" />
        }
      >
        {null}
      </ScreenScaffold>
    );
  }

  const counts: HomeCounts = data.counts;
  const displayName = session?.user.displayName ?? data.recentItems[0]?.name ?? "你";
  const initial = displayName.slice(0, 1);
  const empty = isEmptyFamily(counts);
  const inbox = inboxTotal(counts);
  const unread = data.notifications.unreadCount;
  const canWrite = can(session, "editor");
  const roomItems = (rooms.data?.items ?? []).slice(0, 4);

  return (
    <ScreenScaffold kind="tab" measure="page" className="home" testId="home-screen">
      <PageHeader
        className="home-head dashboard-head"
        density="compact"
        caption={formatHomeDate(new Date(), session?.user.timezone)}
        title={greetingText(session)}
        actions={
          <>
            <NotificationBell unread={unread} />
            <AccountMenu initial={initial} unread={0} testId="home-account-menu" />
          </>
        }
      />

      {empty ? (
        <SetupGuide
          ariaLabel="开始使用"
          testId="home-empty-guide"
          steps={[
            {
              key: "room",
              index: 1,
              title: "先建一个房间",
              caption: "可以稍后调整",
              action: (
                <Button variant="primary" size="sm" onClick={() => navigate("/rooms")} disabled={!canWrite}>
                  新建房间
                </Button>
              ),
            },
            {
              key: "cabinet",
              index: 2,
              title: "放下第一个柜子",
              caption: "从模板开始，尺寸与结构都能改",
              action: (
                <Button variant="ghost" size="sm" onClick={() => navigate("/new-cabinet")} disabled={!canWrite}>
                  新建柜子
                </Button>
              ),
            },
            {
              key: "item",
              index: 3,
              title: "添加第一件物品",
              caption: "拍照识别或手动填写都可以",
              action: (
                <Button variant="ghost" size="sm" onClick={() => navigate("/add")} disabled={!canWrite}>
                  添加物品
                </Button>
              ),
            },
          ]}
        />
      ) : (
        <>
          <div className="home-tools dashboard-tools">
            {/* 搜索与「问一句」合并为一个入口：不同入口去同一页会让用户以为功能不同。 */}
            <div className="home-search">
              <SearchLauncher hint="搜东西，也可以问一句：" />
              {/*
                标签扫码主入口：与搜索同一行常驻。可点元素是共享 Button，可见文字在按钮内；
                外层 `.search-scan` 只承担玻璃胶囊视觉与尺寸，容器 ≥700 才显示短标签。
                找物页搜索行保留第二位置，二者同文案同目标；商品条码录入是另一能力，
                文案必须带对象名，避免与「扫标签找位置」混为一谈。
              */}
              <span className="search-scan glass">
                <Button
                  variant="ghost"
                  size="md"
                  icon="scan"
                  ariaLabel="扫标签找位置"
                  testId="home-scan-code"
                  onClick={() => {
                    dismissScanHint();
                    navigate("/scan/code");
                  }}
                >
                  <span className="search-scan__label">扫标签</span>
                </Button>
              </span>
            </div>
            {showScanHint && (
              <div
                className="home-scan-hint inline-feedback inline-feedback--notice"
                role="note"
                data-testid="home-scan-hint"
              >
                <Icon name="scan" size={15} strokeWidth={2} />
                <span>点右侧按钮，扫标签找位置</span>
                <Button
                  variant="link"
                  size="sm"
                  onClick={dismissScanHint}
                  testId="home-scan-hint-dismiss"
                >
                  知道了
                </Button>
              </div>
            )}
          </div>

          {inbox > 0 && (
            <div className="list-group home-inbox">
              <button className="list-row list-row--tap" type="button" onClick={() => navigate("/inbox")}>
                <span className="list-row__icon list-row__icon--accent">
                  <Icon name="box" size={17} strokeWidth={2} />
                </span>
                <span className="list-row__body">
                  <span className="list-row__title">待归位</span>
                  <span className="list-row__caption">{inbox} 件物品或收纳盒还没有位置</span>
                </span>
                <span className="list-row__trailing">{inbox}</span>
              </button>
            </div>
          )}

          <div className="home-dash dashboard-grid">
            <section className="dash-block dash-block--recent">
              <SectionHeader title="最近归位" action="全部物品" onAction={() => navigate("/items")} />
              <div className="recent-scroll" data-hscroll="bleed">
                {data.recentItems.length === 0 && (
                  <p className="t-caption t-tertiary">还没有归位记录，添加物品后会显示在这里。</p>
                )}
                {data.recentItems.map((item) => (
                  <MediaCard
                    key={item.id}
                    imageUrl={item.thumbUrl ?? undefined}
                    fallback={<Icon name="box" size={28} strokeWidth={1.6} />}
                    title={item.name}
                    caption={recentMeta(item.locationText)}
                    onClick={() => navigate(`/items/${item.id}`)}
                  />
                ))}
              </div>
            </section>

            <section className="dash-block dash-block--rooms">
              <SectionHeader title="房间" action="管理空间" onAction={() => navigate("/spaces")} />
              <div className="room-grid">
                {roomItems.map((room) => (
                  <RoomCard
                    key={room.id}
                    name={room.name}
                    meta={`${cabinetsByRoom.get(room.id) ?? 0} 个柜子`}
                    tint={roomTint(room)}
                    tintSoft={roomTintSoft(room)}
                    glyph={<IsoCabinet variant="wardrobe" tint={roomTint(room)} />}
                    onClick={() => navigate(`/spaces?room=${encodeURIComponent(room.id)}`)}
                    testId={`home-room-card-${room.id}`}
                  />
                ))}
                {roomItems.length === 0 && <p className="t-caption t-tertiary">还没有房间。</p>}
              </div>
            </section>

            <div className="home-bottom dashboard-bottom">
              <section className="dash-block dash-block--quick">
                <SectionHeader title="快捷" />
                <div className={SHARED_TILE_GRID} data-hscroll="bleed">
                  <ActionTile
                    tone="accent"
                    icon={<Icon name="camera" size={19} strokeWidth={1.9} />}
                    onClick={() => navigate("/add")}
                    disabled={!canWrite}
                  >
                    拍照添加
                  </ActionTile>
                  <ActionTile
                    tone="slate"
                    icon={<Icon name="qr" size={19} strokeWidth={1.9} />}
                    onClick={() => navigate("/scan")}
                    disabled={!canWrite}
                  >
                    扫商品条码
                  </ActionTile>
                  <ActionTile
                    tone="ochre"
                    icon={<Icon name="door" size={19} strokeWidth={1.9} />}
                    onClick={() => navigate("/new-cabinet")}
                    disabled={!canWrite}
                  >
                    新建柜子
                  </ActionTile>
                  {canWrite && MODEL_STUDIO_ROUTE && (
                    <ActionTile
                      tone="sage"
                      icon={<Icon name="cube" size={19} strokeWidth={1.9} />}
                      onClick={() => navigate(MODEL_STUDIO_ROUTE.pattern)}
                      data-testid="home-model-studio"
                      data-to={MODEL_STUDIO_ROUTE.pattern}
                    >
                      {MODEL_STUDIO_ROUTE.title}
                    </ActionTile>
                  )}
                </div>
              </section>

              <section className="dash-block dash-block--stock">
                <SectionHeader
                  title="提醒"
                  action="提醒中心"
                  onAction={() => navigate("/notifications")}
                />
                {/* 提醒与快捷落在同一网格类中：提醒行/空态卡只是网格项，不再自绘容器。 */}
                <div
                  className={SHARED_TILE_GRID}
                  data-hscroll="bleed"
                  data-testid="home-reminder-grid"
                >
                  {data.reminders.length === 0 && (
                    <div className="stock-empty" data-testid="home-reminder-empty">
                      <span className="stock-empty__title">库存充足</span>
                      <span className="stock-empty__caption">没有需要处理的提醒</span>
                    </div>
                  )}
                  {data.reminders.slice(0, 3).map((reminder) => (
                    <ReminderRow
                      key={reminder.id}
                      title={reminderTitle(reminder)}
                      caption={reminder.body ?? "查看详情"}
                      onClick={() => navigate(reminderLink(reminder))}
                    />
                  ))}
                </div>
              </section>

              <section className="dash-block dash-block--stats">
                <SectionHeader title="总览" />
                <StatBlock
                  items={[
                    { key: "rooms", label: "房间", value: counts.rooms },
                    { key: "cabinets", label: "柜子", value: counts.cabinets },
                    { key: "items", label: "物品", value: counts.items },
                    { key: "inbox", label: "待归位", value: inbox },
                  ]}
                />
              </section>
            </div>
          </div>
        </>
      )}

      <div className="home-models-entry">
        <EntryCard
          icon={<Icon name="cube" size={21} strokeWidth={1.9} />}
          title="模型库"
          caption="系统模型、家庭模型与生成任务"
          arrow={<Icon name="arrowUpRight" size={18} strokeWidth={2} />}
          onClick={() => navigate("/models")}
          testId="home-models-entry"
          dataHref="/models"
        />
      </div>
    </ScreenScaffold>
  );
}
