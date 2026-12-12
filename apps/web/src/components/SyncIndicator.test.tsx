import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

import { SyncIndicator, syncIndicatorView } from "./SyncIndicator";

/** 查询状态夹具。 */
function query(overrides: Partial<{ isFetching: boolean; isError: boolean }> = {}) {
  return { isFetching: false, isError: false, ...overrides };
}

describe("同步细条显隐", () => {
  it("首次加载（无内容）不显示，避免和骨架叠加", () => {
    expect(syncIndicatorView([query({ isFetching: true })], false)).toEqual({
      visible: false,
      tone: null,
      label: "",
    });
  });

  it("窗口聚焦/手动刷新触发重取时显示「同步中…」", () => {
    expect(syncIndicatorView([query({ isFetching: true })], true)).toEqual({
      visible: true,
      tone: "syncing",
      label: "同步中…",
    });
  });

  it("成功后隐藏", () => {
    expect(syncIndicatorView([query()], true).visible).toBe(false);
  });

  it("失败且已有旧内容时显示「同步失败」", () => {
    expect(syncIndicatorView([query({ isError: true })], true)).toEqual({
      visible: true,
      tone: "failed",
      label: "同步失败",
    });
  });
});

describe("同步细条组件", () => {
  it("同步中：非阻塞细条 + status 语义，不显示重试", () => {
    const html = renderToStaticMarkup(
      <SyncIndicator queries={[query({ isFetching: true })]} hasContent onRetry={() => undefined} />,
    );
    expect(html).toContain('data-testid="sync-indicator"');
    expect(html).toContain('data-tone="syncing"');
    expect(html).toContain("同步中…");
    expect(html).toContain('role="status"');
    expect(html).not.toContain('data-testid="sync-indicator-retry"');
  });

  it("失败：保留细条并提供重试按钮", () => {
    const onRetry = vi.fn();
    const html = renderToStaticMarkup(
      <SyncIndicator queries={[query({ isError: true })]} hasContent onRetry={onRetry} />,
    );
    expect(html).toContain('data-tone="failed"');
    expect(html).toContain("同步失败");
    expect(html).toContain('data-testid="sync-indicator-retry"');
  });

  it("空闲时不渲染任何节点", () => {
    const html = renderToStaticMarkup(
      <SyncIndicator queries={[query()]} hasContent onRetry={() => undefined} />,
    );
    expect(html).toBe("");
  });
});
