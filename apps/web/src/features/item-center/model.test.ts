/**
 * 物品中心纯逻辑测试：URL 状态往返、分段 → 服务端筛选映射、游标栈与门槛。
 *
 * 重点守边界：分段是客户端概念，服务端只收布尔参数；非法 id/状态回落默认；
 * 任何筛选变化都清空游标栈，避免旧游标与新筛选错配。
 */
import { describe, expect, it } from "vitest";

import {
  buildItemCenterSearchParams,
  canCenterGoPrev,
  centerLoadMoreText,
  centerNextPage,
  centerPrevPage,
  centerSortLabel,
  centerSubtitle,
  clearCenterFilters,
  countCenterFilters,
  defaultItemCenterState,
  hasCenterFilters,
  isIdLike,
  itemsQueryFromCenterState,
  parseItemCenterState,
  segmentHint,
  setCenterFilters,
  setCenterLimit,
  setCenterSearch,
  setCenterSort,
  setSegment,
} from "./model";

const UUID = "123e4567-e89b-42d3-a456-426614174000";

/** 便捷：从查询串解析状态。 */
function parse(query: string) {
  return parseItemCenterState(new URLSearchParams(query));
}

describe("物品中心 URL 状态", () => {
  it("空参数返回默认状态", () => {
    expect(parse("")).toEqual(defaultItemCenterState());
  });

  it("合法参数解析：分段/关键词/筛选/排序/每页", () => {
    const state = parse(
      `view=favorite&q=护照&room=${UUID}&category=${UUID}&tag=${UUID}&status=lent&sort=name&limit=40`,
    );
    expect(state).toMatchObject({
      segment: "favorite",
      q: "护照",
      roomId: UUID,
      categoryId: UUID,
      tagId: UUID,
      status: "lent",
      sort: "name",
      limit: 40,
    });
  });

  it("旧深链布尔参数映射为分段", () => {
    expect(parse("low=1").segment).toBe("low");
    expect(parse("expiring=1").segment).toBe("expiring");
    expect(parse("borrowed=1").segment).toBe("borrowed");
    expect(parse("inbox=1").segment).toBe("inbox");
  });

  it("非法值回落默认，不改写为错误状态", () => {
    const state = parse("view=unknown&sort=bad&limit=9999&status=bad&room=中文房间");
    expect(state.segment).toBe("all");
    expect(state.sort).toBe("updatedAt");
    expect(state.limit).toBe(20);
    expect(state.status).toBeNull();
    expect(state.roomId).toBeNull();
  });

  it("序列化只写非默认值，并能往返", () => {
    const state = { ...defaultItemCenterState(), segment: "low" as const, q: "药", sort: "name" as const };
    const params = buildItemCenterSearchParams(state);
    expect(params.get("view")).toBe("low");
    expect(params.get("q")).toBe("药");
    expect(params.get("sort")).toBe("name");
    expect(params.get("limit")).toBeNull();
    expect(parseItemCenterState(params)).toEqual({ ...state, cursor: null, prev: [] });
  });

  it("id 形态守卫：UUID 与预览短 id 可用，纯中文文本不可用", () => {
    expect(isIdLike(UUID)).toBe(true);
    expect(isIdLike("cat-fam-outdoor")).toBe(true);
    expect(isIdLike("厨房")).toBe(false);
    expect(isIdLike("")).toBe(false);
  });
});

describe("物品中心 → 服务端查询", () => {
  it("分段映射为对应布尔参数，其余筛选直接透传", () => {
    const base = {
      ...defaultItemCenterState(),
      roomId: UUID,
      status: "lost" as const,
      q: "灯",
    };
    expect(itemsQueryFromCenterState({ ...base, segment: "all" })).toEqual({
      limit: 20,
      sort: "updatedAt",
      q: "灯",
      roomId: UUID,
      status: "lost",
    });
    expect(itemsQueryFromCenterState({ ...base, segment: "favorite" })).toMatchObject({ favorite: true });
    expect(itemsQueryFromCenterState({ ...base, segment: "low" })).toMatchObject({ low: true });
    expect(itemsQueryFromCenterState({ ...base, segment: "expiring" })).toMatchObject({ expiring: true });
    expect(itemsQueryFromCenterState({ ...base, segment: "borrowed" })).toMatchObject({ borrowed: true });
    expect(itemsQueryFromCenterState({ ...base, segment: "inbox" })).toMatchObject({ inbox: true });
  });

  it("筛选判定与清除：保留分段、清空条件与游标", () => {
    const state = {
      ...defaultItemCenterState(),
      segment: "low" as const,
      q: "药",
      tagId: UUID,
      cursor: "cursor-1",
      prev: [""],
    };
    expect(hasCenterFilters(state)).toBe(true);
    const cleared = clearCenterFilters(state);
    expect(cleared).toMatchObject({ segment: "low", q: "", tagId: null, cursor: null, prev: [] });
    expect(hasCenterFilters(cleared)).toBe(false);
  });

  it("切换分段/搜索/筛选/排序/每页都会重置游标栈", () => {
    const base = { ...defaultItemCenterState(), cursor: "c1", prev: [""] };
    for (const next of [
      setSegment(base, "favorite"),
      setCenterSearch(base, "护照"),
      setCenterFilters(base, { categoryId: UUID }),
      setCenterSort(base, "name"),
      setCenterLimit(base, 40),
    ]) {
      expect(next.cursor).toBeNull();
      expect(next.prev).toEqual([]);
    }
  });

  it("游标栈前进/返回可还原第一页", () => {
    const page2 = centerNextPage(defaultItemCenterState(), "c2");
    expect(page2.cursor).toBe("c2");
    const page3 = centerNextPage(page2, "c3");
    expect(page3.prev).toEqual(["", "c2"]);
    const back2 = centerPrevPage(page3);
    expect(back2.cursor).toBe("c2");
    const back1 = centerPrevPage(back2);
    expect(back1.cursor).toBeNull();
    expect(canCenterGoPrev(back1)).toBe(false);
  });

  it("计数与分段说明文案稳定", () => {
    expect(centerSubtitle("all", 12)).toBe("共 12 件");
    expect(centerSubtitle("inbox", 3)).toBe("待归位 · 共 3 件");
    expect(centerLoadMoreText(43, 20)).toBe("加载更多（已加载 20 / 共 43）");
    expect(countCenterFilters(defaultItemCenterState())).toBe(0);
    expect(centerSortLabel("name")).toBe("按名称");
    expect(segmentHint("favorite")).toContain("收藏");
  });
});
