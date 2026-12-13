/**
 * 顶部「同步中 / 同步失败」细条。
 *
 * 权威依据：`05-system-flows.md` §2.1、§9.2——窗口聚焦重取或下拉刷新时出现，
 * 不阻塞操作；失败时保留旧内容并给出「同步失败 · 重试」。
 *
 * 与查询库的分工：窗口聚焦重取由 `queryClient` 的 `refetchOnWindowFocus` 触发，
 * 重取状态反映为查询的 `isFetching`；细条只消费状态，不自行发请求、不覆盖内容。
 */
import "../styles/pull-refresh.css";

/** 细条关心的查询状态子集（TanStack Query 结果可直接传入）。 */
export interface SyncQueryState {
  isFetching: boolean;
  isError: boolean;
}

export type SyncTone = "syncing" | "failed";

export interface SyncIndicatorView {
  visible: boolean;
  tone: SyncTone | null;
  label: string;
}

const HIDDEN: SyncIndicatorView = { visible: false, tone: null, label: "" };

/**
 * 细条显隐裁决。
 *
 * @param queries 当前页面依赖的查询。
 * @param hasContent 页面是否已有内容：首次加载的骨架不显示细条，避免两个加载提示叠加。
 */
export function syncIndicatorView(
  queries: readonly SyncQueryState[],
  hasContent: boolean,
): SyncIndicatorView {
  if (!hasContent) return HIDDEN;
  if (queries.some((query) => query.isFetching)) {
    return { visible: true, tone: "syncing", label: "同步中…" };
  }
  if (queries.some((query) => query.isError)) {
    return { visible: true, tone: "failed", label: "同步失败" };
  }
  return HIDDEN;
}

export interface SyncIndicatorProps {
  queries: readonly SyncQueryState[];
  hasContent: boolean;
  onRetry: () => void;
}

/** 顶部非阻塞细条；pointer-events 只对「重试」按钮开放。 */
export function SyncIndicator({ queries, hasContent, onRetry }: SyncIndicatorProps) {
  const view = syncIndicatorView(queries, hasContent);
  if (!view.visible) return null;

  return (
    <div
      className={`sync-indicator sync-indicator--${view.tone ?? "syncing"}`}
      data-testid="sync-indicator"
      data-tone={view.tone}
      role="status"
      aria-live="polite"
    >
      <span className="sync-indicator__glyph" aria-hidden="true" />
      <span className="sync-indicator__label">{view.label}</span>
      {view.tone === "failed" && (
        <button
          type="button"
          className="sync-indicator__retry"
          onClick={onRetry}
          data-testid="sync-indicator-retry"
        >
          重试
        </button>
      )}
    </div>
  );
}
