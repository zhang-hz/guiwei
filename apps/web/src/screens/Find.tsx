/**
 * 找物 `/find`（真实数据版）。
 *
 * 两条检索路径：
 * - AI 找物：`POST /ai/search`，自然语言 → 意图/关键词/命中；成功必须是真实 AI 结果
 *   （`usedAI=true`、`fallback=null`），零命中也是合法结果；
 * - 关键词：`GET /search` 游标分页 + `GET /search/suggest` 建议词。
 *
 * 失败边界（`ai-results-contract.md`）：AI 失败时只显示原因/错误码/requestId/重试；
 * **不自动切换关键词**。「改用关键词搜索」由用户点击后才进入，并持续标注“已退出 AI 能力”；
 * 关键词结果不标记为 AI 结果。
 *
 * 七态：loading / ready（发现页或结果）/ empty / error / offline-readonly /
 * permission-denied / conflict（检索失败后重试提示）。
 *
 * 布局：ScreenScaffold（tab）承担安全区、唯一滚动视口与底部 chrome 留白；
 * 页头固定在安全区之下（手机只留标题行、宽屏再显示 caption 与 AI 徽标），
 * 检索方式与搜索在 FindToolbar 内，命中卡用 FindResultCard 组合共享 ListRow。
 * 页面只负责状态裁决、查询编排与内容列顺序，不再自建 `.screen` 滚动容器或写底部
 * padding 魔数。空态一屏只有一个主行动（检索）、结果区只有一个附加入口（3D 分组末行）。
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import type { SearchHit } from "@guiwei/shared";

import { useSession } from "../app/providers/SessionProvider";
import { PageState } from "../app/states/PageState";
import { PullToRefresh } from "../components/PullToRefresh";
import { SyncIndicator } from "../components/SyncIndicator";
import { CardSection, PageHeader, ScreenScaffold } from "../components/layout";
import { Button } from "../components/ui";
import { usePlatformNavigate } from "../platform/usePlatformNavigate";
import { useOnlineStatus } from "../data/query/use-online-status";
import { AppError } from "../data/http/app-error";
import { can } from "../features/session/model";
import {
  findPageState,
  firstResultDeepLink,
  hitThumb,
  matchReasonLabel,
  safeDeepLink,
  scoreText,
  searchAiBadge,
  searchSuggestions,
  suggestTypeLabel,
} from "../features/search/model";
import { useSearchQuery, useSuggestQuery } from "../features/search/queries";
import {
  AI_KEYWORD_EXIT_NOTICE,
  aiSearchAnswer,
  aiSearchBadge,
  aiSearchFailure,
  aiSearchKeywords,
  aiSearchModeText,
  isRealAiSearch,
  useAiSearchQuery,
  type AiSearchBadge,
} from "../features/ai/search";
import {
  FindAiBadge,
  FindAiCard,
  FindHero,
  FindLoading,
  FindNotice,
  FindPermissionNote,
} from "../components/screens/FindPanels";
import { FindResultCard } from "../components/screens/FindResultCard";
import {
  FindSuggestionChips,
  FindToolbar,
  type FindMode,
  type FindSuggestion,
} from "../components/screens/FindToolbar";
import "../styles/find.css";

/** AI 模式下的示例问法：只是输入提示，不是检索结果。 */
const AI_EXAMPLES = ["护照在哪？", "厨房里快过期的东西", "露营用的灯"];

/** 关键词模式建议词为空时的兜底示例（仍可一点即搜，不留空白首屏）。 */
const KEYWORD_EXAMPLE_SUGGESTIONS = ["护照", "充电器", "钥匙", "药品"];

/** 找物页面。 */
export function FindScreen() {
  const navigate = usePlatformNavigate();
  const { session } = useSession();
  const online = useOnlineStatus();
  // 找物页所有成员可读；生成模型是编辑权限操作，viewer 只能查看结果与位置。
  const canWrite = can(session, "editor");
  const [params, setParams] = useSearchParams();
  const initialQuery = params.get("q") ?? "";
  const initialMode: FindMode = params.get("mode") === "ai" ? "ai" : "keyword";
  const [query, setQuery] = useState(initialQuery);
  const [submitted, setSubmitted] = useState(initialQuery);
  const [mode, setMode] = useState<FindMode>(initialMode);
  /** 用户是否主动退出 AI 并选择了关键词；为 true 时持续显示退出标注。 */
  const [exitedAi, setExitedAi] = useState(false);
  // 刷新容器不再是滚动根：离开顶部后禁用手势，避免上滑列表被误判为下拉刷新。
  const [scrolled, setScrolled] = useState(false);

  useEffect(() => {
    if (initialMode !== mode) setMode(initialMode);
    if (initialQuery !== submitted) {
      setQuery(initialQuery);
      setSubmitted(initialQuery);
    }
  }, [initialQuery, initialMode, submitted, mode]);

  const ai = useAiSearchQuery(mode === "ai" ? submitted : "");
  // 只有用户主动选择关键词模式才检索关键词；AI 失败不会自动切过去。
  const aiData = mode === "ai" && ai.data !== undefined && isRealAiSearch(ai.data) ? ai.data : undefined;
  // 缓存中可能存在旧服务端/预览的 200 降级响应：按契约视为错误，不展示为 AI 结果。
  const aiContractViolation =
    mode === "ai" && ai.data !== undefined && aiData === undefined
      ? new AppError({
          code: "AI_UNAVAILABLE",
          status: 503,
          title: "AI 结果无效",
          detail: "AI 找物没有得到有效结果；请重试或改用关键词搜索。",
        })
      : null;
  const aiError = mode === "ai" ? (ai.error ?? aiContractViolation) : null;
  const aiFailure = aiError !== null ? aiSearchFailure(aiError) : null;
  const keywordEnabled = mode === "keyword";
  const results = useSearchQuery(keywordEnabled ? submitted : "");
  const suggestions = useSuggestQuery("");

  const keywordResponse = results.data?.pages[0];
  const keywordHits = useMemo(
    () => results.data?.pages.flatMap((page) => page.items) ?? [],
    [results.data],
  );
  const hits = aiData ? aiData.results : keywordEnabled ? keywordHits : [];
  // 旧内容存在时，后台重取失败不进入整页 loading/error；由 SyncIndicator 细条提示。
  const activeLoading = mode === "ai" ? ai.isPending : results.isPending;
  const activeError =
    mode === "ai"
      ? aiData !== undefined
        ? null
        : aiError
      : results.isError
        ? results.error
        : null;
  const emptySuggestions = aiData?.suggestions ?? (keywordEnabled ? searchSuggestions(keywordResponse) : []);

  const keywordBadge = searchAiBadge(
    keywordResponse?.mode ?? "keyword",
    keywordResponse?.usedAI ?? false,
  );
  const badge: AiSearchBadge =
    mode === "ai"
      ? aiData
        ? aiSearchBadge(aiData)
        : { tone: "plain", text: aiFailure ? "AI 找物未完成" : "AI 找物" }
      : keywordBadge;

  const hasActiveData = mode === "ai" ? aiData !== undefined : results.data !== undefined;

  const pageState = findPageState({
    hasFamily: session === null || session.family !== null,
    submitted,
    online,
    hasActiveData,
    activeLoading,
    activeError: activeError !== null,
    hitCount: hits.length,
  });

  const firstLink = firstResultDeepLink(hits);

  /**
   * 下拉刷新/细条重试的统一入口：只重取当前检索路径与建议词，失败由查询错误态承载，
   * 不在这里切换检索路径、也不清空已渲染的命中卡。
   */
  const refreshPage = useCallback(async () => {
    const tasks: Promise<unknown>[] = [suggestions.refetch()];
    if (mode === "ai") tasks.push(ai.refetch());
    else tasks.push(results.refetch());
    await Promise.allSettled(tasks);
  }, [ai, mode, results, suggestions]);

  const submit = (nextQuery: string) => {
    const next = nextQuery.trim();
    setQuery(next);
    setSubmitted(next);
    const nextParams: Record<string, string> = {};
    if (next) nextParams.q = next;
    if (mode === "ai") nextParams.mode = "ai";
    setParams(nextParams, { replace: true });
  };

  const changeMode = (next: FindMode) => {
    if (next === mode) return;
    // 只有用户主动切换才离开 AI；AI 失败不会调用这里自动切关键词。
    if (next === "keyword" && mode === "ai") setExitedAi(true);
    if (next === "ai") setExitedAi(false);
    setMode(next);
    const nextParams: Record<string, string> = {};
    if (submitted) nextParams.q = submitted;
    if (next === "ai") nextParams.mode = "ai";
    setParams(nextParams, { replace: true });
  };

  const retry = () => {
    if (mode === "ai") void ai.refetch();
    else void results.refetch();
  };

  const openItem = (hit: SearchHit) => navigate(`/items/${hit.itemId}`);
  const locate = (hit: SearchHit) => {
    const link = safeDeepLink(hit);
    if (link) navigate(link);
  };

  const answer = aiData ? aiSearchAnswer(aiData) : null;
  const aiKeywords = aiData ? aiSearchKeywords(aiData) : [];
  const keywordTerms = useMemo(
    () => [...new Set(keywordHits.flatMap((hit) => hit.matchedTerms))].slice(0, 6),
    [keywordHits],
  );
  const keywordSuggestionChips: FindSuggestion[] = useMemo(
    () =>
      (suggestions.data?.suggestions ?? []).map((suggestion, index) => ({
        key: `${suggestion.type}-${suggestion.text}`,
        text: suggestion.text,
        icon: "search",
        typeLabel: suggestTypeLabel(suggestion.type),
        testId: `find-suggest-${index}`,
      })),
    [suggestions.data],
  );

  return (
    <ScreenScaffold
      kind="tab"
      measure="read"
      className="find"
      testId="find-screen"
      onScrolledChange={setScrolled}
      header={
        <PageHeader
          className="find-page-head"
          density="compact"
          caption={mode === "ai" ? "自然语言找物 · AI 理解意图" : "全屋检索 · 名称 / 别名 / 位置"}
          title="找物"
          actions={<FindAiBadge tone={badge.tone} text={badge.text} />}
        />
      }
      toolbar={
        <FindToolbar
          mode={mode}
          onModeChange={changeMode}
          query={query}
          onQueryChange={setQuery}
          onSubmit={() => submit(query)}
          autoFocus={!initialQuery}
          placeholder={mode === "ai" ? "问一句：护照在哪？" : "输入物品名、别名或分类"}
          showRefresh={query.trim().length > 0 && query.trim() !== submitted}
          refreshDisabled={activeLoading || (mode === "ai" ? ai.isFetching : results.isFetching)}
          onScanCode={() => navigate("/scan/code")}
        />
      }
    >
      <PullToRefresh
        className="find-pull"
        data-state={pageState}
        data-mode={mode}
        onRefresh={refreshPage}
        disabled={scrolled}
      >
        <SyncIndicator
          queries={[ai, results]}
          hasContent={hasActiveData}
          onRetry={() => void refreshPage()}
        />

        <div className="find-content">
          {!online && (
            <FindNotice icon="globe" testId="find-offline">
              当前离线：仅显示之前的结果；新的 AI/关键词检索需要联网。
            </FindNotice>
          )}

          {keywordEnabled && exitedAi && (
            <FindNotice icon="search" tone="manual" testId="find-keyword-exit">
              {AI_KEYWORD_EXIT_NOTICE}
            </FindNotice>
          )}

          {pageState === "permission-denied" && (
            <PageState
              state="permission-denied"
              title="当前账号还没有加入家庭"
              description="加入家庭后才能检索家里的物品。"
              actionLabel="回到首页"
              onAction={() => navigate("/")}
            />
          )}

          {pageState === "loading" && (
            <FindLoading>
              {mode === "ai" ? "正在理解这句话并检索…" : "正在检索…"}
              {query.trim() ? `「${query.trim()}」` : ""}
            </FindLoading>
          )}

          {pageState === "error" && mode === "ai" && aiFailure !== null && (
            <div data-testid="find-ai-error">
              <PageState
                state="error"
                error={activeError ?? undefined}
                title="AI 找物没有完成"
                description={`${aiFailure.message}（问题编号 ${aiFailure.code}${
                  aiFailure.requestId !== null ? ` · 请求编号 ${aiFailure.requestId}` : ""
                }）`}
                actionLabel={aiFailure.retryable ? "重试 AI 找物" : undefined}
                onAction={aiFailure.retryable ? retry : undefined}
                secondaryActionLabel="改用关键词搜索"
                onSecondaryAction={() => changeMode("keyword")}
              />
            </div>
          )}

          {pageState === "error" && !(mode === "ai" && aiFailure !== null) && (
            <PageState
              state="error"
              error={activeError ?? undefined}
              title={online ? undefined : "当前离线，且没有可用结果"}
              actionLabel="重试"
              onAction={retry}
            />
          )}

          {submitted.length === 0 && pageState === "ready" && (
            <>
              <FindHero mode={mode} />

              {mode === "ai" ? (
                <FindSuggestionChips
                  items={AI_EXAMPLES.map((example) => ({ key: example, text: example, icon: "sparkle" as const }))}
                  onPick={submit}
                  testId="find-ai-examples"
                />
              ) : keywordSuggestionChips.length > 0 ? (
                <>
                  <FindSuggestionChips
                    items={keywordSuggestionChips}
                    onPick={submit}
                    testId="find-suggestions"
                    scroll={keywordSuggestionChips.length > 4}
                  />
                  {suggestions.isError && (
                    <p className="t-caption t-tertiary" data-testid="find-suggest-error">
                      建议词暂时取不到，仍可直接输入搜索。
                    </p>
                  )}
                </>
              ) : (
                /* 建议词为空/未加载时的兜底：仍给出可点的示例，不留空白首屏。 */
                <FindSuggestionChips
                  items={KEYWORD_EXAMPLE_SUGGESTIONS.map((example) => ({ key: example, text: example }))}
                  onPick={submit}
                  testId="find-suggestions-fallback"
                />
              )}

              {/* 第二块大面积 CTA 降级为文字动作：空态一屏只保留检索这一个主行动。 */}
              <Button variant="link" size="sm" icon="list" testId="find-browse-items" onClick={() => navigate("/items")}>
                浏览全部物品
              </Button>
            </>
          )}

          {submitted.length > 0 && hits.length === 0 && (pageState === "empty" || pageState === "offline-readonly") && (
            <div className="find-empty" data-testid="find-empty">
              <PageState
                state="empty"
                title={pageState === "offline-readonly" ? "离线时还没有结果" : "没有找到这件东西"}
                description={
                  pageState === "offline-readonly"
                    ? "恢复网络后可以重新检索。"
                    : mode === "ai"
                      ? "AI 没有找到匹配物品。换个说法，或改用关键词搜索。"
                      : "换个说法，或直接从下面的建议词继续。"
                }
                actionLabel="添加物品"
                onAction={() => navigate("/add")}
              />
              {emptySuggestions.length > 0 && (
                <FindSuggestionChips
                  items={emptySuggestions.map((suggestion) => ({ key: suggestion, text: suggestion }))}
                  onPick={submit}
                  testId="find-empty-suggestions"
                />
              )}
            </div>
          )}

          {submitted.length > 0 && hits.length > 0 && (
            <>
              {/* AI 理解卡只在真实 AI 结果时渲染；关键词模式用一行事实状态，避免同义标识重复。 */}
              {mode === "ai" && aiData && (
                <FindAiCard
                  badgeTone={badge.tone}
                  heading={aiSearchModeText(aiData.mode)}
                  meta={`意图“${aiData.query.intent}” · 置信度 ${Math.round(aiData.query.confidence * 100)}%`}
                  answer={answer}
                  keywords={aiKeywords}
                  itemCount={hits.length}
                  mode={aiData.mode}
                />
              )}

              {mode === "keyword" && (
                <p className="t-caption t-tertiary find-result-status" data-testid="find-keyword-status">
                  {keywordResponse?.usedAI === true ? "AI 参与排序" : "关键词匹配"} · {hits.length} 件
                  {keywordTerms.length > 0 ? ` · ${keywordTerms.join(" ")}` : ""}
                </p>
              )}

              <CardSection title="命中物品" variant="plain" density="compact">
                <div className="list-group" data-density="compact" data-testid="find-results">
                  {hits.map((hit) => {
                    const link = safeDeepLink(hit);
                    return (
                      <FindResultCard
                        key={hit.itemId}
                        hit={hit}
                        onOpen={() => openItem(hit)}
                        onLocate={link ? () => locate(hit) : null}
                        thumbUrl={hitThumb(hit)}
                        scoreLabel={scoreText(hit.score)}
                        reasonLabel={matchReasonLabel(hit.matchReason)}
                      />
                    );
                  })}
                </div>

                {!canWrite && <FindPermissionNote />}

                {/* 分组末行：进入柜体 3D 的唯一附加入口，用共享文字层级，不与命中卡抢材质。 */}
                {firstLink && (
                  <div className="find-3d-hint">
                    <Button
                      variant="ghost"
                      block
                      icon="cube"
                      testId="find-open-3d"
                      onClick={() => navigate(firstLink)}
                    >
                      在 3D 柜子里打开看看
                    </Button>
                  </div>
                )}

                {mode === "keyword" && results.hasNextPage && (
                  <Button
                    variant="ghost"
                    block
                    onClick={() => void results.fetchNextPage()}
                    disabled={results.isFetchingNextPage}
                    testId="find-load-more"
                  >
                    {results.isFetchingNextPage ? "正在加载…" : "加载更多结果"}
                  </Button>
                )}
              </CardSection>
            </>
          )}
        </div>
      </PullToRefresh>
    </ScreenScaffold>
  );
}
