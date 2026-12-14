// @vitest-environment jsdom
/**
 * 管理台「模型工作室」视图的统一生成入口与浮层契约。
 *
 * 职责：渲染真实 `ModelsView`，锁定：
 * - 生成系统模型：名称必填、生成要求可留空，一次提交完成模型/生成/运行并进入运行面板；
 * - 生成表单的「只建草稿」打开现有草稿对话框，不创建生成目标或运行；
 * - 草稿创建成功后只打开「生成新版本」对话框并切到工作台，不打开详情；
 * - 详情对话框打开后再打开生成表单时，生成表单位于 `role=dialog` 序列末尾（桌面浮层同层级时 DOM 顺序即绘制顺序）。
 *
 * 边界：不覆盖表格列投影、命令面板、发布/审核门禁与 Toast 生命周期；只断言页面级交互、
 * 写命令参数与对话框叠放顺序。
 *
 * 依赖方向：`admin/views/models/ModelsView` + `features/model-library` 的测试夹具与
 * `data` 查询客户端；数据全部来自 `createMemoryDataSource` 覆盖，不触网。禁止依赖客户端页面组件。
 *
 * 关键不变量：
 * - `DesktopDialog` 关闭时直接返回 null，无退场动画；仍需 `waitFor`/`findBy*` 等待异步表单与查询；
 * - 管理台对话框 portal 到 `[data-admin-console]`，渲染前必须先建立该宿主；
 * - 测试只覆盖链路实际调用的 DataSource 方法，其余方法保持「未实现即失败」。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, useLocation } from "react-router-dom";
import type {
  CreateModelRequest,
  ModelCatalogListResponse,
  ModelLibraryDetail,
  ModelRevisionListResponse,
  ModelRunView,
  WorkbenchModelListResponse,
  WorkbenchModelView,
} from "@guiwei/shared";

import { createAppQueryClient } from "../../../data/query/query-client";
import {
  createMemoryDataSource,
  createSessionFixture,
} from "../../../data/datasource/memory-datasource";
import { DataSourceProvider } from "../../../data/datasource/context";
import { SessionProvider } from "../../../app/providers/SessionProvider";
import { ToastProvider } from "../../../app/providers/ToastProvider";
import { makeDetail, makeWorkbenchRow } from "../../../features/model-library/test-fixtures";
import ModelsView from "./ModelsView";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

beforeEach(() => {
  // 管理台对话框 portal 到 `[data-admin-console]`；没有该宿主时会回退 body，这里保留真实宿主。
  document.body.innerHTML = '<div data-admin-console></div>';
});

afterEach(() => {
  cleanup();
  document.body.innerHTML = "";
  window.localStorage.clear();
});

/**
 * 空目录页。
 *
 * 夹具 id 不是服务端 UUID（UI 组件测试不经过 Zod 解析），因此只构造 `ReadResult`
 * 需要的分页形状，不用共享 schema 的 `parse` 校验夹具。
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
  modelId: "model-system-new",
  status: "running",
  cancelRequested: false,
  createdAt: "2026-01-01T00:00:00Z",
  startedAt: "2026-01-01T00:00:00Z",
  finishedAt: null,
};

/** 当前 URL 探针：位于 MemoryRouter 内、视图外，观察提交后的地址。 */
function LocationProbe() {
  const location = useLocation();
  return <span data-testid="admin-models-location">{location.pathname + location.search}</span>;
}

/** 渲染真实管理台模型工作室所需的全部 Provider。 */
function renderModels(options: {
  initialEntry?: string;
  workbenchItems?: readonly WorkbenchModelView[];
  detail?: ModelLibraryDetail;
} = {}) {
  const createModel = vi.fn(async (input: CreateModelRequest) => ({
    data: makeDetail({
      id: "model-system-new",
      name: input.name,
      scope: "system",
      currentRevision: null,
    }),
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
      listWorkbench: async () => ({ data: workbenchResponse, etag: null, notModified: false }),
      createModel,
      createTarget,
      startRun,
      getRun: async () => ({ data: RUN_VIEW, etag: null, notModified: false }),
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
    <MemoryRouter initialEntries={[options.initialEntry ?? "/admin/models"]}>
      <LocationProbe />
      <QueryClientProvider client={queryClient}>
        <DataSourceProvider dataSource={dataSource}>
          <SessionProvider source={{ load: async () => createSessionFixture("admin") }}>
            <ToastProvider>
              <ModelsView />
            </ToastProvider>
          </SessionProvider>
        </DataSourceProvider>
      </QueryClientProvider>
    </MemoryRouter>,
  );
  return { createModel, createTarget, startRun };
}

describe("管理台模型工作室统一生成入口", () => {
  it("生成系统模型：只填名称时用名称作为生成要求，完成后进入运行面板", async () => {
    const { createModel, createTarget, startRun } = renderModels();

    fireEvent.click(await screen.findByRole("button", { name: "生成系统模型" }));
    const submit = await screen.findByRole("button", { name: "开始生成" });
    expect((submit as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(screen.getByTestId("model-generation-name"), {
      target: { value: "系统藤篮" },
    });
    expect((submit as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(submit);

    await waitFor(() => expect(startRun).toHaveBeenCalledTimes(1));
    expect(createModel).toHaveBeenCalledWith(
      { scope: "system", name: "系统藤篮", description: null },
      expect.anything(),
    );
    expect(createTarget).toHaveBeenCalledWith(
      "model-system-new",
      { spec: { mode: "create", instruction: "系统藤篮" } },
      expect.anything(),
    );
    expect(startRun).toHaveBeenCalledWith("model-system-new", "target-1", expect.anything());

    await waitFor(() => {
      const location = screen.getByTestId("admin-models-location").textContent ?? "";
      expect(location).toContain("tab=workbench");
      expect(location).toContain("run=run-1");
    });
    expect(screen.queryByTestId("admin-model-generation-dialog")).toBeNull();
  });

  it("只建草稿：打开草稿对话框；创建后切到工作台，只打开生成表单且不打开详情", async () => {
    const { createModel, createTarget, startRun } = renderModels();

    fireEvent.click(await screen.findByRole("button", { name: "生成系统模型" }));
    expect(await screen.findByTestId("model-generation-form")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "只建草稿" }));

    fireEvent.change(await screen.findByTestId("model-create-name"), {
      target: { value: "系统草稿篮" },
    });
    fireEvent.click(screen.getByRole("button", { name: "创建草稿" }));

    await waitFor(() => expect(createModel).toHaveBeenCalledTimes(1));
    expect(createModel).toHaveBeenCalledWith(
      { scope: "system", name: "系统草稿篮", description: null, category: null, tags: [] },
      expect.anything(),
    );
    expect(createTarget).not.toHaveBeenCalled();
    expect(startRun).not.toHaveBeenCalled();

    // 创建对话框关闭后只剩生成对话框；详情对话框从未打开（防回归核心断言）。
    await waitFor(() => expect(screen.getAllByRole("dialog")).toHaveLength(1));
    expect(screen.getByRole("dialog", { name: "生成新版本" })).toBeTruthy();
    expect(screen.queryByTestId("admin-model-detail-dialog")).toBeNull();

    // 草稿只在工作台出现：列表切到工作台页签，页面仍停留在管理台模型库。
    const location = screen.getByTestId("admin-models-location").textContent ?? "";
    expect(location.startsWith("/admin/models")).toBe(true);
    expect(location).toContain("tab=workbench");
  });

  it("详情打开后点击「生成新版本」，生成表单叠在详情之上", async () => {
    renderModels({
      initialEntry: "/admin/models?tab=workbench",
      workbenchItems: [
        makeWorkbenchRow({
          id: "model-draft",
          name: "草稿篮",
          scope: "system",
          status: "draft",
          currentRevision: null,
        }),
      ],
      detail: makeDetail({
        id: "model-draft",
        name: "草稿篮",
        scope: "system",
        currentRevision: null,
      }),
    });

    fireEvent.click(await screen.findByTestId("admin-model-row-model-draft"));
    const generate = await screen.findByTestId("admin-model-primary");
    expect(generate.textContent).toContain("生成新版本");
    fireEvent.click(generate);

    const targetDialog = await screen.findByRole("dialog", { name: "生成新版本" });
    const dialogs = screen.getAllByRole("dialog");
    expect(dialogs).toHaveLength(2);
    // 桌面对话框同层级，DOM 顺序即绘制顺序：生成对话框必须是最后一个。
    expect(dialogs[dialogs.length - 1]).toBe(targetDialog);
    // 详情仍在生成表单之下：其内容锚点仍在文档中。
    expect(screen.getByTestId("admin-model-detail-dialog")).toBeTruthy();
  });
});
