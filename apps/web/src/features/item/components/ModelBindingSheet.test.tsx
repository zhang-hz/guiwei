// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { renderToStaticMarkup } from "react-dom/server";

const { entry, nextEntry, queryMock } = vi.hoisted(() => {
  const baseEntry = {
    id: "model-1",
    name: "预览木盒",
    scope: "system" as "system" | "family",
    coverUrl: null,
    category: "收纳",
    currentRevision: {
      contentDigest:
        "sha256:1111111111111111111111111111111111111111111111111111111111111111",
    },
  };
  return {
    entry: baseEntry,
    nextEntry: {
      ...baseEntry,
      id: "model-2",
      name: "新木盒",
      scope: "family" as "system" | "family",
    },
    queryMock: vi.fn(),
  };
});

vi.mock("../queries", () => ({
  useBindableModelsQuery: queryMock,
}));

import { ModelBindingPanel } from "./ModelBindingSheet";

const noop = () => undefined;

/**
 * 预构造目录查询结果；只在模块初始化时调用，渲染期间复用同一引用。
 *
 * 面板在同一次查询期间按 `query.data` 引用记录上一批候选；每次渲染都返回新对象会让
 * effect 反复 setState。这里模拟 React Query 缓存数据的稳定引用，不制造新对象。
 */
function makeQueryResult(
  items: Array<typeof entry>,
  state: { isLoading?: boolean; isError?: boolean } = {},
) {
  const { isLoading = false, isError = false } = state;
  return {
    data: isLoading ? undefined : { items },
    isLoading,
    isError,
    refetch: vi.fn(),
  };
}

const baseQuery = makeQueryResult([entry]);
const loadingQuery = makeQueryResult([], { isLoading: true });
const emptyQuery = makeQueryResult([]);
const loadedQuery = makeQueryResult([nextEntry]);

beforeEach(() => {
  queryMock.mockReset();
  queryMock.mockReturnValue(baseQuery);
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("模型选择 Sheet 行与文案", () => {
  it("使用用户语言说明，行只保留缩略图/名称/作用域，不展示分类和版本", () => {
    const html = renderToStaticMarkup(
      <ModelBindingPanel
        currentModelId={null}
        currentRevisionDigest={null}
        busy={false}
        online
        error={null}
        onClose={noop}
        onBind={noop}
        onUnbind={noop}
      />,
    );

    expect(html).toContain("选择后，物品详情会显示这个模型的 3D 外观；之后可随时更换。");
    expect(html).toContain("预览木盒");
    expect(html).toContain("系统模型");
    expect(html).not.toContain("当前版本");
    expect(html).not.toContain("收纳");
    expect(html).not.toContain("精确内容");
    expect(html).toContain('type="search"');
    expect(html).toContain('placeholder="搜索名称或简介"');
    expect(html).toContain('data-testid="item-model-binding-search"');
    expect(queryMock).toHaveBeenCalledWith(true, "");
  });

  it("已选行标记不可再点，并支持自定义「不关联模型」动作", () => {
    const html = renderToStaticMarkup(
      <ModelBindingPanel
        currentModelId="model-1"
        currentRevisionDigest={entry.currentRevision.contentDigest}
        busy={false}
        online
        error={null}
        onClose={noop}
        onBind={noop}
        onUnbind={noop}
        selectedLabel="已选择"
        unbindLabel="不关联模型"
        backLabel="取消"
      />,
    );

    expect(html).toContain("已选择");
    expect(html).toContain("不关联模型");
    expect(html).toContain("取消");
    expect(html).toContain("disabled");
  });

  it("点选模型时把 id、当前发布摘要、名称与作用域一起交给父层", () => {
    const onBind = vi.fn();
    render(
      <ModelBindingPanel
        currentModelId={null}
        currentRevisionDigest={null}
        busy={false}
        online
        error={null}
        onClose={noop}
        onBind={onBind}
        onUnbind={noop}
      />,
    );
    fireEvent.click(screen.getByTestId("item-model-binding-model-1"));
    expect(onBind).toHaveBeenCalledWith(
      "model-1",
      entry.currentRevision.contentDigest,
      { name: "预览木盒", scope: "system" },
    );
  });

  it("搜索输入经防抖把关键词交给目录查询，无匹配时显示空态", () => {
    vi.useFakeTimers();
    queryMock.mockImplementation((_enabled: boolean, keyword = "") =>
      keyword === "不存在" ? emptyQuery : baseQuery,
    );
    render(
      <ModelBindingPanel
        currentModelId={null}
        currentRevisionDigest={null}
        busy={false}
        online
        error={null}
        onClose={noop}
        onBind={noop}
        onUnbind={noop}
      />,
    );
    const search = screen.getByLabelText("搜索模型") as HTMLInputElement;
    expect(search.type).toBe("search");
    expect(search.placeholder).toBe("搜索名称或简介");
    expect(screen.getByText("预览木盒")).toBeTruthy();

    fireEvent.change(search, { target: { value: "不" } });
    fireEvent.change(search, { target: { value: "  不存在  " } });
    act(() => {
      vi.advanceTimersByTime(200);
    });
    expect(queryMock).toHaveBeenLastCalledWith(true, "");
    act(() => {
      vi.advanceTimersByTime(100);
    });
    expect(queryMock).toHaveBeenLastCalledWith(true, "不存在");
    // hook mock 每次渲染都会被调用，真正的同关键词去重由查询层/React Query 负责；
    // 这里断言防抖提交后的关键词变化序列，确认中间输入“不”没有进入查询。
    const keywords = Array.from(
      new Set(queryMock.mock.calls.map((call) => call[1] as string)),
    );
    expect(keywords).toEqual(["", "不存在"]);
    expect(screen.getByText("没有匹配的模型")).toBeTruthy();
    expect(
      screen.getByTestId("item-model-binding-search-empty").getAttribute("data-density"),
    ).toBe("compact");
    expect(screen.queryByText("预览木盒")).toBeNull();
    expect(screen.getByTestId("item-model-binding-search")).toBe(search);
  });

  it("初次加载只显示紧凑加载态", () => {
    queryMock.mockReturnValue(loadingQuery);
    render(
      <ModelBindingPanel
        currentModelId={null}
        currentRevisionDigest={null}
        busy={false}
        online
        error={null}
        onClose={noop}
        onBind={noop}
        onUnbind={noop}
      />,
    );
    const loading = document.querySelector('[data-state="loading"]');
    expect(loading).not.toBeNull();
    expect(loading?.getAttribute("data-density")).toBe("compact");
    expect(loading?.getAttribute("data-silent")).toBe("1");
    expect(screen.queryByText("预览木盒")).toBeNull();
  });

  it("后续搜索加载期间保留上一批结果，新结果返回后再切换", () => {
    vi.useFakeTimers();
    const onBind = vi.fn();
    let nextLoaded = false;
    queryMock.mockImplementation((_enabled: boolean, keyword = "") => {
      if (keyword === "木盒") {
        return nextLoaded ? loadedQuery : loadingQuery;
      }
      return baseQuery;
    });
    const { rerender } = render(
      <ModelBindingPanel
        currentModelId={null}
        currentRevisionDigest={null}
        busy={false}
        online
        error={null}
        onClose={noop}
        onBind={onBind}
        onUnbind={noop}
      />,
    );
    const search = screen.getByLabelText("搜索模型");
    fireEvent.change(search, { target: { value: "木盒" } });
    act(() => {
      vi.advanceTimersByTime(250);
    });
    expect(queryMock).toHaveBeenLastCalledWith(true, "木盒");
    expect(screen.getByText("预览木盒")).toBeTruthy();
    expect(document.querySelector('[data-state="loading"]')).toBeNull();

    fireEvent.click(screen.getByTestId("item-model-binding-model-1"));
    expect(onBind).toHaveBeenLastCalledWith(
      "model-1",
      entry.currentRevision.contentDigest,
      { name: "预览木盒", scope: "system" },
    );

    nextLoaded = true;
    rerender(
      <ModelBindingPanel
        currentModelId={null}
        currentRevisionDigest={null}
        busy={false}
        online
        error={null}
        onClose={noop}
        onBind={onBind}
        onUnbind={noop}
      />,
    );
    expect(screen.getByText("新木盒")).toBeTruthy();
    expect(screen.queryByText("预览木盒")).toBeNull();
    fireEvent.click(screen.getByTestId("item-model-binding-model-2"));
    expect(onBind).toHaveBeenLastCalledWith(
      "model-2",
      nextEntry.currentRevision.contentDigest,
      { name: "新木盒", scope: "family" },
    );
  });
});
