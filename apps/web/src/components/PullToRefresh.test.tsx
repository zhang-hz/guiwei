import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

import {
  IDLE_PULL_STATE,
  PULL_MAX_DISTANCE,
  PULL_THRESHOLD,
  PullToRefresh,
  pullDistanceFor,
  pullHintText,
  pullStateForDelta,
  releasePull,
  runPullRefresh,
} from "./PullToRefresh";

describe("下拉刷新手势纯函数", () => {
  it("静止/上滑不产生下拉距离", () => {
    expect(pullStateForDelta(0)).toEqual(IDLE_PULL_STATE);
    expect(pullStateForDelta(-40)).toEqual(IDLE_PULL_STATE);
    expect(pullDistanceFor(Number.NaN)).toBe(0);
  });

  it("下拉距离带阻尼并在阈值前后切换状态", () => {
    const small = pullStateForDelta(40);
    expect(small.phase).toBe("pulling");
    expect(small.distance).toBeLessThan(40);

    const ready = pullStateForDelta(PULL_THRESHOLD / 0.55);
    expect(ready.phase).toBe("ready");
    expect(ready.distance).toBeGreaterThanOrEqual(PULL_THRESHOLD);
  });

  it("距离上限被裁剪，继续下拉不越界", () => {
    expect(pullDistanceFor(9999)).toBe(PULL_MAX_DISTANCE);
  });

  it("只有 ready 松手才触发刷新", () => {
    expect(releasePull(pullStateForDelta(20)).trigger).toBe(false);
    expect(releasePull(pullStateForDelta(20)).state).toEqual(IDLE_PULL_STATE);

    const ready = releasePull(pullStateForDelta(PULL_THRESHOLD / 0.55));
    expect(ready.trigger).toBe(true);
    expect(ready.state.phase).toBe("refreshing");
  });

  it("文案覆盖下拉/松开/同步中", () => {
    expect(pullHintText("pulling")).toBe("下拉刷新");
    expect(pullHintText("ready")).toBe("松开刷新");
    expect(pullHintText("refreshing")).toBe("正在同步…");
    expect(pullHintText("idle")).toBeNull();
  });
});

describe("下拉刷新组件", () => {
  it("首帧为 idle，内容照常渲染（失败也不会清空旧内容）", () => {
    const html = renderToStaticMarkup(
      <PullToRefresh onRefresh={() => Promise.reject(new Error("offline"))} className="screen">
        <p data-testid="old-content">旧内容</p>
      </PullToRefresh>,
    );
    expect(html).toContain('data-pull-phase="idle"');
    expect(html).toContain('data-testid="pull-refresh-indicator"');
    expect(html).toContain('data-testid="old-content"');
    expect(html).toContain("旧内容");
  });

  it("刷新失败被吞掉并返回 false，不向手势调用方抛错", async () => {
    const onRefresh = vi.fn(async () => {
      throw new Error("network");
    });
    await expect(runPullRefresh(onRefresh)).resolves.toBe(false);
    await expect(runPullRefresh(async () => undefined)).resolves.toBe(true);
  });
});
