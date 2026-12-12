/**
 * 物品中心 `/items`：全站浏览全部物品、收藏、低库存、临期、借出中与待归位。
 *
 * 数据流：`GET /items`（服务端筛选/排序/游标分页，与管理台同口径）+ `GET /locations`
 * （位置文案）+ `GET /categories` / `GET /tags`（筛选选项）。筛选状态以 URL 为唯一来源。
 *
 * 七态：loading / ready / empty / error / offline-readonly / permission-denied / conflict。
 * 收藏与借还写入口在物品详情；本页只读浏览，避免列表误触写操作。
 *
 * 边界：不分段做客户端过滤（服务端口径），不在本页做批量；管理入口在「家庭设置/管理台」。
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";

import { useSession } from "../app/providers/SessionProvider";
import { PageState } from "../app/states/PageState";
import { PullToRefresh } from "../components/PullToRefresh";
import { ScreenScaffold } from "../components/layout/ScreenScaffold";
import { Toolbar, ToolbarRow } from "../components/layout/Toolbar";
import { Button, IconButton } from "../components/ui";
import { Chip } from "../components/layout";
import { Icon } from "../lib/icons";
import { usePlatformBack, usePlatformNavigate } from "../platform/usePlatformNavigate";
import { useOnlineStatus } from "../data/query/use-online-status";
import { can } from "../features/session/model";
import { useItemCenterQuery, useLocationTreeQuery } from "../features/item/queries";
import {
  ITEM_CENTER_QUICK_SEGMENTS,
  buildItemCenterSearchParams,
  canCenterGoPrev,
  centerLoadMoreText,
  centerNextPage,
  centerPrevPage,
  clearCenterFilters,
  hasCenterFilters,
  itemsQueryFromCenterState,
  parseItemCenterState,
  centerSortLabel,
  centerSubtitle,
  countCenterFilters,
  setCenterFilters,
  setCenterLimit,
  setCenterSort,
  setCenterSearch,
  setSegment,
  type ItemCenterSegment,
  type ItemCenterState,
} from "../features/item-center/model";
import { ItemCenterEmpty, ItemCenterRow } from "../features/item-center/components/ItemCenterRow";
import { ItemCenterFilterSheet } from "../features/item-center/components/ItemCenterFilterSheet";
import "../features/item/item-lists.css";
import "../features/item-center/item-center.css";

/** 页面状态（与 PageState 七态词汇一致）。 */
type ItemsPageState = "loading" | "ready" | "empty" | "error" | "offline-readonly" | "permission-denied";

/** 物品中心页面。 */
export function ItemsScreen() {
  const goBack = usePlatformBack("/find");
  const navigate = usePlatformNavigate();
  const { session } = useSession();
  const online = useOnlineStatus();
  const canWrite = can(session, "editor");
  const [params, setParams] = useSearchParams();
  const state = useMemo(() => parseItemCenterState(params), [params]);
  const [searchDraft, setSearchDraft] = useState(state.q);
  const [filterOpen, setFilterOpen] = useState(false);
  const sentinelRef = useRef<HTMLDivElement | null>(null);

  const applyState = useCallback(
    (next: ItemCenterState) => {
      setParams(buildItemCenterSearchParams(next), { replace: true });
    },
    [setParams],
  );

  // URL 规范化：非法参数回落默认值后清理地址栏，保证刷新/分享语义稳定。
  useEffect(() => {
    const canonical = buildItemCenterSearchParams(state);
    if (canonical.toString() !== params.toString()) setParams(canonical, { replace: true });
  }, [state, params, setParams]);

  useEffect(() => {
    setSearchDraft(state.q);
  }, [state.q]);

  const query = useMemo(() => itemsQueryFromCenterState(state), [state]);
  const items = useItemCenterQuery(query);
  const tree = useLocationTreeQuery();
  const pages = useMemo(() => items.data?.pages ?? [], [items.data]);
  const rows = useMemo(() => pages.flatMap((page) => page.items), [pages]);
  const total = pages[0]?.total ?? rows.length;
  const lastPage = pages[pages.length - 1];
  const hasMore = lastPage?.hasMore ?? false;
  const nextCursor = lastPage?.nextCursor ?? null;

  const pageState: ItemsPageState = (() => {
    if (session !== null && session.family === null) return "permission-denied";
    if (items.isPending && rows.length === 0) return "loading";
    if (items.isError && rows.length === 0) return "error";
    if (!online && rows.length === 0) return "error";
    if (!online) return "offline-readonly";
    if (rows.length === 0) return "empty";
    return "ready";
  })();

  // 无限滚动：滚动哨兵进入视口时加载下一页（服务端游标）。
  useEffect(() => {
    const node = sentinelRef.current;
    if (!node || !hasMore || items.isFetchingNextPage) return;
    if (typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) void items.fetchNextPage();
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, [hasMore, items]);

  const submitSearch = () => applyState(setCenterSearch(state, searchDraft));
  const changeSegment = (segment: ItemCenterSegment) => applyState(setSegment(state, segment));
  const openItem = (itemId: string) => navigate(`/items/${itemId}`);
  const filtersApplied = hasCenterFilters(state);

  const filterCount = countCenterFilters(state);
  const subtitle = items.data ? centerSubtitle(state.segment, total) : undefined;

  return (
    <ScreenScaffold
      kind="pushed"
      title="全部物品"
      subtitle={subtitle}
      onBack={goBack}
      navRight={
        <Button
          variant="ghost"
          size="sm"
          icon="sliders"
          onClick={() => setFilterOpen(true)}
          ariaLabel={
            filterCount > 0 ? `筛选物品，已启用 ${filterCount} 项` : "筛选物品"
          }
          title="筛选"
          testId="item-center-open-filters"
        >
          筛选{filterCount > 0 ? `（${filterCount}）` : ""}
        </Button>
      }
      toolbar={
        <Toolbar label="物品筛选与分段">
          <ToolbarRow>
            <div className="item-center-search" role="search">
              <Icon name="search" size={16} strokeWidth={1.9} aria-hidden="true" />
              <input
                className="item-center-search__input"
                value={searchDraft}
                maxLength={200}
                placeholder="搜索物品名称、分类或位置"
                aria-label="搜索物品"
                enterKeyHint="search"
                onChange={(event) => setSearchDraft(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") submitSearch();
                }}
                data-testid="item-center-search"
              />
              {searchDraft && (
                <IconButton
                  label="清空搜索"
                  icon="close"
                  size="sm"
                  tone="ghost"
                  onClick={() => {
                    setSearchDraft("");
                    applyState(setCenterSearch(state, ""));
                  }}
                  testId="item-center-search-clear"
                />
              )}
            </div>
          </ToolbarRow>
          <ToolbarRow>
            <div className="item-center-segments" role="group" aria-label="物品快捷分段">
              {ITEM_CENTER_QUICK_SEGMENTS.map((segment) => (
                <Chip
                  key={segment.value}
                  tone={state.segment === segment.value ? "tinted" : "plain"}
                  active={state.segment === segment.value}
                  onClick={() => changeSegment(segment.value)}
                  testId={`item-center-segment-${segment.value}`}
                >
                  {segment.label}
                </Chip>
              ))}
            </div>
          </ToolbarRow>
          {filtersApplied && (
            <ToolbarRow>
              <div className="item-center-active-filters" data-testid="item-center-active-filters">
                <span className="item-center-active-filters__count">已启用筛选</span>
                <Chip tone="tinted" onClick={() => applyState(clearCenterFilters(state))} testId="item-center-clear-filters">
                  清除筛选 ×
                </Chip>
              </div>
            </ToolbarRow>
          )}
        </Toolbar>
      }
      state={
        pageState === "permission-denied" ? (
          <PageState
            state="permission-denied"
            title="当前账号还没有加入家庭"
            description="加入家庭后才能浏览家里的物品。"
            actionLabel="回到首页"
            onAction={() => navigate("/")}
          />
        ) : pageState === "error" ? (
          <PageState
            state="error"
            error={items.error}
            title={online ? "物品没有加载出来" : "当前离线，且没有缓存"}
            actionLabel="重试"
            onAction={() => void items.refetch()}
          />
        ) : pageState === "loading" ? (
          <PageState state="loading" silent />
        ) : null
      }
    >
      <PullToRefresh
        className="item-center-pull"
        onRefresh={async () => {
          await items.refetch();
        }}
      >
        {!online && (
          <p className="item-center-offline" role="status" data-testid="item-center-offline">
            离线 · 只读：已加载的物品仍可查看；筛选需要联网后才会更新。
          </p>
        )}

        {/* 内容头只展示当前排序值；数量已在导航副标题，不在内容头重复。
            排序本身在「筛选」Sheet 内修改。 */}
        <p className="item-center-sort-note" data-testid="item-center-sort-note">
          <Icon name="chevronDown" size={13} strokeWidth={2} />
          按{centerSortLabel(state.sort)}
        </p>

        {pageState === "empty" ? (
          <ItemCenterEmpty
            filtersActive={filtersApplied}
            onClearFilters={() => applyState(clearCenterFilters(state))}
            onAdd={() => navigate("/add")}
            canAdd={canWrite}
          />
        ) : (
          <>
            <div className="item-center-list list-group" data-testid="item-center-list">
              {rows.map((item) => (
                <ItemCenterRow
                  key={item.id}
                  item={item}
                  tree={tree.data}
                  onOpen={() => openItem(item.id)}
                />
              ))}
            </div>

            {items.isError && rows.length > 0 && (
              <div className="item-center-inline-error" role="alert">
                <span>加载更多没有完成，请重试。</span>
                <Button variant="ghost" size="sm" onClick={() => void items.refetch()}>
                  重新加载
                </Button>
              </div>
            )}

            <div ref={sentinelRef} className="item-center-sentinel" aria-hidden="true" />

            {items.isFetchingNextPage && (
              <p className="item-center-loading-more" role="status">
                正在加载更多…
              </p>
            )}

            {hasMore && !items.isFetchingNextPage && (
              <div className="item-center-more">
                <Button
                  variant="secondary"
                  block
                  onClick={() => applyState(centerNextPage(state, nextCursor))}
                  testId="item-center-load-more"
                >
                  {centerLoadMoreText(total, rows.length)}
                </Button>
              </div>
            )}

            {(canCenterGoPrev(state) || hasMore) && (
              <div className="item-center-pager" data-testid="item-center-pager">
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={!canCenterGoPrev(state)}
                  onClick={() => applyState(centerPrevPage(state))}
                  testId="item-center-page-prev"
                >
                  上一页
                </Button>
                <span className="item-center-pager__info">{subtitle ?? ""}</span>
              </div>
            )}
          </>
        )}
      </PullToRefresh>

      <ItemCenterFilterSheet
        open={filterOpen}
        state={state}
        tree={tree.data}
        onClose={() => setFilterOpen(false)}
        onFiltersChange={(patch) => applyState(setCenterFilters(state, patch))}
        onSortChange={(sort) => applyState(setCenterSort(state, sort))}
        onLimitChange={(limit) => applyState(setCenterLimit(state, limit))}
        onClear={() => applyState(clearCenterFilters(state))}
      />
    </ScreenScaffold>
  );
}

/** 默认导出：路由元素表按默认/具名导入；此页同时提供具名导出便于测试。 */
export default ItemsScreen;
