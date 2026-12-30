/**
 * 物品详情页 `/items/:id`（真实数据版）。
 *
 * 数据流：`GET /items/:id`（ETag/304）+ `GET /locations`（位置文案与移动目标）+ 历史游标分页；
 * 写操作全部经 `features/item/mutations`（If-Match 版本化、幂等移动）。
 *
 * 信息架构（展示 → 管理 → 危险，功能只折叠/重排、不删减）：
 * 展示：身份块（照片或 3D 主媒体/名称/主状态徽标/数量/分类/单位/收藏）
 * → 位置（路径 + 在 3D 中查看/移动位置次动作）
 * → 状态（生命周期 + 更改入口）
 * → 库存（有库存型物品时：概览/取用/补货/批次/库存流水）
 * → 信息（核心信息/属性/记录，全部字段，可折叠分组）
 * → 编码与标签
 * → 借还
 * → 历史（默认折叠，展示型事实）
 * 管理：模型摘要（只读事实 + 「模型管理」Sheet 入口）与操作组（完整编辑/待归位/拆分），
 *   所有设置/写操作都从这里的 Sheet 进入，主媒体与展示卡内不出现设置控件；
 * 危险：移入回收站（走 ConfirmFlow；回收站态可恢复）。
 *
 * 展示/设置/操作分区契约见 `docs/design/patterns/display-settings.md`（PAT-ZONE-01）。
 * 信息展示页面不出现设置/管理入口：库存卡只保留取用/补货两个常规动作，盘点/阈值等设置
 * 动作不在物品详情提供入口。
 *
 * 能力边界：
 * - 照片图集（设主图/删除/重拍）走照片接口，见 `ItemPhotoGallery`；
 * - 模型展示在主媒体槽（照片/3D 切换）由 `ItemModelMedia` 承担；模型摘要事实在本页管理区
 *   用 `CardSection`/`SettingsRow` 组合，推荐/绑定/更换/颜色/大小/朝向/保存/回退/生成见 `ModelEditSheet`；
 * - 状态切换走物品 PATCH（服务端状态机），库存流水/取用/补货见 `InventoryPanel`；
 * - 位置卡提供 `?focus=&cell=` 3D 深链，回到柜体时定位并高亮物品；
 * - 编辑弹层遇到 409 时提供「重新加载 / 保留我的修改」两个动作（`ItemEditSheet`）；
 * - 拆分集合的拆出数量输入框与 Sheet 副标题都使用物品单位（`item.unit`）；数量输入保留
 *   本地草稿，合法整数实时提交，失焦/Enter 时按 1..quantity-1 收敛；
 * - 长按/右键与顶栏「更多」打开上下文菜单（编辑/移动/待归位/收藏/3D/恢复/删除）。
 *
 * 权限：viewer 可查看与收藏，其余写操作禁用并给一句原因（不隐藏入口）。
 *
 * 布局：根结构是 ScreenScaffold（pushed 变体，navSize=roomy 提供顶部光学留白）；
 * 主行动「编辑物品」是悬浮胶囊（actionDock，safe+8），不画通栏底栏；
 * 内容仅在 `[data-scroll-root]` 内滚动，页面不写 env() 与 position:fixed。
 */
import { useEffect, useMemo, useState } from "react";
import { useLocation, useParams } from "react-router-dom";
import { usePlatformBack, usePlatformNavigate } from "../platform/usePlatformNavigate";
import { useSession } from "../app/providers/SessionProvider";
import { useFamilyTimezone } from "../app/providers/use-family-timezone";
import { PageState } from "../app/states/PageState";
import { ConfirmFlow, useConfirmFlow } from "../components/patterns";
import { isAppError } from "../data/http/app-error";
import { NavCircle } from "../components/NavBar";
import { Sheet } from "../components/layout/Sheet";
import {
  ActionBar,
  ActionDock,
  CardSection,
  FormField,
  ScreenScaffold,
  Stack,
} from "../components/layout";
import {
  parseIntegerDraft,
  resolveIntegerDraft,
  sanitizeIntegerDraft,
} from "../components/layout/controls-math";
import { Icon } from "../lib/icons";
import { Button } from "../components/ui";
import { ItemDetailModelSection } from "../components/screens/ItemDetailModelSection";
import { can } from "../features/session/model";
import { canSplit, deletedHint } from "../features/item/model";
import { itemPlacementView } from "../features/item/display-status";
import { flattenHistory, itemSceneDeepLink, type ItemContextAction } from "../features/item/detail-model";
import { ItemIdentity } from "../features/item/components/ItemIdentity";
import { ItemInfoSection } from "../features/item/components/ItemInfoSection";
import { ItemActionsSection, ItemDangerSection } from "../features/item/components/ItemActionsSection";
import { ItemHistorySection } from "../features/item/components/ItemHistorySection";
import { LotManageSheet } from "../features/inventory/components/LotManageSheet";
import { ItemModelMedia } from "../features/item/components/ItemModelMedia";
import { ModelEditSheet } from "../features/item/components/ModelEditSheet";
import { ItemEditSheet } from "../features/item/components/ItemEditSheet";
import { ItemStatusControl } from "../features/item/components/ItemStatusControl";
import { BorrowPanel } from "../features/borrow/components/BorrowPanel";
import { ItemPlacementSummary } from "../features/item/components/ItemPlacementSummary";
import { MoveItemSheet, type MoveItemFeedback } from "../features/item/components/MoveItemSheet";
import { ItemContextMenu, useItemContextMenu } from "../features/item/components/ItemContextMenu";
import { useItemHistoryQuery, useItemQuery, useLocationTreeQuery } from "../features/item/queries";
import { useItemModel } from "../features/item/use-item-model";
import {
  useDeleteItemMutation,
  useFavoriteItemMutation,
  useMoveItemMutation,
  useSplitItemMutation,
  useRestoreItemMutation,
} from "../features/item/mutations";
import { InventoryPanel } from "../features/inventory/components/InventoryPanel";
import { LabelStatusRow } from "../features/labels/components/LabelStatusRow";
import { normalizeLocationTreeLabels } from "../features/catalog/location-label";
import { useOnlineStatus } from "../data/query/use-online-status";

type Feedback = { tone: "error" | "notice"; text: string };

/** 通用内联反馈条。 */
function FeedbackBar({ feedback }: { feedback: Feedback | null }) {
  if (!feedback) return null;
  return (
    <div
      className={`inline-feedback inline-feedback--${feedback.tone}`}
      role="status"
      data-testid="item-feedback"
      data-tone={feedback.tone}
    >
      <Icon name={feedback.tone === "error" ? "shield" : "check"} size={14} strokeWidth={2} />
      <span>{feedback.text}</span>
    </div>
  );
}

/** 物品详情页根组件。 */
export function ItemDetailScreen() {
  const navigate = usePlatformNavigate();
  const goBack = usePlatformBack("/spaces");
  const { itemId } = useParams();
  const location = useLocation();
  const { session } = useSession();
  const timezone = useFamilyTimezone();
  const online = useOnlineStatus();
  const itemQuery = useItemQuery(itemId);
  const treeQuery = useLocationTreeQuery();
  const history = useItemHistoryQuery(itemId);
  const canWrite = can(session, "editor");
  /** 离线时写操作必然失败；统一禁用并解释，读缓存仍可浏览。 */
  const canMutate = canWrite && online;
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const [editOpen, setEditOpen] = useState(false);
  const [moveOpen, setMoveOpen] = useState(false);
  const [splitOpen, setSplitOpen] = useState(false);
  const [splitCount, setSplitCount] = useState(1);
  const [splitCountDraft, setSplitCountDraft] = useState<string | null>(null);
  const [lotSheetOpen, setLotSheetOpen] = useState(false);
  const [menuDeleteConfirm, setMenuDeleteConfirm] = useState(false);
  const deleteConfirm = useConfirmFlow();
  const menu = useItemContextMenu();

  // 编辑页保存后回详情并提示「已保存修改」：走路由 state，避免依赖全局 toast 通道。
  const routeFlash = (location.state as { flash?: string } | null)?.flash ?? null;
  const [flash, setFlash] = useState<string | null>(routeFlash);
  useEffect(() => {
    setFlash(routeFlash);
  }, [routeFlash]);
  useEffect(() => {
    if (!flash) return;
    const timer = setTimeout(() => setFlash(null), 4200);
    return () => clearTimeout(timer);
  }, [flash]);

  const item = itemQuery.data?.item;
  const moveItem = useMoveItemMutation(itemId ?? "");
  const splitItem = useSplitItemMutation(itemId ?? "");
  const favoriteItem = useFavoriteItemMutation(itemId ?? "");
  const deleteItem = useDeleteItemMutation(itemId ?? "");
  const restoreItem = useRestoreItemMutation(itemId ?? "");
  // 位置树历史标签可能含 cellKey 或重复柜名；详情路径与移动目标共用归一树。
  const normalizedTree = useMemo(
    () => normalizeLocationTreeLabels(treeQuery.data),
    [treeQuery.data],
  );
  const historyEvents = useMemo(() => flattenHistory(history.data?.pages), [history.data?.pages]);
  /*
   * 模型能力控制器：主媒体 3D、模型摘要与模型管理 Sheet 共用同一份状态。
   * 必须在提前返回之前调用，保证 hooks 顺序稳定；物品未加载时内部只返回默认草稿。
   */
  const itemModel = useItemModel({
    item,
    historyEvents,
    canWrite,
    online,
    onFeedback: setFeedback,
  });
  const sceneLink = useMemo(
    () => (item ? itemSceneDeepLink(item, treeQuery.data) : null),
    [item, treeQuery.data],
  );

  const reportError = (error: { status?: number; title?: string; detail?: string } | unknown) => {
    const appError = error as { status?: number; title?: string; detail?: string };
    if (appError?.status === 409) {
      setFeedback({ tone: "notice", text: "家人刚修改过这件物品，已重新加载最新内容" });
      void itemQuery.refetch();
      return;
    }
    setFeedback({ tone: "error", text: appError?.detail ?? appError?.title ?? "操作没有完成，请重试" });
  };

  if (itemQuery.isPending) {
    // 点击进入详情时不能先给一屏「正在加载物品」文字：用静默骨架等数据，读屏仍播报加载中。
    return (
      <ScreenScaffold
        kind="pushed"
        measure="form"
        navSize="roomy"
        className="item-screen"
        title="物品"
        onBack={() => goBack()}
        state={<PageState state="loading" silent />}
      >
        {null}
      </ScreenScaffold>
    );
  }
  if (itemQuery.isError) {
    // 404 按「物品已不存在」空态呈现（可读且不白屏）；其余错误走可重试错误态。
    const missing =
      isAppError(itemQuery.error) &&
      (itemQuery.error.status === 404 || itemQuery.error.code === "NOT_FOUND");
    return (
      <ScreenScaffold
        kind="pushed"
        measure="form"
        navSize="roomy"
        className="item-screen"
        testId="item-detail"
        title="物品"
        onBack={() => goBack()}
        state={
          <PageState
            state={missing ? "empty" : "error"}
            title={missing ? "这件物品不在了" : undefined}
            description={missing ? "它可能已被家人删除，或链接已经失效。" : undefined}
            error={missing ? undefined : itemQuery.error}
            actionLabel={missing ? undefined : "重试"}
            onAction={missing ? undefined : () => void itemQuery.refetch()}
            secondaryActionLabel="回首页"
            onSecondaryAction={() => navigate("/")}
          />
        }
      >
        {null}
      </ScreenScaffold>
    );
  }
  if (!item) {
    return (
      <ScreenScaffold
        kind="pushed"
        measure="form"
        navSize="roomy"
        className="item-screen"
        title="物品"
        onBack={() => goBack()}
        state={<PageState state="empty" title="这件物品不在了" description="它可能已被家人删除。" />}
      >
        {null}
      </ScreenScaffold>
    );
  }

  const deleted = deletedHint(item);
  const isDeleted = deleted !== null;
  const placement = itemPlacementView(item, normalizedTree);
  const canSplitItem = canSplit(item);

  /** 拆分数量草稿收敛：空串/非法回落当前值，整数按 1..quantity-1 截断。 */
  const commitSplitCount = () => {
    setSplitCount(
      resolveIntegerDraft(splitCountDraft ?? "", splitCount, 1, Math.max(1, item.quantity - 1)),
    );
    setSplitCountDraft(null);
  };

  /** 打开快速编辑 Sheet；只读/离线/回收站给出可读原因，入口不隐藏。 */
  const openEdit = () => {
    if (!online) {
      setFeedback({ tone: "notice", text: "当前离线，编辑需要联网；恢复网络后再试。" });
      return;
    }
    if (!canWrite) {
      setFeedback({ tone: "notice", text: "你是只读成员，不能编辑物品。" });
      return;
    }
    if (isDeleted) {
      setFeedback({ tone: "notice", text: "物品在回收站，恢复后才能编辑。" });
      return;
    }
    setFeedback(null);
    setEditOpen(true);
  };

  /** 打开归位/移动 Sheet；只读、离线与回收站态先给一句可读原因。 */
  const openMove = () => {
    if (isDeleted) {
      setFeedback({ tone: "notice", text: "物品在回收站，先恢复后再移动。" });
      return;
    }
    if (!online) {
      setFeedback({ tone: "notice", text: "当前离线，移动位置需要联网；恢复网络后再试。" });
      return;
    }
    if (!canWrite) {
      setFeedback({ tone: "notice", text: "你是只读成员，不能移动物品。" });
      return;
    }
    setFeedback(null);
    setMoveOpen(true);
  };

  const toggleFavorite = () => {
    if (!online) {
      setFeedback({ tone: "notice", text: "当前离线，收藏状态需要联网更新。" });
      return;
    }
    if (isDeleted) {
      setFeedback({ tone: "notice", text: "物品在回收站，先恢复后再操作。" });
      return;
    }
    favoriteItem.mutate(
      { isFavorite: !item.isFavorite },
      {
        onSuccess: (response) =>
          setFeedback({ tone: "notice", text: response.isFavorite ? "已加入收藏" : "已取消收藏" }),
        onError: reportError,
      },
    );
  };

  const requestDelete = () => {
    if (!canMutate) {
      setFeedback({
        tone: "notice",
        text: !online ? "当前离线，删除需要联网；恢复网络后再试。" : "你是只读成员，不能删除物品。",
      });
      return;
    }
    if (isDeleted) return;
    setFeedback(null);
    deleteConfirm.request();
  };

  /** 标记待归位（清空位置），入口在操作区；待归位态禁用并解释。 */
  const markInbox = () => {
    if (!canMutate) return;
    if (placement.kind === "inbox") {
      setFeedback({ tone: "notice", text: "这件物品已经在待归位。" });
      return;
    }
    moveItem.mutate(
      { input: { to: { inbox: true } }, version: item.version },
      {
        onSuccess: () => setFeedback({ tone: "notice", text: "已移入待归位" }),
        onError: reportError,
      },
    );
  };

  const requestRestore = () => {
    restoreItem.mutate(undefined, {
      onSuccess: () => setFeedback({ tone: "notice", text: "已恢复到物品列表" }),
      onError: reportError,
    });
  };

  /**
   * 确认层删除：失败必须走页面统一错误通道（409 自动重取 + 服务端 detail），
   * 不能把 Promise 交给 ConfirmDialog 吞成固定兜底文案——否则并发冲突时用户反复失败
   * 却看不到「家人刚修改过」也拿不到最新版本，无法自愈。
   */
  const confirmDeleteAndReload = async () => {
    try {
      await deleteItem.mutateAsync({ version: item.version });
    } catch (error) {
      deleteConfirm.close();
      reportError(error);
      return;
    }
    setFeedback({ tone: "notice", text: "已移入回收站" });
    deleteConfirm.close();
  };

  const confirmMenuDelete = () => {
    deleteItem.mutate(
      { version: item.version },
      {
        onSuccess: () => {
          setMenuDeleteConfirm(false);
          menu.close();
          setFeedback({ tone: "notice", text: "已移入回收站" });
        },
        onError: (error) => {
          setMenuDeleteConfirm(false);
          reportError(error);
        },
      },
    );
  };

  const onMenuAction = (action: ItemContextAction["id"]) => {
    if (action === "edit") {
      menu.close();
      openEdit();
      return;
    }
    if (action === "move") {
      menu.close();
      openMove();
      return;
    }
    if (action === "inbox") {
      menu.close();
      markInbox();
      return;
    }
    if (action === "favorite") {
      menu.close();
      toggleFavorite();
      return;
    }
    if (action === "view3d") {
      menu.close();
      if (sceneLink) navigate(sceneLink);
      return;
    }
    if (action === "restore") {
      menu.close();
      requestRestore();
      return;
    }
    setMenuDeleteConfirm(true);
  };

  /** 悬浮主操作的禁用原因：只读/离线/回收站三种状态各给一句，入口不隐藏。 */
  const dockReason = !online
    ? "当前离线，联网后才能编辑"
    : !canWrite
      ? "你是只读成员，不能编辑物品"
      : isDeleted
        ? "物品在回收站，恢复后才能编辑"
        : null;

  return (
    <ScreenScaffold
      kind="pushed"
      measure="form"
      className="item-screen"
      testId="item-detail"
      navSize="roomy"
      title={item.name}
      onBack={() => goBack()}
      navRight={
        <span data-testid="item-more">
          <NavCircle
            icon="more"
            label="更多操作"
            onClick={(event) => {
              const rect = (event?.currentTarget as HTMLElement | undefined)?.getBoundingClientRect();
              menu.openAt(rect ? rect.right - 8 : 220, rect ? rect.bottom + 6 : 120);
            }}
          />
        </span>
      }
      actionDock={
        <ActionDock
          primary={{
            label: "编辑物品",
            icon: "pencil",
            onClick: openEdit,
            disabled: dockReason !== null,
            title: dockReason ?? "编辑名称、描述与展示信息",
            testId: "item-action-edit-dock",
          }}
        />
      }
    >
      <div className="item-detail-content" onContextMenu={menu.contextMenuHandler}>
        <div className="item-detail-notices">
          <FeedbackBar feedback={feedback} />

          {flash && (
            <div className="inline-feedback inline-feedback--notice" role="status" data-testid="item-flash">
              <Icon name="check" size={14} strokeWidth={2} />
              <span>{flash}</span>
              <button type="button" className="member-row__action" onClick={() => setFlash(null)}>
                知道了
              </button>
            </div>
          )}

          {!online && (
            <div className="inline-feedback inline-feedback--notice" role="status" data-testid="item-offline-notice">
              <Icon name="globe" size={14} strokeWidth={2} />
              <span>当前离线：展示上次同步的内容；编辑、移动与库存操作需要联网。</span>
            </div>
          )}

          {deleted && (
            <div className="inline-feedback inline-feedback--notice" role="status" data-testid="item-deleted-banner">
              <Icon name="trash" size={14} strokeWidth={2} />
              <span>{deleted}</span>
              <button
                type="button"
                className="member-row__action"
                onClick={requestRestore}
                disabled={restoreItem.isPending}
              >
                {restoreItem.isPending ? "恢复中…" : "恢复"}
              </button>
            </div>
          )}
        </div>

        <div className="item-sections">
          <ItemIdentity
            item={item}
            modelMedia={<ItemModelMedia model={itemModel} />}
            tree={treeQuery.data}
            canWrite={canWrite}
            online={online}
            onFeedback={setFeedback}
            onToggleFavorite={toggleFavorite}
            favoriteDisabled={!online || isDeleted}
            favoriteReason={
              !online ? "当前离线，收藏需要联网" : isDeleted ? "物品在回收站，先恢复后再操作" : null
            }
            longPressHandlers={menu.pointerHandlers}
          />

          <ItemPlacementSummary
            item={item}
            tree={normalizedTree}
            canWrite={canWrite}
            online={online}
            onMove={openMove}
            sceneLink={!isDeleted ? sceneLink : null}
            onView3d={() => {
              if (sceneLink) navigate(sceneLink);
            }}
          />

          <CardSection title="状态" testId="item-status-section" density="compact">
            <ItemStatusControl item={item} canWrite={canWrite} online={online} />
          </CardSection>

          {item.inventory && (
            <div data-testid="item-inventory-card">
              <InventoryPanel item={item} canWrite={canWrite} online={online} />
            </div>
          )}

          <ItemInfoSection
            item={item}
            timeZone={timezone}
            showLots={item.inventory === null}
            lotsAction={
              item.lots.length > 0 && item.inventory === null ? (
                <div className="item-info-lots__action">
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={!canMutate}
                    title={
                      !online
                        ? "当前离线，批次维护需要联网"
                        : !canWrite
                          ? "你是只读成员，不能维护批次"
                          : "编辑批次号/到期日或删除空批次"
                    }
                    onClick={() => setLotSheetOpen(true)}
                    testId="item-manage-lots"
                  >
                    管理批次
                  </Button>
                </div>
              ) : undefined
            }
          />

          <CardSection title="编码与标签" testId="item-labels-section" density="compact">
            {isDeleted ? (
              <p className="item-labels-blocked" data-testid="item-label-blocked">
                <Icon name="lock" size={13} strokeWidth={2} />
                物品在回收站，恢复后可管理编码与标签。
              </p>
            ) : (
              <LabelStatusRow
                entityType="item"
                entityId={item.id}
                entityName={item.name}
                canWrite={canWrite}
              />
            )}
          </CardSection>

          <CardSection title="借还" testId="item-borrow-section" density="compact">
            <BorrowPanel
              item={item}
              online={online}
              canWrite={canWrite}
              onFeedback={setFeedback}
              embedded
            />
          </CardSection>

          <ItemHistorySection
            events={historyEvents}
            hasMore={history.hasNextPage === true}
            loadingMore={history.isFetchingNextPage}
            onLoadMore={() => void history.fetchNextPage()}
            timeZone={timezone}
          />

          {/*
           * 管理区：模型摘要与操作组都是「设置/写操作入口」，放在展示内容之后。
           * 主媒体槽只展示当前照片/当前模型，模型绑定、颜色、大小、朝向、回退与生成
           * 全部收进「模型管理」Sheet，避免设置控件混进首屏展示。
           */}
          <Stack gap="section" data-testid="item-management">
            <div className="item-model-section" data-testid="item-model-section">
              {/* 模型摘要只读事实 + 「模型管理」唯一入口；编辑控件全部在 ModelEditSheet 内。 */}
              <ItemDetailModelSection
                status={itemModel.status}
                facts={itemModel.facts}
                onManage={itemModel.openManage}
              />
            </div>

            <ItemActionsSection
              item={item}
              canWrite={canWrite}
              online={online}
              deleted={isDeleted}
              onEditFull={() => {
                if (!canMutate || isDeleted) return;
                navigate(`/add?edit=${item.id}`);
              }}
              onMarkInbox={markInbox}
              onSplit={() => {
                if (!canSplitItem || !canMutate) return;
                setSplitCount(1);
                setSplitCountDraft(null);
                setSplitOpen(true);
              }}
              canSplitItem={canSplitItem}
              inbox={placement.kind === "inbox"}
            />
          </Stack>

          <ItemDangerSection
            canWrite={canWrite}
            online={online}
            deleted={isDeleted}
            onRequestDelete={requestDelete}
            onRestore={requestRestore}
            restoring={restoreItem.isPending}
          />
        </div>
      </div>

      <LotManageSheet
        open={lotSheetOpen}
        item={item}
        canWrite={canWrite}
        onClose={() => setLotSheetOpen(false)}
        onFeedback={setFeedback}
      />

      <ItemEditSheet
        open={editOpen}
        item={item}
        canWrite={canWrite}
        online={online}
        onClose={() => setEditOpen(false)}
        onSaved={(message) => setFeedback({ tone: "notice", text: message })}
        onConflict={(message) => setFeedback({ tone: "notice", text: message })}
      />

      <ModelEditSheet
        open={itemModel.manageOpen}
        item={item}
        model={itemModel}
        online={online}
        onClose={itemModel.closeManage}
      />

      <MoveItemSheet
        open={moveOpen}
        item={item}
        tree={normalizedTree}
        onClose={() => setMoveOpen(false)}
        onFeedback={(next: MoveItemFeedback) => setFeedback(next)}
        canWrite={canWrite}
        online={online}
        deleted={isDeleted}
        onCreateCabinet={() => {
          setMoveOpen(false);
          navigate("/new-cabinet");
        }}
        onCreateContainer={() => {
          setMoveOpen(false);
          navigate(item.cabinetId ? `/cabinets/${item.cabinetId}` : "/spaces");
        }}
      />

      <Sheet
        open={splitOpen}
        onClose={() => setSplitOpen(false)}
        title="拆分集合"
        subtitle={`共 ${item.quantity} ${item.unit}`}
      >
        <FormField label={`拆出数量（1–${Math.max(1, item.quantity - 1)}）`} htmlFor="item-split-count">
          <span className="field-affix">
            <input
              id="item-split-count"
              className="field-affix__input"
              type="number"
              min={1}
              max={Math.max(1, item.quantity - 1)}
              value={splitCountDraft ?? String(splitCount)}
              onFocus={() => setSplitCountDraft(String(splitCount))}
              onChange={(event) => {
                const next = sanitizeIntegerDraft(event.target.value, false);
                setSplitCountDraft(next);
                const parsed = parseIntegerDraft(next);
                if (parsed !== null && parsed >= 1 && parsed < item.quantity) {
                  setSplitCount(parsed);
                }
              }}
              onBlur={commitSplitCount}
              onKeyDown={(event) => {
                if (event.key === "Enter") commitSplitCount();
              }}
              aria-describedby="item-split-count-unit"
            />
            <span className="field-affix__suffix" id="item-split-count-unit">
              {item.unit}
            </span>
          </span>
        </FormField>
        <div className="item-sheet-actions">
          <ActionBar
            primary={{
              label: "拆出并创建新物品",
              busy: splitItem.isPending,
              busyLabel: "正在拆分…",
              disabled: splitCount < 1 || splitCount >= item.quantity,
              onClick: () =>
                splitItem.mutate(
                  { splitCount, version: item.version },
                  {
                    onSuccess: () => {
                      setSplitOpen(false);
                      setFeedback({ tone: "notice", text: "已拆分并生成新记录" });
                    },
                    onError: reportError,
                  },
                ),
            }}
          />
        </div>
      </Sheet>

      <ConfirmFlow
        open={deleteConfirm.open}
        title="移入回收站？"
        description={`「${item.name}」会移入回收站，30 天内可以恢复。`}
        confirmLabel="移入回收站"
        tone="danger"
        testId="item-delete-confirm"
        portalTarget=".app"
        onConfirm={confirmDeleteAndReload}
        onClose={deleteConfirm.close}
      />

      <ItemContextMenu
        open={menu.position !== null}
        position={menu.position}
        itemName={item.name}
        canWrite={canWrite}
        online={online}
        deleted={isDeleted}
        isFavorite={item.isFavorite}
        hasScene={sceneLink !== null && !isDeleted}
        inbox={placement.kind === "inbox"}
        confirmDelete={menuDeleteConfirm}
        onAction={onMenuAction}
        onConfirmDelete={confirmMenuDelete}
        onCancelDelete={() => setMenuDeleteConfirm(false)}
        onClose={() => {
          setMenuDeleteConfirm(false);
          menu.close();
        }}
      />
    </ScreenScaffold>
  );
}

export default ItemDetailScreen;
