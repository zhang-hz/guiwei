// @vitest-environment jsdom
/**
 * `/models` 客户端页统一生成入口与浮层层叠的行为契约。
 *
 * 职责：渲染真实 `ModelsScreen`，锁定：
 * - 生成模型：名称必填、生成要求可留空（名称兜底），一次提交完成模型/生成/运行并进入运行面板；
 * - 只建草稿：生成表单的次级动作，不创建生成目标或运行；
 * - 详情打开后再打开表单 Sheet 时，表单 Sheet 位于 `role=dialog` 序列末尾（同 z-index 下 DOM 顺序即绘制顺序）。
 *
 * 边界：不覆盖服务端权限/发布门禁、目录与工作台数据投影、上传二进制与动画细节；只断言页面级
 * 交互结果、写命令参数与浮层叠放顺序。
 *
 * 依赖方向：`screens/ModelsScreen` + `features/model-library` 的测试夹具；
 * 数据全部来自 `createMemoryDataSource` 覆盖，不触网。禁止依赖管理台模块。
 *
 * 关键不变量：
 * - 测试只覆盖被测链路实际调用的 DataSource 方法，其余方法保持「未实现即失败」；
 * - Sheet 通过 portal 渲染到 `.app`，渲染前必须先建立该容器；
 * - 断言用 `waitFor`/`findBy*` 容忍 AnimatePresence 退场，不使用假定时器。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import type {
  CreateModelRequest,
  ModelCatalogListResponse,
  ModelLibraryDetail,
  ModelRevisionListResponse,
  ModelRunView,
  WorkbenchModelListResponse,
  WorkbenchModelView,
} from "@guiwei/shared";

import { createAppQueryClient } from "../data/query/query-client";
import {
  createMemoryDataSource,
  createSessionFixture,
} from "../data/datasource/memory-datasource";
import { DataSourceProvider } from "../data/datasource/context";
import { PlatformProvider } from "../platform/PlatformContext";
import { SessionProvider } from "../app/providers/SessionProvider";
import { ToastProvider } from "../app/providers/ToastProvider";
import { makeDetail, makeWorkbenchRow } from "../features/model-library/test-fixtures";
import { ModelsScreen } from "./ModelsScreen";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

beforeEach(() => {
  // Sheet 把浮层 portal 到 `.app`；没有该容器时页面级 Sheet 不渲染。
  document.body.innerHTML = '<div class="app"></div>';
});

afterEach(() => {
  cleanup();
  document.body.innerHTML = "";
  window.localStorage.clear();
});

/**
 * 空目录页。
 *
 * 测试夹具的 id 不是服务端 UUID（UI 组件测试不经过 Zod 解析），因此这里只构造
 * `ReadResult` 需要的分页形状，不用共享 schema 的 `parse` 校验夹具。
 */
const EMPTY_CATALOG: ModelCatalogListResponse = {
  items: [],
  nextCursor: null,
  hasMore: false,
};

/** 空工作台页。 */
const EMPTY_WORKBENCH: WorkbenchModelListResponse = {
  items: [],
  nextCursor: null,
  hasMore: false,
};

/** 空 revision 列表（详情面板的审核材料区）。 */
const EMPTY_REVISIONS: ModelRevisionListResponse = {
  items: [],
  nextCursor: null,
  hasMore: false,
};

/** 运行面板最小投影（统一生成成功后进入面板）。 */
const RUN_VIEW: ModelRunView = {
  id: "run-1",
  targetId: "target-1",
  modelId: "model-new",
  status: "running",
  cancelRequested: false,
  createdAt: "2026-01-01T00:00:00Z",
  startedAt: "2026-01-01T00:00:00Z",
  finishedAt: null,
};

/** 当前 URL 探针：位于 MemoryRouter 内、Routes 外，观察提交后的地址。 */
function LocationProbe() {
  const location = useLocation();
  return <span data-testid="models-location">{location.pathname + location.search}</span>;
}

/** 渲染真实的 `/models` 页面所需的全部 Provider。 */
function renderModels(options: {
  initialEntry?: string;
  workbenchItems?: readonly WorkbenchModelView[];
  detail?: ModelLibraryDetail;
  runStage?: string;
} = {}) {
  const createModel = vi.fn(async (input: CreateModelRequest) => ({
    data: makeDetail({ id: "model-new", name: input.name, currentRevision: null }),
    etag: null,
    replayed: false,
  }));
  const createTarget = vi.fn(async () => ({
    data: { id: "target-1" } as never,
    etag: null,
    replayed: false,
  }));
  const startRun = vi.fn(async () => ({
    data: { runId: "run-1" } as never,
    etag: null,
    replayed: false,
  }));
  const workbenchItems = options.workbenchItems ?? [];
  const workbenchResponse: WorkbenchModelListResponse =
    workbenchItems.length === 0
      ? EMPTY_WORKBENCH
      : { items: [...workbenchItems], nextCursor: null, hasMore: false };
  const dataSource = createMemoryDataSource({
    modelLibrary: {
      listCatalog: async () => ({ data: EMPTY_CATALOG, etag: null, notModified: false }),
      listWorkbench: async () => ({
        data: workbenchResponse,
        etag: null,
        notModified: false,
      }),
      createModel,
      createTarget,
      startRun,
      getRun: async () => ({
        data: { ...RUN_VIEW, ...(options.runStage === undefined ? {} : { stage: options.runStage }) },
        etag: null,
        notModified: false,
      }),
      // 详情只在需要的用例中提供；未提供的用例不会触发详情读取。
      ...(options.detail === undefined
        ? {}
        : {
            getModel: async () => ({
              data: options.detail as ModelLibraryDetail,
              etag: null,
              notModified: false,
            }),
            listRevisions: async () => ({ data: EMPTY_REVISIONS, etag: null, notModified: false }),
          }),
    },
  });
  const queryClient = createAppQueryClient({
    persistence: false,
    overrides: { defaultOptions: { queries: { retry: false } } },
  });
  render(
    <MemoryRouter initialEntries={[options.initialEntry ?? "/models"]}>
      <LocationProbe />
      <QueryClientProvider client={queryClient}>
        <DataSourceProvider dataSource={dataSource}>
          <PlatformProvider kind="iphone">
            <SessionProvider source={{ load: async () => createSessionFixture("editor") }}>
              <ToastProvider>
                <Routes>
                  <Route path="/models" element={<ModelsScreen />} />
                </Routes>
              </ToastProvider>
            </SessionProvider>
          </PlatformProvider>
        </DataSourceProvider>
      </QueryClientProvider>
    </MemoryRouter>,
  );
  return { createModel, createTarget, startRun };
}

describe("模型库搜索框", () => {
  it("脏时出现框内搜索动作：Enter/点击写回 q，草稿与生效值相同时隐藏", async () => {
    renderModels();
    const field = await screen.findByTestId("model-search");
    const input = field.querySelector("input");
    expect(input).toBeTruthy();
    // 首次进入草稿等于已生效检索词（空），不显示框内提交动作。
    expect(screen.queryByTestId("search-submit")).toBeNull();

    fireEvent.change(input as HTMLInputElement, { target: { value: "藤编" } });
    const dirtyAction = screen.getByTestId("search-submit");
    expect(dirtyAction.textContent).toBe("搜索");

    // 清除只改草稿，不写 URL。
    fireEvent.click(field.querySelector('button[aria-label="清除"]') as HTMLButtonElement);
    expect((input as HTMLInputElement).value).toBe("");
    expect(screen.getByTestId("models-location").textContent).not.toContain("q=");

    fireEvent.change(input as HTMLInputElement, { target: { value: "藤编" } });
    fireEvent.keyDown(input as HTMLInputElement, { key: "Enter" });
    await waitFor(() => {
      const location = screen.getByTestId("models-location").textContent ?? "";
      const query = new URLSearchParams(location.split("?")[1] ?? "");
      expect(query.get("q")).toBe("藤编");
    });
    // 提交后草稿与生效值相同，框内动作消失。
    await waitFor(() => expect(screen.queryByTestId("search-submit")).toBeNull());

    fireEvent.change(input as HTMLInputElement, { target: { value: "藤编篮" } });
    fireEvent.click(screen.getByTestId("search-submit"));
    await waitFor(() => {
      const location = screen.getByTestId("models-location").textContent ?? "";
      const query = new URLSearchParams(location.split("?")[1] ?? "");
      expect(query.get("q")).toBe("藤编篮");
    });
  });
});

describe("模型库统一生成入口", () => {
  it("生成模型：只填名称时用名称作为生成要求，完成后进入运行面板", async () => {
    const { createModel, createTarget, startRun } = renderModels();

    fireEvent.click(await screen.findByRole("button", { name: "生成模型" }));
    const submit = await screen.findByRole("button", { name: "开始生成" });
    expect((submit as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(screen.getByTestId("model-generation-name"), {
      target: { value: "露营折叠桌" },
    });
    expect((submit as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(submit);

    await waitFor(() => expect(startRun).toHaveBeenCalledTimes(1));
    expect(createModel).toHaveBeenCalledWith(
      { scope: "family", name: "露营折叠桌", description: null },
      expect.anything(),
    );
    expect(createTarget).toHaveBeenCalledWith(
      "model-new",
      { spec: { mode: "create", instruction: "露营折叠桌" } },
      expect.anything(),
    );
    expect(startRun).toHaveBeenCalledWith("model-new", "target-1", expect.anything());

    await waitFor(() => {
      const location = screen.getByTestId("models-location").textContent ?? "";
      expect(location).toContain("tab=workbench");
      expect(location).toContain("run=run-1");
      expect(location).not.toContain("compose");
    });
    await waitFor(() => expect(screen.queryByTestId("model-generation-form")).toBeNull());
  });

  it("生成模型：填写生成要求时原样作为 instruction，公开简介保持为空", async () => {
    const { createModel, createTarget, startRun } = renderModels();

    fireEvent.click(await screen.findByRole("button", { name: "生成模型" }));
    fireEvent.change(await screen.findByTestId("model-generation-name"), {
      target: { value: "藤编收纳篮" },
    });
    fireEvent.change(await screen.findByTestId("model-generation-instruction"), {
      target: { value: "浅色藤编，圆角，带盖" },
    });
    fireEvent.click(screen.getByRole("button", { name: "开始生成" }));

    await waitFor(() => expect(startRun).toHaveBeenCalledTimes(1));
    expect(createModel).toHaveBeenCalledWith(
      { scope: "family", name: "藤编收纳篮", description: null },
      expect.anything(),
    );
    expect(createTarget).toHaveBeenCalledWith(
      "model-new",
      { spec: { mode: "create", instruction: "浅色藤编，圆角，带盖" } },
      expect.anything(),
    );
  });

  it("从物品深链打开生成表单：物品上下文进入生成请求", async () => {
    const { createTarget, startRun } = renderModels({
      initialEntry: "/models?tab=workbench&compose=1&item=item-1",
    });

    fireEvent.change(await screen.findByTestId("model-generation-name"), {
      target: { value: "露营折叠桌" },
    });
    fireEvent.click(screen.getByRole("button", { name: "开始生成" }));

    await waitFor(() => expect(startRun).toHaveBeenCalledTimes(1));
    expect(createTarget).toHaveBeenCalledWith(
      "model-new",
      { spec: { mode: "create", instruction: "露营折叠桌" }, itemId: "item-1" },
      expect.anything(),
    );
  });

  it("只建草稿：打开创建表单且不创建生成目标或运行；创建后切到工作台", async () => {
    const { createModel, createTarget, startRun } = renderModels();

    fireEvent.click(await screen.findByRole("button", { name: "生成模型" }));
    expect(await screen.findByTestId("model-generation-form")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "只建草稿" }));

    fireEvent.change(await screen.findByTestId("model-create-name"), {
      target: { value: "藤编收纳篮" },
    });
    fireEvent.click(screen.getByRole("button", { name: "创建草稿" }));

    await waitFor(() => expect(createModel).toHaveBeenCalledTimes(1));
    expect(createModel).toHaveBeenCalledWith(
      { scope: "family", name: "藤编收纳篮", description: null, category: null, tags: [] },
      expect.anything(),
    );
    expect(createTarget).not.toHaveBeenCalled();
    expect(startRun).not.toHaveBeenCalled();

    // 创建表单退场后只剩生成表单；详情 Sheet 从未打开（防回归核心断言）。
    await waitFor(() => expect(screen.getAllByRole("dialog")).toHaveLength(1));
    expect(screen.getByRole("dialog", { name: "生成新版本" })).toBeTruthy();
    expect(screen.queryByTestId("model-detail-sheet")).toBeNull();

    // 列表切到工作台，让新建草稿行可见；页面仍停留在 `/models`。
    const location = screen.getByTestId("models-location").textContent ?? "";
    expect(location.startsWith("/models")).toBe(true);
    expect(location).toContain("tab=workbench");

    // 新建模型的「生成新版本」允许留空生成要求，页面用模型名称兜底。
    fireEvent.click(screen.getByRole("button", { name: "开始生成" }));
    await waitFor(() => expect(startRun).toHaveBeenCalledTimes(1));
    expect(createTarget).toHaveBeenCalledWith(
      "model-new",
      { spec: { mode: "create", instruction: "藤编收纳篮" } },
      expect.anything(),
    );
  });

  it("工作台行显示活跃生成的阶段", async () => {
    renderModels({
      initialEntry: "/models?tab=workbench",
      workbenchItems: [
        makeWorkbenchRow({
          id: "model-running",
          name: "生成中的藤篮",
          activeRun: { id: "run-1", status: "running", cancelRequested: false },
        }),
      ],
      runStage: "rendering",
    });

    const row = await screen.findByTestId("workbench-row-model-running");
    await waitFor(() => expect(row.textContent).toContain("生成中 · 渲染预览"));
  });

  it("详情打开后点击「生成新版本」，生成表单叠在详情之上", async () => {
    renderModels({
      initialEntry: "/models?tab=workbench",
      workbenchItems: [
        makeWorkbenchRow({
          id: "model-draft",
          name: "草稿篮",
          status: "draft",
          currentRevision: null,
        }),
      ],
      detail: makeDetail({ id: "model-draft", name: "草稿篮", currentRevision: null }),
    });

    fireEvent.click(await screen.findByTestId("workbench-open-model-draft"));
    const generate = await screen.findByTestId("model-primary");
    expect(generate.textContent).toContain("生成新版本");
    fireEvent.click(generate);

    const targetDialog = await screen.findByRole("dialog", { name: "生成新版本" });
    const dialogs = screen.getAllByRole("dialog");
    expect(dialogs).toHaveLength(2);
    // 两个 Sheet 的 z-index 相同（portal 到 `.app`），DOM 顺序即绘制顺序。
    expect(dialogs[dialogs.length - 1]).toBe(targetDialog);
  });
});
