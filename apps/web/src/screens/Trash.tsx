/**
 * 回收站 `/trash`（真实数据版）。
 *
 * 数据流：`GET /items?trash=1`、`GET /cabinets?trash=1`、`GET /containers?trash=1`
 * （物品游标分页，柜子/收纳盒列表）；恢复与彻底删除经 `features/item|trash/mutations`。
 * 权限：路由仅 owner/admin 可进入；页面内再次校验角色，避免会话中途降权后出现半可用界面。
 *
 * 保留策略：软删对象保留 30 天；物品的 `purgeAt` 由服务端给出，柜子/收纳盒按 `deletedAt + 30 天`
 * 在前端推导。剩余 ≤7 天转警示色；已到期项不可恢复、列表隐藏并提示等待服务端自动清理
 * （服务端 task-107 也会过滤到期项，前端逻辑作为契约未就绪时的降级）。
 *
 * 批量：物品/收纳盒可恢复或彻底删除；柜子只恢复（彻底删除为 P1 边界）。彻底删除需二次确认，
 * 批量为输入确认词「删除」，单件为输入记录名称。
 */
import { useEffect, useMemo, useState, type MouseEvent } from "react";
import { useSearchParams } from "react-router-dom";
import type { CabinetDTO, ContainerDTO, ItemSummaryDTO } from "@guiwei/shared";

import { useSession } from "../app/providers/SessionProvider";
import { PageState } from "../app/states/PageState";
import { ScreenScaffold } from "../components/layout/ScreenScaffold";
import { Toolbar } from "../components/layout/Toolbar";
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
import { isAppError } from "../data/http/app-error";
import { usePurgeItemByIdMutation, useRestoreItemByIdMutation } from "../features/item/mutations";
import { useLocationTreeQuery, useTrashItemsQuery } from "../features/item/queries";
import { useRoomsQuery } from "../features/rooms/queries";
import { TrashAssetRow } from "../features/trash/components/TrashAssetRow";
import { TrashBatchConfirm } from "../features/trash/components/TrashBatchConfirm";
import { TrashItemRow } from "../features/trash/components/TrashItemRow";
import { TrashTabs } from "../features/trash/components/TrashTabs";
import {
  cabinetOriginalLocation,
  containerOriginalLocation,
  describeTrashError,
  itemOriginalLocation,
  itemRestoredToInbox,
  matchesConfirmWord,
  parseTrashTab,
  partitionExpired,
  purgeConfirmWord,
  trashRetention,
  trashTabEmptyCopy,
  type TrashTab,
} from "../features/trash/model";
import {
  useBatchPurgeTrashMutation,
  useBatchRestoreTrashMutation,
  type TrashResourceKind,
} from "../features/trash/mutations";
import { useTrashCabinetsQuery, useTrashContainersQuery } from "../features/trash/queries";
import { can } from "../features/session/model";
import "../features/item/item-lists.css";
import "../features/trash/trash.css";
import listsStyles from "../components/screens/ItemLists.module.css";
import trashStyles from "../components/screens/TrashScreen.module.css";

/** 页面状态：与 PageState 七态词汇一致。 */
type TrashPageState =
  | "loading"
  | "ready"
  | "empty"
  | "error"
  | "offline-readonly"
  | "permission-denied"
  | "conflict";

type Feedback = { tone: "error" | "notice"; text: string };

/** 批量操作类型。 */
type BatchKind = "restore" | "purge";

/** 最近一次批量操作（用于失败项重试）。 */
interface LastBatch {
  action: BatchKind;
  kind: TrashResourceKind;
  records: { id: string; name: string }[];
}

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

/** 回收站页面。 */
export function TrashScreen() {
  const goBack = usePlatformBack("/");
  const navigate = usePlatformNavigate();
  const { session } = useSession();
  const online = useOnlineStatus();
  const canManage = can(session, "admin");
  const [searchParams, setSearchParams] = useSearchParams();
  const tab = parseTrashTab(searchParams.get("tab"));
  const trash = useTrashItemsQuery();
  const cabinetsQuery = useTrashCabinetsQuery();
  const containersQuery = useTrashContainersQuery();
  const tree = useLocationTreeQuery();
  const rooms = useRoomsQuery();
  const restoreItem = useRestoreItemByIdMutation();
  const purgeItem = usePurgeItemByIdMutation();
  const batchRestore = useBatchRestoreTrashMutation();
  const batchPurge = useBatchPurgeTrashMutation();
  const [now] = useState(() => new Date());
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const [conflict, setConflict] = useState(false);
  const [armed, setArmed] = useState<{ id: string; input: string } | null>(null);
  const [selection, setSelection] = useState<SelectionState>(EMPTY_SELECTION);
  const [batchResults, setBatchResults] = useState<BatchItemResult[] | null>(null);
  const [lastBatch, setLastBatch] = useState<LastBatch | null>(null);
  const [batchPurgeOpen, setBatchPurgeOpen] = useState(false);
  const [batchPurgeInput, setBatchPurgeInput] = useState("");

  const items = useMemo(
    () => trash.data?.pages.flatMap((page) => page.items) ?? [],
    [trash.data],
  );
  const itemPartition = useMemo(() => partitionExpired(items, now), [items, now]);
  const cabinetPartition = useMemo(
    () => partitionExpired(cabinetsQuery.data?.items ?? [], now),
    [cabinetsQuery.data, now],
  );
  const containerPartition = useMemo(
    () => partitionExpired(containersQuery.data?.items ?? [], now),
    [containersQuery.data, now],
  );
  const visibleItems = itemPartition.visible;
  const visibleCabinets = cabinetPartition.visible;
  const visibleContainers = containerPartition.visible;

  const activeIds = useMemo(() => {
    if (tab === "items") return visibleItems.map((item) => item.id);
    if (tab === "cabinets") return visibleCabinets.map((cabinet) => cabinet.id);
    return visibleContainers.map((container) => container.id);
  }, [tab, visibleItems, visibleCabinets, visibleContainers]);

  useEffect(() => {
    setSelection((previous) => pruneSelection(previous, activeIds));
  }, [activeIds]);

  useEffect(() => {
    setSelection(EMPTY_SELECTION);
    setBatchPurgeOpen(false);
    setArmed(null);
    setBatchResults(null);
    setLastBatch(null);
  }, [tab]);

  const activeQuery = tab === "items" ? trash : tab === "cabinets" ? cabinetsQuery : containersQuery;
  const activeCount =
    tab === "items" ? visibleItems.length : tab === "cabinets" ? visibleCabinets.length : visibleContainers.length;
  const expiredCount =
    tab === "items"
      ? itemPartition.expired.length
      : tab === "cabinets"
        ? cabinetPartition.expired.length
        : containerPartition.expired.length;
  const roomNames = useMemo(() => {
    const map = new Map<string, string>();
    for (const room of rooms.data?.items ?? []) map.set(room.id, room.name);
    return map;
  }, [rooms.data]);

  const pageState: TrashPageState = (() => {
    if (conflict) return "conflict";
    if (session !== null && (!session.family || !canManage)) return "permission-denied";
    if (activeQuery.isPending && activeCount === 0) return "loading";
    if (activeQuery.isError && activeCount === 0) return "error";
    if (!online && activeCount === 0) return "error";
    if (!online) return "offline-readonly";
    if (activeCount === 0) return "empty";
    return "ready";
  })();

  const longPress = useLongPressList((id) => setSelection(beginSelection(id)));

  const setTab = (next: TrashTab) => {
    setSearchParams(next === "items" ? {} : { tab: next }, { replace: true });
  };

  const onWriteError = (error: unknown, action: "restore" | "purge") => {
    setFeedback({ tone: "error", text: describeTrashError(error, action) });
    if (isAppError(error) && error.status === 409) {
      setConflict(true);
      void activeQuery.refetch();
    }
  };

  const restoreOne = (item: ItemSummaryDTO) => {
    setFeedback(null);
    restoreItem.mutate(
      { itemId: item.id },
      {
        onSuccess: (response) => {
          setFeedback({
            tone: "notice",
            text: itemRestoredToInbox(response.item)
              ? `原位置已不存在，已把「${item.name}」放入待归位。`
              : `已恢复「${item.name}」。`,
          });
          setConflict(false);
        },
        onError: (error) => onWriteError(error, "restore"),
      },
    );
  };

  const purgeOne = (item: ItemSummaryDTO) => {
    setFeedback(null);
    purgeItem.mutate(
      { itemId: item.id },
      {
        onSuccess: () => {
          setArmed(null);
          setFeedback({ tone: "notice", text: `已彻底删除「${item.name}」。` });
          setConflict(false);
        },
        onError: (error) => onWriteError(error, "purge"),
      },
    );
  };

  const restoreCabinetOne = (cabinet: CabinetDTO) => {
    setFeedback(null);
    batchRestore.mutate(
      { kind: "cabinet", records: [{ id: cabinet.id, name: cabinet.name }] },
      {
        onSuccess: (results) => {
          const result = results[0];
          setFeedback(
            result?.status === "error"
              ? { tone: "error", text: result.message ?? "恢复柜子失败，请稍后重试。" }
              : { tone: "notice", text: `已恢复柜子「${cabinet.name}」。` },
          );
        },
        onError: (error) => onWriteError(error, "restore"),
      },
    );
  };

  const restoreContainerOne = (container: ContainerDTO) => {
    setFeedback(null);
    batchRestore.mutate(
      { kind: "container", records: [{ id: container.id, name: container.name }] },
      {
        onSuccess: (results) => {
          const result = results[0];
          if (result?.status === "error") {
            setFeedback({ tone: "error", text: result.message ?? "恢复收纳盒失败，请稍后重试。" });
            return;
          }
          setFeedback({
            tone: "notice",
            text:
              result?.status === "inbox"
                ? `原位置已不存在，已把收纳盒「${container.name}」放入待归位。`
                : `已恢复收纳盒「${container.name}」。`,
          });
        },
        onError: (error) => onWriteError(error, "restore"),
      },
    );
  };

  const purgeContainerOne = (container: ContainerDTO) => {
    setFeedback(null);
    batchPurge.mutate(
      { kind: "container", records: [{ id: container.id, name: container.name }] },
      {
        onSuccess: (results) => {
          const result = results[0];
          if (result?.status === "error") {
            setFeedback({ tone: "error", text: result.message ?? "彻底删除失败，请稍后重试。" });
            return;
          }
          setArmed(null);
          setFeedback({ tone: "notice", text: `已彻底删除收纳盒「${container.name}」。` });
        },
        onError: (error) => onWriteError(error, "purge"),
      },
    );
  };

  const batchRecords = (): { id: string; name: string }[] => {
    if (tab === "items") {
      return visibleItems
        .filter((item) => selection.ids.includes(item.id))
        .map((item) => ({ id: item.id, name: item.name }));
    }
    if (tab === "cabinets") {
      return visibleCabinets
        .filter((cabinet) => selection.ids.includes(cabinet.id))
        .map((cabinet) => ({ id: cabinet.id, name: cabinet.name }));
    }
    return visibleContainers
      .filter((container) => selection.ids.includes(container.id))
      .map((container) => ({ id: container.id, name: container.name }));
  };

  const kindForTab: TrashResourceKind =
    tab === "items" ? "item" : tab === "cabinets" ? "cabinet" : "container";

  const runBatch = (action: BatchKind, records: { id: string; name: string }[]) => {
    if (records.length === 0) return;
    setFeedback(null);
    setConflict(false);
    setBatchPurgeOpen(false);
    setBatchPurgeInput("");
    setLastBatch({ action, kind: kindForTab, records });
    const mutation = action === "restore" ? batchRestore : batchPurge;
    mutation.mutate(
      { kind: kindForTab, records },
      {
        onSuccess: (results) => {
          setBatchResults((previous) => (previous ? mergeBatchResults(previous, results) : results));
          const failedIds = failedResults(results).map((result) => result.id);
          setSelection(
            failedIds.length > 0
              ? { active: true, ids: failedIds, anchorId: failedIds[0] ?? null }
              : EMPTY_SELECTION,
          );
        },
        onError: (error) =>
          setFeedback({ tone: "error", text: describeTrashError(error, action) }),
      },
    );
  };

  const openBatchRestore = () => runBatch("restore", batchRecords());

  const openBatchPurge = () => {
    if (tab === "cabinets") return;
    setBatchPurgeInput("");
    setBatchPurgeOpen(true);
  };

  const confirmBatchPurge = () => {
    if (!matchesConfirmWord(batchPurgeInput, purgeConfirmWord("", true))) return;
    runBatch("purge", batchRecords());
  };

  const retryFailed = () => {
    if (!lastBatch || !batchResults) return;
    const failedIds = failedResults(batchResults).map((result) => result.id);
    const records = lastBatch.records.filter((record) => failedIds.includes(record.id));
    if (records.length === 0) {
      setFeedback({ tone: "error", text: "失败项已不在当前列表，请重新加载后再试。" });
      return;
    }
    runBatch(lastBatch.action, records);
  };

  const onRowClick = (event: MouseEvent<HTMLDivElement>, id: string) => {
    const target = event.target as HTMLElement;
    // 行内操作、确认输入与标签不参与多选，避免在填写确认词时误切换选择。
    if (target.closest("button, input, textarea, select, label")) return;
    if (longPress.longPressFired.current) {
      longPress.longPressFired.current = false;
      return;
    }
    if (!selection.active && !event.shiftKey && !event.metaKey && !event.ctrlKey) return;
    setSelection((previous) =>
      resolveSelection(previous, id, activeIds, {
        shift: event.shiftKey,
        additive: event.metaKey || event.ctrlKey,
      }),
    );
  };

  const toggleRow = (id: string, event: MouseEvent<HTMLButtonElement>) => {
    event.stopPropagation();
    setSelection((previous) =>
      event.shiftKey
        ? resolveSelection(previous, id, activeIds, { shift: true })
        : toggleSelection(previous, id),
    );
  };

  const count = selectionCount(selection);
  const pending = batchRestore.isPending || batchPurge.isPending;
  const emptyCopy = trashTabEmptyCopy(tab);
  const listHandlers = longPress.handlers;

  return (
    <ScreenScaffold
      kind="pushed"
      className="trash-screen"
      title="回收站"
      subtitle={activeCount > 0 ? `${activeCount} 项` : undefined}
      onBack={goBack}
      navRight={
        <button
          type="button"
          className="trash-select-mode tap-target"
          aria-pressed={selection.active}
          onClick={() => setSelection((previous) => (previous.active ? exitSelection() : enterSelectionMode()))}
          disabled={!canManage || activeCount === 0}
          data-testid="trash-select-mode"
        >
          {selection.active ? "取消" : "选择"}
        </button>
      }
      toolbar={
        <Toolbar label="回收站资源类型">
          <TrashTabs
            active={tab}
            counts={{
              items: trash.data ? visibleItems.length : null,
              cabinets: cabinetsQuery.data ? visibleCabinets.length : null,
              containers: containersQuery.data ? visibleContainers.length : null,
            }}
            onChange={setTab}
          />
        </Toolbar>
      }
      actionBar={
        count > 0 ? (
          <BatchActionBar
            count={count}
            primaryLabel="恢复"
            onPrimary={openBatchRestore}
            primaryDisabled={pending}
            secondary={
              tab === "cabinets"
                ? undefined
                : { label: "彻底删除", onClick: openBatchPurge, danger: true }
            }
            onCancel={() => setSelection(exitSelection())}
            testIdPrefix="trash"
          />
        ) : null
      }
      testId="trash-scaffold"
    >
      <div
        className="trash-page"
        data-testid="trash-screen"
        data-state={pageState}
        data-tab={tab}
        data-selecting={selection.active}
      >
        <header className="item-lists-head">
          <p className="page-head__caption">删除的物品、柜子与收纳盒保留 30 天，期间可以恢复</p>
        </header>

        <div className={`${listsStyles.banner} item-lists-banner ${listsStyles.bannerWarning}`} data-testid="trash-retention-note">
          <Icon name="shield" size={14} strokeWidth={2} />
          <span>回收站保留 30 天。到期后自动彻底删除；柜子仅支持恢复。</span>
        </div>

      {!online && (
        <div className={`${listsStyles.banner} item-lists-banner`} role="status" data-testid="trash-offline">
          <Icon name="globe" size={14} strokeWidth={2} />
          当前离线：显示之前加载的回收站内容。
        </div>
      )}

      {feedback && (
        <div
          className={`inline-feedback inline-feedback--${feedback.tone}`}
          role="status"
          data-testid="trash-feedback"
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
                void activeQuery.refetch();
              }}
              data-testid="trash-reload"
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
          testIdPrefix="trash"
        />
      )}

      {expiredCount > 0 && (
        <div className={`${trashStyles.expiredNote} trash-expired-note`} data-testid="trash-expired-note">
          有 {expiredCount} 项已到期、不可恢复，正在等待自动清理，因此不再显示。
        </div>
      )}

      {pageState === "loading" && (
        <PageState state="loading" silent />
      )}

      {pageState === "error" && (
        <PageState
          state="error"
          error={activeQuery.error ?? undefined}
          title={online ? undefined : "当前离线，且没有可用内容"}
          actionLabel="重试"
          onAction={() => void activeQuery.refetch()}
        />
      )}

      {pageState === "empty" && (
        <PageState
          state="empty"
          title={emptyCopy.title}
          description={emptyCopy.description}
          actionLabel="去物品列表"
          onAction={() => navigate("/spaces")}
        />
      )}

      {pageState === "permission-denied" && (
        <PageState
          state="permission-denied"
          requiredPermission="admin"
          title="只有家庭管理员可以查看回收站"
          description="需要家庭所有者或管理员权限；可以让家庭管理员调整权限。"
          actionLabel="回到首页"
          onAction={goBack}
        />
      )}

      {pageState !== "loading" && pageState !== "error" && pageState !== "empty" && (
        <div className="item-lists-body">
          {tab === "items" && (
            <div className="list-group" data-density="compact" data-testid="trash-list" {...listHandlers}>
              {visibleItems.map((item) => (
                <TrashItemRow
                  key={item.id}
                  item={item}
                  retention={trashRetention(item.deletedAt, item.purgeAt, now)}
                  original={itemOriginalLocation(item, tree.data)}
                  selected={selection.ids.includes(item.id)}
                  disabled={!canManage}
                  armed={armed?.id === item.id}
                  armedInput={armed?.id === item.id ? armed.input : ""}
                  pending={restoreItem.isPending || purgeItem.isPending}
                  onToggle={(event) => toggleRow(item.id, event)}
                  onRowClick={(event) => onRowClick(event, item.id)}
                  onRestore={() => restoreOne(item)}
                  onArmPurge={() => setArmed({ id: item.id, input: "" })}
                  onCancelPurge={() => setArmed(null)}
                  onPurgeInput={(value) => setArmed({ id: item.id, input: value })}
                  onConfirmPurge={() => purgeOne(item)}
                />
              ))}
            </div>
          )}
          {tab === "cabinets" && (
            <div className="list-group" data-density="compact" data-testid="trash-cabinet-list" {...listHandlers}>
              {visibleCabinets.map((cabinet) => (
                <TrashAssetRow
                  key={cabinet.id}
                  kind="cabinet"
                  record={cabinet}
                  retention={trashRetention(cabinet.deletedAt, undefined, now)}
                  original={cabinetOriginalLocation(cabinet, roomNames)}
                  selected={selection.ids.includes(cabinet.id)}
                  disabled={!canManage}
                  armed={false}
                  armedInput=""
                  pending={batchRestore.isPending}
                  onToggle={(event) => toggleRow(cabinet.id, event)}
                  onRowClick={(event) => onRowClick(event, cabinet.id)}
                  onRestore={() => restoreCabinetOne(cabinet)}
                  onArmPurge={() => undefined}
                  onCancelPurge={() => setArmed(null)}
                  onPurgeInput={() => undefined}
                  onConfirmPurge={() => undefined}
                />
              ))}
            </div>
          )}
          {tab === "containers" && (
            <div className="list-group" data-density="compact" data-testid="trash-container-list" {...listHandlers}>
              {visibleContainers.map((container) => (
                <TrashAssetRow
                  key={container.id}
                  kind="container"
                  record={container}
                  retention={trashRetention(container.deletedAt, undefined, now)}
                  original={containerOriginalLocation(container)}
                  selected={selection.ids.includes(container.id)}
                  disabled={!canManage}
                  armed={armed?.id === container.id}
                  armedInput={armed?.id === container.id ? armed.input : ""}
                  pending={batchPurge.isPending}
                  onToggle={(event) => toggleRow(container.id, event)}
                  onRowClick={(event) => onRowClick(event, container.id)}
                  onRestore={() => restoreContainerOne(container)}
                  onArmPurge={() => setArmed({ id: container.id, input: "" })}
                  onCancelPurge={() => setArmed(null)}
                  onPurgeInput={(value) => setArmed({ id: container.id, input: value })}
                  onConfirmPurge={() => purgeContainerOne(container)}
                />
              ))}
            </div>
          )}

          {tab === "items" && trash.hasNextPage && (
            <button
              type="button"
              className="btn btn--ghost btn--block"
              onClick={() => void trash.fetchNextPage()}
              disabled={trash.isFetchingNextPage}
              data-testid="trash-load-more"
            >
              {trash.isFetchingNextPage ? "正在加载…" : "加载更多"}
            </button>
          )}

          {batchPurgeOpen && (
            <TrashBatchConfirm
              count={count}
              input={batchPurgeInput}
              onInput={setBatchPurgeInput}
              onConfirm={confirmBatchPurge}
              onCancel={() => {
                setBatchPurgeOpen(false);
                setBatchPurgeInput("");
              }}
              pending={pending}
            />
          )}
        </div>
      )}
      </div>
    </ScreenScaffold>
  );
}
