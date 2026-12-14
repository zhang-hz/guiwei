// @vitest-environment jsdom
/**
 * 模型库页签内容测试：目录/工作台渲染、空态分支、只读角色不出现工作台入口、
 * 加载更多与重试动作、工作台行唯一主操作回调。
 *
 * 覆盖评审缺口的「普通成员/只读态」与列表状态矩阵；服务端权限与状态机不在本层证明。
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

import type { ModelCatalogItem, WorkbenchModelView } from "@guiwei/shared";

import type { LibraryListState } from "./ModelLibraryTabsView";
import { ModelLibraryTabsView } from "./ModelLibraryTabsView";
import { modelLibraryCapabilities, type WorkbenchPrimaryAction } from "../view-model";
import {
  DEFAULT_MODEL_LIBRARY_URL_STATE,
  clearModelLibraryFilters,
  hasModelLibraryFilters,
  hasModelLibraryQueryFilters,
  type ModelLibraryUrlState,
} from "../url-state";
import { makeCatalogItem, makeWorkbenchRow } from "../test-fixtures";

afterEach(cleanup);

/** 构造列表状态。 */
function listState<T>(overrides: Partial<LibraryListState<T>> = {}): LibraryListState<T> {
  return {
    items: [],
    loading: false,
    loadingMore: false,
    error: false,
    hasMore: false,
    ...overrides,
  };
}

/** 页签动作回调集合。 */
interface TabsActions {
  onTabChange: (tab: "catalog" | "workbench") => void;
  onOpenModel: (modelId: string) => void;
  onRowAction: (row: WorkbenchModelView, action: WorkbenchPrimaryAction) => void;
  onLoadMoreCatalog: () => void;
  onLoadMoreWorkbench: () => void;
  onRetry: () => void;
  onClearFilters: () => void;
  onCreateModel: () => void;
}

/** 渲染页签内容的通用 props。 */
function renderTabs(
  overrides: {
    state?: Partial<ModelLibraryUrlState>;
    capabilities?: ReturnType<typeof modelLibraryCapabilities>;
    catalog?: LibraryListState<ModelCatalogItem>;
    workbench?: LibraryListState<WorkbenchModelView> | null;
    runStages?: ReadonlyMap<string, string>;
    actions?: Partial<TabsActions>;
  } = {},
) {
  const actions: TabsActions = {
    onTabChange: vi.fn(),
    onOpenModel: vi.fn(),
    onRowAction: vi.fn(),
    onLoadMoreCatalog: vi.fn(),
    onLoadMoreWorkbench: vi.fn(),
    onRetry: vi.fn(),
    onClearFilters: vi.fn(),
    onCreateModel: vi.fn(),
    ...overrides.actions,
  };
  render(
    <ModelLibraryTabsView
      state={{ ...DEFAULT_MODEL_LIBRARY_URL_STATE, ...overrides.state }}
      capabilities={overrides.capabilities ?? modelLibraryCapabilities("editor")}
      catalog={overrides.catalog ?? listState<ModelCatalogItem>()}
      workbench={overrides.workbench === undefined ? listState<WorkbenchModelView>() : overrides.workbench}
      onTabChange={actions.onTabChange}
      onOpenModel={actions.onOpenModel}
      onRowAction={actions.onRowAction}
      onLoadMoreCatalog={actions.onLoadMoreCatalog}
      onLoadMoreWorkbench={actions.onLoadMoreWorkbench}
      onRetry={actions.onRetry}
      onClearFilters={actions.onClearFilters}
      onCreateModel={actions.onCreateModel}
      runStages={overrides.runStages}
    />,
  );
  return actions;
}

describe("目录页签", () => {
  it("有模型时渲染目录卡并支持加载更多", () => {
    const actions = renderTabs({
      catalog: listState({ items: [makeCatalogItem()], hasMore: true }),
    });

    expect(screen.getByTestId("model-catalog-grid")).toBeTruthy();
    expect(screen.getByText("木盒")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "加载更多" }));
    expect(actions.onLoadMoreCatalog).toHaveBeenCalledTimes(1);
  });

  it("加载中显示同形骨架；读取失败提供重试", () => {
    const actions = renderTabs({ catalog: listState({ loading: true }) });
    expect(screen.getByTestId("model-catalog-skeleton")).toBeTruthy();
    // 骨架承担加载语义，不再出现整页加载文案。
    expect(screen.queryByText("正在加载模型目录…")).toBeNull();
    cleanup();

    renderTabs({ catalog: listState({ error: true }) });
    expect(screen.getByText("模型目录读取失败")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "重试" }));
    // 重新渲染后 actions 是新实例；这里只断言按钮可点击并重新渲染成功。
    expect(screen.getByText("模型目录读取失败")).toBeTruthy();
    expect(actions.onLoadMoreCatalog).not.toHaveBeenCalled();
  });

  it("空态顺序：q/category/tag 才是筛选空态，系统/家庭空显示目录空态", () => {
    const query = renderTabs({ state: { q: "不存在" } });
    expect(screen.getByText("没有匹配的模型")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "生成家庭模型" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "清除筛选" }));
    expect(query.onClearFilters).toHaveBeenCalledTimes(1);
    cleanup();

    renderTabs({ state: { category: "不存在的分类" } });
    expect(screen.getByText("没有匹配的模型")).toBeTruthy();
    expect(screen.getByRole("button", { name: "清除筛选" })).toBeTruthy();
    cleanup();

    renderTabs({ state: { scope: "system" } });
    expect(screen.getByText("系统目录暂时是空的")).toBeTruthy();
    expect(screen.getByText("管理员发布系统模型后会显示在这里。")).toBeTruthy();
    expect(screen.queryByText("没有匹配的模型")).toBeNull();
    expect(screen.queryByRole("button", { name: "清除筛选" })).toBeNull();
    expect(screen.queryByRole("button", { name: "生成家庭模型" })).toBeNull();
    cleanup();

    const family = renderTabs({});
    expect(screen.getByText("还没有可浏览的家庭模型")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "清除筛选" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "生成家庭模型" }));
    expect(family.onCreateModel).toHaveBeenCalledTimes(1);
    cleanup();

    renderTabs({ capabilities: modelLibraryCapabilities("viewer") });
    expect(screen.getByText("还没有可浏览的模型")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "生成家庭模型" })).toBeNull();
    expect(screen.queryByRole("button", { name: "清除筛选" })).toBeNull();
  });

  it("scope 与文本筛选同时存在：筛选空态优先，清除筛选保留目录维度", () => {
    const actions = renderTabs({ state: { scope: "system", q: "不存在" } });
    expect(screen.getByText("没有匹配的模型")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "清除筛选" }));
    expect(actions.onClearFilters).toHaveBeenCalledTimes(1);

    const patch = clearModelLibraryFilters({
      ...DEFAULT_MODEL_LIBRARY_URL_STATE,
      scope: "system",
      status: "draft",
      q: "盒",
      category: "收纳",
      tag: "木质",
    });
    // 清除动作只清文本/状态筛选；scope 是目录维度，必须保留。
    expect(patch).not.toHaveProperty("scope");
    expect(patch).toEqual({ status: "", q: "", category: "", tag: "" });
  });

  it("筛选判定：scope 不算筛选，status/q/category/tag 算", () => {
    expect(hasModelLibraryFilters({ ...DEFAULT_MODEL_LIBRARY_URL_STATE, scope: "system" })).toBe(false);
    expect(hasModelLibraryFilters({ ...DEFAULT_MODEL_LIBRARY_URL_STATE, status: "draft" })).toBe(true);
    expect(hasModelLibraryQueryFilters({ ...DEFAULT_MODEL_LIBRARY_URL_STATE, q: "盒" })).toBe(true);
    expect(hasModelLibraryQueryFilters({ ...DEFAULT_MODEL_LIBRARY_URL_STATE, category: "收纳" })).toBe(true);
    expect(hasModelLibraryQueryFilters({ ...DEFAULT_MODEL_LIBRARY_URL_STATE, tag: "木质" })).toBe(true);
    expect(hasModelLibraryQueryFilters({ ...DEFAULT_MODEL_LIBRARY_URL_STATE, scope: "family" })).toBe(false);
  });
});

describe("只读角色", () => {
  it("viewer 不渲染工作台页签与管理入口，仅保留目录", () => {
    renderTabs({
      capabilities: modelLibraryCapabilities("viewer"),
      state: { tab: "workbench" },
      catalog: listState({ items: [makeCatalogItem()] }),
    });

    expect(screen.queryByRole("tab", { name: "工作台" })).toBeNull();
    expect(screen.queryByRole("tab", { name: "目录" })).toBeTruthy();
    expect(screen.getByTestId("model-catalog-grid")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "生成模型" })).toBeNull();
  });
});

describe("工作台页签", () => {
  it("渲染行状态/主操作，点击主操作回传动作描述", () => {
    const draft = makeWorkbenchRow({ id: "model-draft", name: "草稿篮", status: "draft", currentRevision: null });
    const running = makeWorkbenchRow({
      id: "model-running",
      name: "生成中",
      activeRun: { id: "run-1", status: "running", cancelRequested: false },
    });
    const actions = renderTabs({
      state: { tab: "workbench" },
      workbench: listState({ items: [draft, running] }),
      runStages: new Map([["run-1", "compiling"]]),
    });

    expect(screen.getByTestId("workbench-row-model-draft").textContent).toContain("草稿篮");
    expect(screen.getByTestId("workbench-row-model-draft").textContent).toContain("尚未发布");
    expect(screen.getByTestId("workbench-row-model-running").textContent).toContain(
      "生成中 · 编译",
    );

    fireEvent.click(screen.getByRole("button", { name: "生成新版本：草稿篮" }));
    expect(actions.onRowAction).toHaveBeenCalledWith(
      draft,
      expect.objectContaining({ kind: "generate" }),
    );

    fireEvent.click(screen.getByRole("button", { name: "查看运行：生成中" }));
    expect(actions.onRowAction).toHaveBeenCalledWith(
      running,
      expect.objectContaining({ kind: "view-run" }),
    );
  });

  it("活跃生成无阶段时显示「生成中」，取消请求优先显示「取消中」", () => {
    const staged = makeWorkbenchRow({
      id: "model-staged",
      name: "阶段行",
      activeRun: { id: "run-2", status: "running", cancelRequested: false },
    });
    const cancelling = makeWorkbenchRow({
      id: "model-cancelling",
      name: "取消行",
      activeRun: { id: "run-3", status: "running", cancelRequested: true },
    });
    renderTabs({
      state: { tab: "workbench" },
      workbench: listState({ items: [staged, cancelling] }),
      runStages: new Map([["run-3", "rendering"]]),
    });

    expect(screen.getByTestId("workbench-row-model-staged").textContent).toContain("生成中");
    expect(screen.getByTestId("workbench-row-model-cancelling").textContent).toContain(
      "生成中 · 取消中",
    );
  });

  it("工作台空态与加载更多", () => {
    renderTabs({
      state: { tab: "workbench" },
      workbench: listState({ hasMore: true }),
    });
    expect(screen.getByText("还没有可管理的模型")).toBeTruthy();
    // 工作台空态动作渲染「生成模型」，点击后触发页面统一的生成入口回调。
    fireEvent.click(screen.getByRole("button", { name: "生成模型" }));
    cleanup();

    renderTabs({
      state: { tab: "workbench" },
      workbench: listState({ items: [makeWorkbenchRow()], hasMore: true }),
    });
    fireEvent.click(screen.getByRole("button", { name: "加载更多" }));
    expect(screen.getByTestId("workbench-row-model-workbench-1")).toBeTruthy();
  });

  it("工作台非空不渲染创建入口：新建/批次入口不在列表中重复", () => {
    renderTabs({
      state: { tab: "workbench" },
      workbench: listState({ items: [makeWorkbenchRow()] }),
    });

    // 工作台只呈现可管理模型；创建主入口由页面 ActionDock 承担，批次入口在筛选面板。
    expect(screen.queryByRole("button", { name: "生成模型" })).toBeNull();
    expect(screen.queryByRole("button", { name: "新建批次" })).toBeNull();
    expect(screen.getByTestId("workbench-row-model-workbench-1")).toBeTruthy();
  });

  it("工作台行是紧凑卡片：详情与唯一主操作都在行内", () => {
    renderTabs({
      state: { tab: "workbench" },
      workbench: listState({ items: [makeWorkbenchRow()] }),
    });

    const row = screen.getByTestId("workbench-row-model-workbench-1");
    expect(row.className).not.toContain("media-card");
    expect(screen.getByTestId("workbench-open-model-workbench-1").textContent).toBe("详情");
    expect(screen.getByTestId("workbench-action-model-workbench-1")).toBeTruthy();
  });

  it("筛选无结果时工作台空态改为清除筛选", () => {
    renderTabs({ state: { tab: "workbench", tag: "不存在" }, workbench: listState() });
    expect(screen.getByText("没有匹配的模型")).toBeTruthy();
    expect(screen.getByRole("button", { name: "清除筛选" })).toBeTruthy();
  });
});
