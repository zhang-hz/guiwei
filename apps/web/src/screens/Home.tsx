/**
 * 首页 `/`（真实数据版）。
 *
 * 数据流：`GET /home/summary` 提供问候所需的统计/最近归位/提醒/未读数；
 * 房间卡与柜子数量来自房间/柜子列表查询。页面只编排 queries 与展示，不读取原型 store。
 *
 * 状态：loading 骨架 / ready / empty（空家庭三步引导，05 §16）/ error 可重试；
 * 提醒与计数全部消费服务端口径，不在客户端重算低库存/临期/待归位。
 *
 * 布局：页面只组合共享组件与共享布局原语，不声明页面 CSS、页面类名或响应式断点。
 * `Stack` 承担纵向 / 横向节奏，`CardSection` 承担区块标题与内容，内容网格使用共享
 * `media-grid` / `room-grid`；快捷、提醒与总览在共享 `section-grid` 中按可用宽度排布。
 * 首页所有区块在所有宽度都渲染同一份内容，列数只由容器宽度推导。
 */
import { useEffect, useMemo, useState } from "react";

import { usePlatformNavigate } from "../platform/usePlatformNavigate";
import { useSession } from "../app/providers/SessionProvider";
import { PageState } from "../app/states/PageState";
import { AccountMenu } from "../app/shell/AccountMenu";
import { NotificationBell } from "../app/shell/NotificationBell";
import { SearchLauncher } from "../components/GlassSearch";
import { IsoCabinet } from "../components/IsoCabinet";
import {
  ActionTile,
  Banner,
  CardSection,
  ListRow,
  MediaCard,
  PageHeader,
  ReminderRow,
  RoomCard,
  ScreenScaffold,
  SetupGuide,
  Stack,
  StatBlock,
} from "../components/layout";
import { Button, LinkButton, RowButton } from "../components/ui";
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
 * 避免首页手写第二份标题；CSV 数据导入只在管理台提供，首页不提供该入口。
 */
const MODEL_STUDIO_ROUTE = matchPageRoute("/import");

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

  const scanEntry = (
    <Stack direction="horizontal" gap="field" align="center">
      {/* 搜索与「问一句」合并为一个入口：不同入口去同一页会让用户以为功能不同。 */}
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
    </Stack>
  );

  const modelEntry = (
    <div className="list-group">
      <ListRow
        leading={
          <span className="list-row__icon list-row__icon--accent" aria-hidden="true">
            <Icon name="cube" size={17} strokeWidth={1.9} />
          </span>
        }
        trailing={
          <span className="list-row__chevron" aria-hidden="true">
            <Icon name="chevronRight" size={16} strokeWidth={2} />
          </span>
        }
      >
        <RowButton
          layout="stack"
          testId="home-models-entry"
          ariaLabel="模型库：系统模型、家庭模型与生成任务"
          onClick={() => navigate("/models")}
        >
          <span className="list-row__title">模型库</span>
          <span className="list-row__caption">系统模型、家庭模型与生成任务</span>
        </RowButton>
      </ListRow>
    </div>
  );

  return (
    <ScreenScaffold kind="tab" measure="page" testId="home-screen">
      <PageHeader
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

      <Stack gap="section">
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
            <Stack gap="field">
              {scanEntry}
              {showScanHint && (
                <Banner
                  role="note"
                  icon="scan"
                  title="点右侧按钮，扫标签找位置"
                  actionLabel="知道了"
                  onAction={dismissScanHint}
                  testId="home-scan-hint"
                />
              )}
            </Stack>

            {inbox > 0 && (
              <div className="list-group">
                <ListRow
                  leading={
                    <span className="list-row__icon list-row__icon--accent" aria-hidden="true">
                      <Icon name="box" size={17} strokeWidth={2} />
                    </span>
                  }
                  trailing={
                    <span className="list-row__trailing" aria-hidden="true">
                      {inbox}
                    </span>
                  }
                >
                  <RowButton
                    layout="stack"
                    testId="home-inbox-row"
                    onClick={() => navigate("/inbox")}
                  >
                    <span className="list-row__title">待归位</span>
                    <span className="list-row__caption">{inbox} 件物品或收纳盒还没有位置</span>
                  </RowButton>
                </ListRow>
              </div>
            )}

            <CardSection
              title="最近归位"
              variant="plain"
              testId="home-recent"
              action={
                <LinkButton iconRight="chevronRight" onClick={() => navigate("/items")}>
                  全部物品
                </LinkButton>
              }
            >
              {data.recentItems.length === 0 ? (
                <p className="t-caption t-tertiary">还没有归位记录，添加物品后会显示在这里。</p>
              ) : (
                <div className="media-grid">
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
              )}
            </CardSection>

            <CardSection title="房间" variant="plain" testId="home-rooms">
              {roomItems.length === 0 ? (
                <p className="t-caption t-tertiary">还没有房间。</p>
              ) : (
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
                </div>
              )}
            </CardSection>

            <div className="section-grid">
              <CardSection title="快捷" variant="plain" testId="home-quick">
                <Stack direction="horizontal" gap="tight" wrap>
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
                      testId="home-model-studio"
                    >
                      {MODEL_STUDIO_ROUTE.title}
                    </ActionTile>
                  )}
                </Stack>
              </CardSection>

              <CardSection
                title="提醒"
                variant="plain"
                testId="home-reminders"
                action={
                  <LinkButton iconRight="chevronRight" onClick={() => navigate("/notifications")}>
                    提醒中心
                  </LinkButton>
                }
              >
                {data.reminders.length === 0 ? (
                  <div className="stock-empty">
                    <span className="stock-empty__title">库存充足</span>
                    <span className="stock-empty__caption">没有需要处理的提醒</span>
                  </div>
                ) : (
                  <Stack gap="field">
                    {data.reminders.slice(0, 3).map((reminder) => (
                      <ReminderRow
                        key={reminder.id}
                        title={reminderTitle(reminder)}
                        caption={reminder.body ?? "查看详情"}
                        onClick={() => navigate(reminderLink(reminder))}
                      />
                    ))}
                  </Stack>
                )}
              </CardSection>

              <CardSection title="总览" variant="plain" testId="home-overview">
                <StatBlock
                  testId="home-stats"
                  items={[
                    { key: "rooms", label: "房间", value: counts.rooms },
                    { key: "cabinets", label: "柜子", value: counts.cabinets },
                    { key: "items", label: "物品", value: counts.items },
                    { key: "inbox", label: "待归位", value: inbox },
                  ]}
                />
              </CardSection>
            </div>
          </>
        )}

        {modelEntry}
      </Stack>
    </ScreenScaffold>
  );
}
