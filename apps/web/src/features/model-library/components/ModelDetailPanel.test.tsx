// @vitest-environment jsdom
/**
 * 模型详情内容测试：预览优先的头部/分区、唯一主操作、只读与可管理角色态、
 * 技术详情摘要、危险区折叠与候选预览入口。
 *
 * 覆盖详情 IA 的验收点：模型名只出现一次、预览区（五视图缩略图切换/测量/全屏预览/不可用原因）、
 * 当前版本唯一主操作（生成/确认/发布/查看）、工作台摘要已移出详情。服务端权限与发布门禁不在
 * 本层证明，组件只消费 `detail.manageable` 与角色开关。
 */
import { act } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClientProvider } from "@tanstack/react-query";

import type {
  ModelLibraryDetail,
  ModelRevisionListResponse,
  ModelRevisionManifest,
  ModelRevisionSummary,
} from "@guiwei/shared";

import { createAppQueryClient } from "../../../data/query/query-client";
import { createMemoryDataSource } from "../../../data/datasource/memory-datasource";
import { DataSourceProvider } from "../../../data/datasource/context";
import { ModelDetailPanel } from "./ModelDetailPanel";
import { DIGEST_A, DIGEST_B, DIGEST_C, makeDetail, makeRevisionSummary } from "../test-fixtures";

const clayHarness = vi.hoisted(() => ({
  props: null as null | {
    onReady?: () => void;
    onError?: (error: Error) => void;
    frameloop?: string;
    readyTimeoutMs?: number;
  },
}));

vi.mock("../../clay", async () => {
  const React = await import("react");
  return {
    ClayScene: (props: NonNullable<typeof clayHarness.props>) => {
      clayHarness.props = props;
      return React.createElement("div", { "data-testid": "mock-clay-scene" });
    },
  };
});

afterEach(() => {
  cleanup();
  clayHarness.props = null;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const READ_OK = <T,>(data: T) => ({ data, etag: null, notModified: false as const });

/** 最小合法 Clay IR（3D 查询只做结构校验；ClayScene 已用组件替身）。 */
const CLAY_IR = {
  format: "guiwei.clay.scene",
  version: 2,
  root: { kind: "group", children: [] },
};

/** 让 manifest 的 IR 地址返回成功响应。 */
function stubIrFetch(ok = true) {
  const fetchMock = vi.fn(async () =>
    ok
      ? ({ ok: true, json: async () => CLAY_IR } as unknown as Response)
      : ({ ok: false, status: 404, json: async () => ({}) } as unknown as Response),
  );
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

/** 构造当前版本的 revision manifest（默认五视图齐全、已发布）。 */
function makeManifest(overrides: Partial<ModelRevisionManifest> = {}): ModelRevisionManifest {
  return {
    modelId: "model-detail-1",
    contentDigest: DIGEST_B,
    runtimeProfile: "clay-kit/3",
    ir: {
      assetDigest: DIGEST_C,
      sizeBytes: 1024,
      mime: "application/json",
      contentUrl: "https://example.test/ir.json",
    },
    previews: (["hero", "front", "right", "back", "left"] as const).map((view) => ({
      view,
      assetDigest: DIGEST_A,
      contentUrl: `https://example.test/${view}.webp`,
    })),
    evidence: { assetDigests: [DIGEST_C], evaluation: { verdict: "passed" } },
    versionVector: { kit: "clay-kit/3" },
    measurements: { widthCm: 28, heightCm: 16, depthCm: 20 },
    review: { status: "approved", note: null, reviewedAt: null, reviewedBy: null },
    published: true,
    ...overrides,
  };
}

/** 渲染详情内容；默认 revisions 空、manifest 为已发布当前版本。 */
function renderPanel(
  detail: ModelLibraryDetail,
  overrides: Partial<Parameters<typeof ModelDetailPanel>[0]> = {},
  lists: { revisions?: readonly ModelRevisionSummary[]; manifest?: ModelRevisionManifest } = {},
) {
  const revisions = lists.revisions ?? [];
  const manifest = lists.manifest ?? makeManifest();
  const dataSource = createMemoryDataSource({
    modelLibrary: {
      listRevisions: async (_modelId: string) => {
        const response: ModelRevisionListResponse = {
          items: [...revisions],
          nextCursor: null,
          hasMore: false,
        };
        return READ_OK(response);
      },
      getRevision: async (_modelId: string, _contentDigest: string) => READ_OK(manifest),
    },
  });
  const queryClient = createAppQueryClient({
    persistence: false,
    overrides: { defaultOptions: { queries: { retry: false } } },
  });
  const actions = {
    onOpenRevision: vi.fn(),
    onGenerate: vi.fn(),
    onEditMetadata: vi.fn(),
    onDelete: vi.fn(),
    onPromote: vi.fn(),
    onPreviewConfirm: vi.fn(),
    onPublish: vi.fn(),
  };
  const props = {
    detail,
    activeProfile: "clay-kit/3" as string | null,
    admin: true,
    canWrite: true,
    ...actions,
    ...overrides,
  };
  render(
    <QueryClientProvider client={queryClient}>
      <DataSourceProvider dataSource={dataSource}>
        <ModelDetailPanel {...props} />
      </DataSourceProvider>
    </QueryClientProvider>,
  );
  return actions;
}

describe("头部与预览区", () => {
  it("模型名只在头部出现一次，作用域/状态/版本/更新时间在元数据行", () => {
    renderPanel(makeDetail({ name: "藤篮" }));
    const panel = screen.getByTestId("model-detail");

    expect(screen.getByTestId("model-detail-name").textContent).toBe("藤篮");
    expect(within(panel).getAllByText("藤篮")).toHaveLength(1);
    expect(panel.textContent).toContain("家庭");
    expect(panel.textContent).toContain("已发布");
    expect(panel.textContent).toContain("v4");
    expect(panel.textContent).toContain("更新");
  });

  it("预览区首屏渲染五视图缩略图、主视图与测量摘要，全屏预览走次级入口", async () => {
    const actions = renderPanel(makeDetail());
    const stage = await screen.findByTestId("model-preview-stage");
    const heroImage = stage.querySelector("img");
    expect(heroImage?.getAttribute("src")).toBe("https://example.test/hero.webp");

    for (const view of ["hero", "front", "right", "back", "left"]) {
      expect(screen.getByTestId(`model-preview-thumb-${view}`)).toBeTruthy();
    }
    fireEvent.click(screen.getByTestId("model-preview-thumb-front"));
    expect(stage.querySelector("img")?.getAttribute("src")).toBe("https://example.test/front.webp");
    expect(screen.getByTestId("model-preview-thumb-front").getAttribute("aria-pressed")).toBe("true");

    expect(screen.getByText("宽 28 cm · 高 16 cm · 深 20 cm")).toBeTruthy();
    fireEvent.click(screen.getByTestId("model-full-preview"));
    expect(actions.onOpenRevision).toHaveBeenCalledWith(DIGEST_B);
  });

  it("当前版本与运行环境不一致时，预览区给出不可用原因", async () => {
    renderPanel(makeDetail(), { activeProfile: "clay-kit/4" });
    const notice = screen.getByTestId("model-unavailable");
    expect(notice.textContent).toContain("当前版本不可用");
    expect(notice.textContent).toContain("clay-kit/3");
  });

  it("草稿没有当前版本：预览区给未发布说明，主操作为生成新版本", () => {
    const actions = renderPanel(makeDetail({ currentRevision: null, workbenchSummary: undefined }));

    expect(screen.getByTestId("model-preview-empty")).toBeTruthy();
    expect(screen.getByTestId("model-draft-notice")).toBeTruthy();
    expect(screen.getByTestId("model-primary").textContent).toBe("生成新版本");
    fireEvent.click(screen.getByTestId("model-primary"));
    expect(actions.onGenerate).toHaveBeenCalledTimes(1);
  });
});

describe("唯一主操作", () => {
  it("家庭模型有待审候选：主操作为确认并发布", async () => {
    const candidate = makeRevisionSummary({ contentDigest: DIGEST_C, reviewStatus: "pending" });
    const actions = renderPanel(makeDetail(), {}, { revisions: [candidate] });

    await waitFor(() =>
      expect(screen.getByTestId("model-primary").textContent).toBe("确认并发布"),
    );
    fireEvent.click(screen.getByTestId("model-primary"));
    expect(actions.onPreviewConfirm).toHaveBeenCalledWith(DIGEST_C);
  });

  it("系统模型有已通过未发布候选：主操作为发布当前版本", async () => {
    const candidate = makeRevisionSummary({
      contentDigest: DIGEST_C,
      reviewStatus: "approved",
      published: false,
    });
    const actions = renderPanel(makeDetail({ scope: "system" }), {}, { revisions: [candidate] });

    await waitFor(() =>
      expect(screen.getByTestId("model-primary").textContent).toBe("发布当前版本"),
    );
    fireEvent.click(screen.getByTestId("model-primary"));
    expect(actions.onPublish).toHaveBeenCalledWith(DIGEST_C);
  });

  it("已发布且无候选：主操作为查看当前版本", async () => {
    const actions = renderPanel(makeDetail());
    await waitFor(() =>
      expect(screen.getByTestId("model-primary").textContent).toBe("查看当前版本"),
    );
    fireEvent.click(screen.getByTestId("model-primary"));
    expect(actions.onOpenRevision).toHaveBeenCalledWith(DIGEST_B);
  });

  it("候选内容行提供预览入口并回传内容摘要", async () => {
    const candidate = makeRevisionSummary({ contentDigest: DIGEST_C, reviewStatus: "pending" });
    const actions = renderPanel(makeDetail(), {}, { revisions: [candidate] });

    const preview = await screen.findByTestId(`model-candidate-preview-${DIGEST_C.slice(7, 15)}`);
    fireEvent.click(preview);
    expect(actions.onOpenRevision).toHaveBeenCalledWith(DIGEST_C);
  });
});

describe("公开元数据与技术详情", () => {
  it("技术详情默认折叠：展开后才出现完整内容摘要与复制入口", () => {
    renderPanel(makeDetail());
    const panel = screen.getByTestId("model-detail");
    expect(panel.textContent).not.toContain(DIGEST_B);
    expect(screen.queryByTestId("model-digest-copy")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: /技术详情/ }));
    expect(screen.getByText(DIGEST_B)).toBeTruthy();
    expect(screen.getByTestId("model-digest-copy")).toBeTruthy();
  });

  it("公开元数据展示简介/分类/标签，管理者可进入编辑", () => {
    const actions = renderPanel(makeDetail());
    const panel = screen.getByTestId("model-detail");
    expect(panel.textContent).toContain("手编藤篮");
    expect(panel.textContent).toContain("藤编");
    // 公开元数据的分类用只读 Tag，而不是普通文字值。
    const category = screen.getByTestId("model-category");
    expect(category.tagName).toBe("SPAN");
    expect(category.getAttribute("data-readonly")).toBe("true");
    expect(category.textContent).toBe("收纳");

    fireEvent.click(screen.getByTestId("model-edit-metadata"));
    expect(actions.onEditMetadata).toHaveBeenCalledTimes(1);
  });

  it("标签排除与分类/作用域重复项：分类只出现一次，作用域标签不重复", () => {
    renderPanel(
      makeDetail({ category: "收纳", scope: "system", tags: ["藤编", " 收纳 ", "系统模型", "藤编"] }),
    );
    const panel = screen.getByTestId("model-detail");

    expect(within(panel).getAllByText("收纳")).toHaveLength(1);
    expect(screen.queryByText("系统模型")).toBeNull();
    expect(screen.getByText("藤编")).toBeTruthy();
  });

  it("标签全部与分类/作用域重复时显示「未添加标签」", () => {
    renderPanel(makeDetail({ category: "收纳", tags: ["收纳", "家庭模型"] }));

    expect(screen.getByText("未添加标签")).toBeTruthy();
  });

  it("工作台摘要已移出详情：不出现物品绑定与 revision 计数", () => {
    renderPanel(
      makeDetail({
        workbenchSummary: {
          revisionCount: 2,
          pendingReviewCount: 0,
          activeTargetCount: 1,
          activeRunCount: 0,
        },
      }),
    );
    const panel = screen.getByTestId("model-detail");
    expect(panel.textContent).not.toContain("物品绑定");
    expect(panel.textContent).not.toContain("revision 总数");
  });
});

describe("危险区与只读态", () => {
  it("危险区默认折叠，展开后可执行提升与删除并回传动作", () => {
    const actions = renderPanel(makeDetail());
    expect(screen.queryByTestId("model-delete")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: /危险区/ }));
    fireEvent.click(screen.getByTestId("model-promote"));
    fireEvent.click(screen.getByTestId("model-delete"));
    expect(actions.onPromote).toHaveBeenCalledTimes(1);
    expect(actions.onDelete).toHaveBeenCalledTimes(1);
  });

  it("普通成员/只读角色不渲染危险区与编辑入口，并有只读说明", () => {
    renderPanel(makeDetail({ scope: "family" }), { admin: false, canWrite: false });

    expect(screen.queryByTestId("model-danger")).toBeNull();
    expect(screen.queryByTestId("model-edit-metadata")).toBeNull();
    expect(screen.queryByTestId("model-delete")).toBeNull();
    expect(
      screen.getByText("只读角色可以浏览当前版本，不能修改模型或进入工作台。"),
    ).toBeTruthy();
    expect(screen.getByTestId("model-primary").textContent).toBe("查看当前版本");
  });

  it("系统模型非管理员可写：删除可行、提升不渲染", () => {
    renderPanel(makeDetail({ scope: "system" }), { admin: false, canWrite: true });

    fireEvent.click(screen.getByRole("button", { name: /危险区/ }));
    expect(screen.getByTestId("model-delete")).toBeTruthy();
    expect(screen.queryByTestId("model-promote")).toBeNull();
  });

  it("系统模型只读成员：说明由管理员维护且不渲染危险区", () => {
    renderPanel(makeDetail({ scope: "system" }), { admin: false, canWrite: false });

    expect(screen.queryByTestId("model-danger")).toBeNull();
    expect(
      screen.getByText("系统模型由管理员维护；你可以浏览当前版本并用于物品绑定。"),
    ).toBeTruthy();
  });
});

describe("3D 预览失败可见与首帧兜底", () => {
  it("切到 3D 后使用 always 首帧参数，ready 后不显示错误", async () => {
    stubIrFetch();
    renderPanel(makeDetail());
    await screen.findByTestId("model-preview-stage");

    fireEvent.click(screen.getByRole("tab", { name: "3D" }));
    expect(await screen.findByTestId("model-preview-3d-canvas")).toBeTruthy();
    expect(await screen.findByTestId("mock-clay-scene")).toBeTruthy();
    expect(clayHarness.props?.frameloop).toBe("always");
    expect(clayHarness.props?.readyTimeoutMs).toBe(4000);

    act(() => clayHarness.props?.onReady?.());

    expect(screen.queryByTestId("model-preview-3d-error")).toBeNull();
    expect(screen.getByTestId("model-preview-3d-canvas")).toBeTruthy();
  });

  it("ClayScene 报错时显示原因与「切回五视图」，不留下空白画布", async () => {
    stubIrFetch();
    renderPanel(makeDetail());
    await screen.findByTestId("model-preview-stage");
    fireEvent.click(screen.getByRole("tab", { name: "3D" }));
    await screen.findByTestId("mock-clay-scene");

    act(() => clayHarness.props?.onError?.(new Error("WebGL context creation failed")));

    const fallback = await screen.findByTestId("model-preview-3d-error");
    expect(fallback.textContent).toContain("3D 预览不可用");
    expect(fallback.textContent).toContain("WebGL");
    expect(fallback.textContent).toContain("切回五视图");
    expect(screen.queryByTestId("mock-clay-scene")).toBeNull();

    fireEvent.click(screen.getByTestId("model-preview-3d-back"));
    expect(screen.queryByTestId("model-preview-3d-error")).toBeNull();
    const stage = screen.getByTestId("model-preview-stage");
    expect(stage.querySelector("img")).toBeTruthy();
  });

  it("4 秒内没有首帧时显示超时错误并保留五视图", async () => {
    const realSetTimeout = window.setTimeout.bind(window);
    let readyTimer: (() => void) | null = null;
    vi.spyOn(window, "setTimeout").mockImplementation(((
      handler: TimerHandler,
      timeout?: number,
      ...args: unknown[]
    ) => {
      if (timeout === 4000) {
        readyTimer = () => {
          if (typeof handler === "function") handler(...args);
        };
        return 0;
      }
      return realSetTimeout(handler as never, timeout, ...(args as never[]));
    }) as unknown as typeof window.setTimeout);

    stubIrFetch();
    renderPanel(makeDetail());
    await screen.findByTestId("model-preview-stage");
    fireEvent.click(screen.getByRole("tab", { name: "3D" }));
    await screen.findByTestId("mock-clay-scene");
    expect(readyTimer).not.toBeNull();

    act(() => readyTimer?.());

    const fallback = await screen.findByTestId("model-preview-3d-error");
    expect(fallback.textContent).toContain("超时");
    fireEvent.click(screen.getByTestId("model-preview-3d-back"));
    expect(screen.getByTestId("model-preview-stage").querySelector("img")).toBeTruthy();
  });

  it("IR 读取失败同样显示原因与返回五视图入口", async () => {
    stubIrFetch(false);
    renderPanel(makeDetail());
    await screen.findByTestId("model-preview-stage");
    fireEvent.click(screen.getByRole("tab", { name: "3D" }));

    const fallback = await screen.findByTestId("model-preview-3d-error");
    expect(fallback.textContent).toContain("IR 资产不可用");
    expect(fallback.textContent).toContain("切回五视图");
    fireEvent.click(screen.getByTestId("model-preview-3d-back"));
    expect(screen.getByTestId("model-preview-stage").querySelector("img")).toBeTruthy();
  });
});
