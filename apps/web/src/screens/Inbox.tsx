/**
 * 待归位 `/inbox`（真实数据版）。
 *
 * 数据流：`GET /items?inbox=1`（游标分页）+ `GET /locations`（移动目标与位置文案）；
 * 单件与批量归位都经 `features/item|inbox/mutations`（If-Match），成功后按失效矩阵刷新。
 *
 * 七态：loading / ready / empty / error / offline-readonly / permission-denied / conflict。
 * 权限：所有成员可见；写操作需要 editor+，viewer 只读并看到原因。
 *
 * 多选：移动端长按进入，桌面 Shift 范围、⌘/Ctrl 追加；批量结果逐项展示，失败项可重试。
 */
import { useEffect, useMemo, useState, type MouseEvent } from "react";
import type { ItemSummaryDTO } from "@guiwei/shared";

import { useSession } from "../app/providers/SessionProvider";
import { PageState } from "../app/states/PageState";
import { PullToRefresh } from "../components/PullToRefresh";
import { ScreenScaffold } from "../components/layout/ScreenScaffold";
import { Icon } from "../lib/icons";
import { usePlatformBack, usePlatformNavigate } from "../platform/usePlatformNavigate";
import { BatchActionBar } from "../features/batch/components/BatchActionBar";
import { BatchResultPanel } from "../features/batch/components/BatchResultPanel";
import {
  EMPTY_SELECTION,
  beginSelection,
  enterSelectionMode,
  exitSelection,
  failedResults,
  mergeBatchResults,
  pruneSelection,
  resolveSelection,
  selectionCount,
  toggleSelection,
  type BatchItemResult,
  type SelectionState,
} from "../features/batch/model";
import { useLongPressList } from "../features/batch/useLongPressList";
import { BatchMoveSheet } from "../features/inbox/components/BatchMoveSheet";
import { inboxItemsById } from "../features/inbox/model";
import { useBatchMoveInboxItemsMutation } from "../features/inbox/mutations";
import { MoveItemSheet, type MoveItemFeedback } from "../features/item/components/MoveItemSheet";
import { isLowStock, itemQuantityText, describeItemListError } from "../features/item/model";
import { useInboxItemsQuery, useLocationTreeQuery } from "../features/item/queries";
import type { PlacementTarget } from "../features/placement/model";
import { can } from "../features/session/model";
import "../features/item/item-lists.css";
import "../features/inbox/inbox.css";
import listsStyles from "../components/screens/ItemLists.module.css";
import inboxStyles from "../components/screens/InboxScreen.module.css";
import batchStyles from "../components/screens/BatchSelection.module.css";

/** 页面状态：与 PageState 七态词汇一致。 */
type InboxPageState =
  | "loading"
  | "ready"
  | "empty"
  | "error"
  | "offline-readonly"
  | "permission-denied"
  | "conflict";

/** 浏览器在线状态（只用于离线只读提示）。 */
function useOnlineStatus(): boolean {
  const [online, setOnline] = useState(() =>
    typeof navigator === "undefined" ? true : navigator.onLine,
  );
  useEffect(() => {
    const update = () => setOnline(navigator.onLine);
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    return () => {
      window.removeEventListener("online", update);
      window.removeEventListener("offline", update);
    };
  }, []);
  return online;
}

/** 待归位页面。 */
export function InboxScreen() {
  const goBack = usePlatformBack("/");
  const navigate = usePlatformNavigate();
  const { session } = useSession();
  const online = useOnlineStatus();
  const canWrite = can(session, "editor");
  const inbox = useInboxItemsQuery();
  const tree = useLocationTreeQuery();
  const batchMove = useBatchMoveInboxItemsMutation();
  const [target, setTarget] = useState<ItemSummaryDTO | null>(null);
  const [feedback, setFeedback] = useState<MoveItemFeedback | null>(null);
  const [conflict, setConflict] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  const [selection, setSelection] = useState<SelectionState>(EMPTY_SELECTION);
  const [batchSheetOpen, setBatchSheetOpen] = useState(false);
  const [batchResults, setBatchResults] = useState<BatchItemResult[] | null>(null);
  const [lastBatch, setLastBatch] = useState<{ target: PlacementTarget; ids: string[] } | null>(null);

  const items = useMemo(
    () => inbox.data?.pages.flatMap((page) => page.items) ?? [],
    [inbox.data],
  );
  const orderedIds = useMemo(() => items.map((item) => item.id), [items]);
  const longPress = useLongPressList((id) => {
    if (!canWrite) return;
    setSelection(beginSelection(id));
  });

  // 翻页或写后刷新会让行集合变化：裁剪掉已消失的选择，避免范围/计数指向旧行。
  useEffect(() => {
    setSelection((previous) => pruneSelection(previous, orderedIds));
  }, [orderedIds]);

  const pageState: InboxPageState = (() => {
    if (conflict) return "conflict";
    if (session !== null && session.family === null) return "permission-denied";
    if (inbox.isPending && items.length === 0) return "loading";
    if (inbox.isError && items.length === 0) return "error";
    if (!online && items.length === 0) return "error";
    if (!online) return "offline-readonly";
    if (items.length === 0) return "empty";
    return "ready";
  })();

  const refreshPage = () => Promise.all([inbox.refetch(), tree.refetch()]);

  const openMove = (item: ItemSummaryDTO) => {
    if (!canWrite) {
      setFeedback({ tone: "error", text: "你是只读成员，不能移动物品。" });
      return;
    }
    setFeedback(null);
    setTarget(item);
  };

  const onMoveFeedback = (next: MoveItemFeedback) => {
    setFeedback(next);
    if (next.tone === "error") {
      setConflict(true);
      void inbox.refetch();
    } else {
      setConflict(false);
    }
  };

  const applyBatchResults = (results: BatchItemResult[]) => {
    setBatchResults((previous) => (previous ? mergeBatchResults(previous, results) : results));
    const failedIds = failedResults(results).map((result) => result.id);
    setSelection(
      failedIds.length > 0
        ? { active: true, ids: failedIds, anchorId: failedIds[0] ?? null }
        : EMPTY_SELECTION,
    );
  };

  const startBatch = (placement: PlacementTarget, batchItems: readonly ItemSummaryDTO[]) => {
    setBatchSheetOpen(false);
    setFeedback(null);
    setConflict(false);
    setLastBatch({ target: placement, ids: batchItems.map((item) => item.id) });
    batchMove.mutate(
      { items: batchItems, target: placement },
      {
        onSuccess: applyBatchResults,
        onError: (error) =>
          setFeedback({ tone: "error", text: describeItemListError(error, "move") }),
      },
    );
  };

  const openBatch = () => {
    if (!canWrite) {
      setFeedback({ tone: "error", text: "你是只读成员，不能移动物品。" });
      return;
    }
    if (selection.ids.length === 0) return;
    setFeedback(null);
    setBatchSheetOpen(true);
  };

  const onBatchSelect = (placement: PlacementTarget) => {
    const batchItems = inboxItemsById(items, selection.ids);
    if (batchItems.length === 0) {
      setBatchSheetOpen(false);
      setFeedback({ tone: "error", text: "已选物品已不在列表中，请刷新后重试。" });
      return;
    }
    startBatch(placement, batchItems);
  };

  const retryFailed = () => {
    if (!lastBatch || !batchResults) return;
    const failedIds = failedResults(batchResults).map((result) => result.id);
    const retryItems = inboxItemsById(items, failedIds);
    if (retryItems.length === 0) {
      setFeedback({ tone: "error", text: "失败项已不在当前列表，请重新加载后再试。" });
      return;
    }
    setFeedback(null);
    batchMove.mutate(
      { items: retryItems, target: lastBatch.target },
      {
        onSuccess: applyBatchResults,
        onError: (error) =>
          setFeedback({ tone: "error", text: describeItemListError(error, "move") }),
      },
    );
  };

  const onRowClick = (event: MouseEvent<HTMLDivElement>, itemId: string) => {
    if (!canWrite) return;
    const targetElement = event.target as HTMLElement;
    if (targetElement.closest("button, input, textarea, select, label")) return;
    if (longPress.longPressFired.current) {
      longPress.longPressFired.current = false;
      return;
    }
    if (!selection.active && !event.shiftKey && !event.metaKey && !event.ctrlKey) return;
    setSelection((previous) =>
      resolveSelection(previous, itemId, orderedIds, {
        shift: event.shiftKey,
        additive: event.metaKey || event.ctrlKey,
      }),
    );
  };

  const count = selectionCount(selection);

  return (
    <ScreenScaffold
      kind="pushed"
      className="inbox-screen"
      title="待归位"
      subtitle={items.length > 0 ? `${items.length} 件物品等待归位` : undefined}
      onBack={goBack}
      onScrolledChange={setScrolled}
      navRight={
        <button
          type="button"
          className={`${inboxStyles.selectMode} inbox-select-mode tap-target`}
          aria-pressed={selection.active}
          onClick={() => setSelection((previous) => (previous.active ? exitSelection() : enterSelectionMode()))}
          disabled={!canWrite || items.length === 0}
          title={canWrite ? undefined : "只读成员不能移动物品"}
          data-testid="inbox-select-mode"
        >
          {selection.active ? "取消" : "选择"}
        </button>
      }
      actionBar={
        count > 0 ? (
          <BatchActionBar
            count={count}
            primaryLabel="归位到…"
            onPrimary={openBatch}
            primaryDisabled={!canWrite || batchMove.isPending}
            onCancel={() => setSelection(exitSelection())}
            testIdPrefix="inbox"
          />
        ) : null
      }
      testId="inbox-scaffold"
    >
      <div
        className="inbox-page"
        data-testid="inbox-screen"
        data-state={pageState}
        data-selecting={selection.active}
      >
        <PullToRefresh className="inbox-pull" onRefresh={refreshPage} disabled={scrolled}>
          <header className="item-lists-head">
            <p className="page-head__caption">没有格位或收纳盒的物品会集中在这里</p>
          </header>

      {!online && (
        <div className={`${listsStyles.banner} item-lists-banner`} role="status" data-testid="inbox-offline">
          <Icon name="globe" size={14} strokeWidth={2} />
          当前离线：显示之前的待归位物品，恢复网络后可继续移动。
        </div>
      )}

      {feedback && (
        <div
          className={`inline-feedback inline-feedback--${feedback.tone}`}
          role="status"
          data-testid="inbox-feedback"
          data-tone={feedback.tone}
        >
          <Icon name={feedback.tone === "error" ? "shield" : "check"} size={14} strokeWidth={2} />
          <span>{feedback.text}</span>
          {conflict && (
            <button
              type="button"
              className={`${listsStyles.link} item-lists-link`}
              onClick={() => {
                setConflict(false);
                setFeedback(null);
                void inbox.refetch();
              }}
              data-testid="inbox-reload"
            >
              重新加载
            </button>
          )}
        </div>
      )}

      {batchResults && (
        <BatchResultPanel
          results={batchResults}
          onRetry={failedResults(batchResults).length > 0 ? retryFailed : undefined}
          onClose={() => setBatchResults(null)}
          testIdPrefix="inbox"
        />
      )}

      {!canWrite && (
        <p className="permission-notice" data-testid="inbox-permission-notice">
          <Icon name="lock" size={13} strokeWidth={2} />
          你是只读成员，可以查看但不能移动物品。
        </p>
      )}

      {pageState === "loading" && (
        <PageState state="loading" silent />
      )}

      {pageState === "error" && (
        <PageState
          state="error"
          error={inbox.error ?? tree.error ?? undefined}
          title={online ? undefined : "当前离线，且没有可用内容"}
          actionLabel="重试"
          onAction={() => {
            void inbox.refetch();
            void tree.refetch();
          }}
        />
      )}

      {pageState === "empty" && (
        <PageState
          state="empty"
          title="没有待归位物品"
          description="所有物品都有自己的位置了。新录入的物品如果暂不归位，会出现在这里。"
          actionLabel="添加物品"
          onAction={() => navigate("/add")}
        />
      )}

      {pageState === "permission-denied" && (
        <PageState
          state="permission-denied"
          title="当前账号还没有加入家庭"
          description="加入家庭后才能查看待归位物品。"
          actionLabel="回到首页"
          onAction={goBack}
        />
      )}

      {pageState !== "loading" && pageState !== "error" && pageState !== "empty" && (
        <div className="item-lists-body">
          <div className="list-group" data-density="compact" data-testid="inbox-list" {...longPress.handlers}>
            {items.map((item) => {
              const selected = selection.ids.includes(item.id);
              return (
                <div
                  key={item.id}
                  className={`list-row item-list-row ${batchStyles.itemListRow} ${selected ? "is-selected" : ""}`}
                  data-testid={`inbox-row-${item.id}`}
                  data-item-id={item.id}
                  data-selected={selected ? "true" : undefined}
                  onClick={(event) => onRowClick(event, item.id)}
                >
                  <button
                    type="button"
                    role="checkbox"
                    aria-checked={selected}
                    aria-label={`选择 ${item.name}`}
                    className={`${batchStyles.select} batch-select tap-target ${selected ? "is-selected" : ""}`}
                    onClick={(event) => {
                      event.stopPropagation();
                      setSelection((previous) =>
                        event.shiftKey
                          ? resolveSelection(previous, item.id, orderedIds, { shift: true })
                          : toggleSelection(previous, item.id),
                      );
                    }}
                    disabled={!canWrite}
                    data-testid={`inbox-select-${item.id}`}
                  >
                    <Icon name="check" size={13} strokeWidth={2.6} />
                  </button>
                  {item.photos[0]?.thumbUrl ? (
                    <img className={`${listsStyles.rowThumb} item-list-row__thumb`} src={item.photos[0].thumbUrl} alt="" loading="lazy" />
                  ) : (
                    <span className={`${listsStyles.rowThumb} item-list-row__thumb ${listsStyles.rowThumbFallback} item-list-row__thumb--fallback`} aria-hidden="true">
                      <Icon name="box" size={18} strokeWidth={1.8} />
                    </span>
                  )}
                  <span className="list-row__body">
                    <span className="list-row__title" title={item.name}>
                      {item.name}
                    </span>
                    <span
                      className="list-row__caption"
                      title={`${item.categoryPath ?? "未分类"} · ${itemQuantityText(item)}`}
                    >
                      {item.categoryPath ?? "未分类"} · {itemQuantityText(item)}
                    </span>
                    {isLowStock(item) && <span className={`${listsStyles.rowBadge} item-list-row__badge`}>该补货了</span>}
                  </span>
                  <span className="item-list-row__actions">
                    <button
                      type="button"
                      className="item-lists-action"
                      onClick={() => navigate(`/items/${item.id}`)}
                      data-testid={`inbox-open-${item.id}`}
                    >
                      查看
                    </button>
                    <button
                      type="button"
                      className={`item-lists-action ${listsStyles.actionPrimary}`}
                      onClick={() => openMove(item)}
                      disabled={!canWrite}
                      title={canWrite ? undefined : "只读成员不能移动物品"}
                      data-testid={`inbox-move-${item.id}`}
                    >
                      移动
                    </button>
                  </span>
                </div>
              );
            })}
          </div>

          {inbox.hasNextPage && (
            <button
              type="button"
              className="btn btn--ghost btn--block"
              onClick={() => void inbox.fetchNextPage()}
              disabled={inbox.isFetchingNextPage}
              data-testid="inbox-load-more"
            >
              {inbox.isFetchingNextPage ? "正在加载…" : "加载更多"}
            </button>
          )}
        </div>
      )}

      <BatchMoveSheet
        open={batchSheetOpen}
        count={count}
        tree={tree.data}
        onSelect={onBatchSelect}
        onClose={() => setBatchSheetOpen(false)}
        onCreateCabinet={() => {
          setBatchSheetOpen(false);
          navigate("/new-cabinet");
        }}
      />

      <MoveItemSheet
        open={target !== null}
        item={target}
        tree={tree.data}
        onClose={() => setTarget(null)}
        onFeedback={onMoveFeedback}
        onCreateCabinet={() => {
          setTarget(null);
          navigate("/new-cabinet");
        }}
        onCreateContainer={() => {
          setTarget(null);
          navigate("/spaces");
        }}
        canWrite={canWrite}
        online={online}
      />
        </PullToRefresh>
      </div>
    </ScreenScaffold>
  );
}
