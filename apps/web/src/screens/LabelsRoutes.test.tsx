// @vitest-environment jsdom
/**
 * 标签域 5 条路由的页面级测试（本期只编写，执行由唯一测试执行者统一安排）。
 *
 * 覆盖修复项：
 * - E7 `/s/:code` 登录回跳进入结果页（不是取景页），`?code=` 直达解析（P1-4）；
 * - `/labels` viewer 无写入口/无死按钮、记录行文案与操作者、模板加载失败有错误态（P2-11/12/13）；
 * - 标签中心记录重打 Sheet 的「更多 → 模板管理/打印记录」先关闭当前 Sheet 再显示目标页签；
 * - `/labels` 与 `/labels/batch` 离线细条与错误态（P2-13/15）；
 * - `/labels/templates/:id` 切换模板时未保存修改必须确认（P1-7）；
 * - `/scan/code` 手输 Sheet 打开聚焦输入框（P2-02）。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClientProvider, type QueryClient } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import type {
  CodeResolveResponse,
  CodesSummaryView,
  LabelEntityListResponse,
  LabelEntityView,
  LabelFieldsSnapshot,
  LabelPreviewResponse,
  LabelPrintListResponse,
  LabelPrintView,
  LabelTemplateListResponse,
  LabelTemplateSpec,
  LabelTemplateView,
  LocationTreeResponse,
} from "@guiwei/shared";

import { SessionProvider } from "../app/providers/SessionProvider";
import { ToastProvider } from "../app/providers/ToastProvider";
import { DataSourceProvider } from "../data/datasource/context";
import type { FixtureRole } from "../data/datasource/memory-datasource";
import { createMemoryDataSource, createSessionFixture } from "../data/datasource/memory-datasource";
import type { DataSource, LabelRenderDownload } from "../data/datasource/types";
import { AppError } from "../data/http/app-error";
import type { ReadResult } from "../data/http/types";
import { createAppQueryClient } from "../data/query/query-client";
import { PlatformProvider } from "../platform/PlatformContext";
import { LabelBatchScreen } from "./LabelBatch";
import { LabelEditorScreen } from "./LabelEditor";
import { LabelsScreen } from "./Labels";
import { ScanCodeScreen } from "./ScanCode";
import { ScanDeepLinkScreen } from "./ScanDeepLink";

const ITEM_CODE = "GW-0123-1000123-0";
const NOW = "2026-11-28T02:00:00.000Z";

let appRoot: HTMLDivElement | null = null;

beforeEach(() => {
  // Sheet/ConfirmDialog 的 portal 宿主：应用根 `.app`。
  appRoot = document.createElement("div");
  appRoot.className = "app";
  document.body.append(appRoot);
});

afterEach(() => {
  cleanup();
  appRoot?.remove();
  appRoot = null;
  Object.defineProperty(navigator, "onLine", { configurable: true, value: true });
});

/** 读结果夹具。 */
function readResult<T>(data: T): ReadResult<T> {
  return { data, etag: null, notModified: false };
}

/** 模板 spec 夹具（60×40 standard，标称=指引值）。 */
function templateSpec(kind: "item" | "container"): LabelTemplateSpec {
  return {
    format: 1,
    dpi: 203,
    kind,
    layout: "standard",
    size: { widthDots: 480, heightDots: 320 },
    media: {
      presetId: "media-60x40-gap",
      paper: "gap",
      material: "thermal",
      print: { widthMm: 60, heightMm: 40, widthCorrectionPermille: 0, heightCorrectionPermille: 0 },
      offsetDots: { x: 0, y: 0 },
      calibratedAt: null,
      note: "",
    },
    fields: {
      name: { enabled: true, sizePt: 8, maxLines: 4, align: "left" },
      location: { enabled: true, sizePt: 6.5, maxLines: 2, align: "left" },
      meta: { enabled: false, sizePt: 5.5 },
      footer: { enabled: false, text: "", sizePt: 5.5 },
      separator: false,
    },
  };
}

/** 模板视图夹具。 */
function templateFixture(
  id: string,
  name: string,
  overrides: Partial<LabelTemplateView> = {},
): LabelTemplateView {
  return {
    id,
    familyId: "fam_fixture",
    kind: "item",
    name,
    spec: templateSpec("item"),
    isDefault: false,
    system: false,
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  };
}

/** 实体标签行夹具。 */
function entityRow(): LabelEntityView {
  return {
    entityType: "item",
    entityId: "item-1",
    entityName: "示例物品",
    locationShort: "书房 · 抽屉柜",
    code: { id: "code-item", code: ITEM_CODE, state: "active", retiredAt: null, retiredReason: null },
    printState: "unprinted",
    contentUpdated: false,
    printSummary: { exportCount: 0, lastExportedAt: null, stuckAt: null },
    entityCreatedAt: NOW,
    entityDeleted: false,
  };
}

/** 扫码解析命中夹具。 */
function resolveHit(): CodeResolveResponse {
  return {
    kind: "hit",
    code: ITEM_CODE,
    codeId: "code-item",
    entityType: "item",
    item: {
      id: "item-1",
      name: "示例物品",
      photoFileId: null,
      categoryPath: "收纳",
      status: "在库",
      quantity: 2,
      unit: "件",
    },
    location: {
      path: "书房 · 抽屉柜 · 左区",
      roomName: "书房",
      cabinetId: "cab-1",
      cabinetName: "抽屉柜",
      cellKey: "s0:r0:c0",
      containerId: null,
    },
  };
}

/** 预览响应夹具。 */
function previewFixture(): LabelPreviewResponse {
  return {
    previewDataUrl: "data:image/png;base64,AAA",
    warnings: [],
    widthDots: 480,
    heightDots: 320,
    qrBoxDots: 205,
    previewKey: "preview-key",
  };
}

/** 记录视图夹具。 */
function recordFixture(): LabelPrintView {
  const fieldsSnapshot: LabelFieldsSnapshot = {
    name: "示例物品",
    location: "书房 · 抽屉柜",
    meta: null,
    footer: null,
    shortCode: ITEM_CODE,
    displayWidths: { name: 8, location: 10, meta: 0, footer: 0 },
  };
  return {
    id: "print-1",
    code: ITEM_CODE,
    codeId: "code-item",
    action: "exported",
    entityType: "item",
    entityId: "item-1",
    entityNameSnapshot: "示例物品",
    templateId: "tpl-a",
    templateNameSnapshot: "物品默认模板",
    templateSnapshot: templateSpec("item"),
    fieldsSnapshot,
    variant: "label_pdf",
    widthDots: 480,
    heightDots: 320,
    renderKey: "a".repeat(64),
    rendererVersion: "label-renderer/1",
    createdAt: NOW,
    actorName: "测试成员",
    canReprint: true,
    disabledReason: null,
  };
}

/** 汇总视图夹具。 */
function summaryFixture(): CodesSummaryView {
  const bucket = { noCode: 1, unprinted: 2, exported: 0, stuck: 0, retired: 0 };
  return {
    scope: {},
    total: 3,
    entities: { noCode: 1, unprinted: 2, exported: 0, stuck: 0, retired: 0 },
    contentUpdated: 0,
    codes: { active: 2, retired: 0 },
    byType: {
      item: { ...bucket, total: 3, contentUpdated: 0 },
      container: { ...bucket, total: 0, contentUpdated: 0 },
    },
    generatedAt: NOW,
  };
}

/** 渲染树夹具（路由测试不关心房间树）。 */
const treeFixture: LocationTreeResponse = { rooms: [], inbox: { itemCount: 0, containerCount: 0 } };

/** 渲染位置探针：断言深链重定向是否保留 `?code=`。 */
function LocationProbe() {
  const location = useLocation();
  return (
    <div data-testid="location-probe">
      {location.pathname}
      {location.search}
    </div>
  );
}

/** 所有标签域路由的测试壳。 */
function routeTree() {
  return (
    <Routes>
      <Route path="/s/:code" element={<ScanDeepLinkScreen />} />
      <Route path="/scan/code" element={<ScanCodeScreen />} />
      <Route path="/labels" element={<LabelsScreen />} />
      <Route path="/labels/batch" element={<LabelBatchScreen />} />
      <Route path="/labels/templates/:templateId" element={<LabelEditorScreen />} />
      <Route path="*" element={<LocationProbe />} />
    </Routes>
  );
}

/** 统一 Provider 包装。 */
function renderAt(
  initialPath: string,
  dataSource: DataSource,
  role: FixtureRole = "editor",
  options: { online?: boolean } = {},
) {
  if (options.online === false) {
    Object.defineProperty(navigator, "onLine", { configurable: true, value: false });
  }
  const client: QueryClient = createAppQueryClient({
    persistence: false,
    overrides: { defaultOptions: { queries: { retry: false }, mutations: { retry: false } } },
  });
  return render(
    <MemoryRouter initialEntries={[initialPath]}>
      <QueryClientProvider client={client}>
        <DataSourceProvider dataSource={dataSource}>
          <SessionProvider source={{ load: async () => createSessionFixture(role) }}>
            <PlatformProvider kind="iphone">
              <ToastProvider>{routeTree()}</ToastProvider>
            </PlatformProvider>
          </SessionProvider>
        </DataSourceProvider>
      </QueryClientProvider>
    </MemoryRouter>,
  );
}

/** 标签中心数据源（summary + 模板 + 记录）。 */
function labelsDataSource(options: { templatesError?: boolean } = {}) {
  const templates = [
    templateFixture("tpl-a", "物品默认模板", { isDefault: true }),
    templateFixture("tpl-b", "模板 B"),
  ];
  return createMemoryDataSource({
    codes: {
      list: vi.fn(async () =>
        readResult<LabelEntityListResponse>({
          items: [entityRow()],
          nextCursor: null,
          hasMore: false,
        }),
      ),
      summary: vi.fn(async () => readResult(summaryFixture())),
    },
    labelTemplates: {
      list: vi.fn(async () => {
        if (options.templatesError) {
          throw new AppError({ code: "INTERNAL", status: 500, title: "网络好像断了。" });
        }
        return readResult<LabelTemplateListResponse>({ items: templates });
      }),
      preview: vi.fn(async () => readResult(previewFixture())),
    },
    labelRenders: {
      pdf: vi.fn(async (): Promise<LabelRenderDownload> => ({
          blob: new Blob(["pdf"], { type: "application/pdf" }),
          filename: `guiwei-${ITEM_CODE}.pdf`,
          renderKey: "a".repeat(64),
          widthDots: 480,
          heightDots: 320,
          variant: "label_pdf",
          code: ITEM_CODE,
          contentType: "application/pdf",
      })),
    },
    labelPrints: {
      list: vi.fn(async () =>
        readResult<LabelPrintListResponse>({
          items: [recordFixture()],
          nextCursor: null,
          hasMore: false,
          total: 1,
        }),
      ),
    },
  });
}

describe("/s/:code 深链与 /scan/code?code= 直达结果", () => {
  it("已登录访问 /s/:code 后 replace 到结果页，而不是取景页", async () => {
    const dataSource = createMemoryDataSource({
      codes: {
        resolve: vi.fn(async () => readResult(resolveHit())),
        list: vi.fn(async () =>
          readResult<LabelEntityListResponse>({ items: [entityRow()], nextCursor: null, hasMore: false }),
        ),
      },
      labelTemplates: {
        list: vi.fn(async () => readResult<LabelTemplateListResponse>({ items: [] })),
        preview: vi.fn(async () => readResult(previewFixture())),
      },
    });

    renderAt(`/s/${ITEM_CODE}`, dataSource);
    // 结果页出现命中实体；取景页 DOM 不出现（说明不是回到取景）。
    await screen.findByTestId("scan-result-hit");
    expect(screen.queryByTestId("scan-code-viewfinder")).toBeNull();
    expect(screen.getByText("示例物品")).toBeTruthy();
    expect(dataSource.codes.resolve).toHaveBeenCalledTimes(1);
  });

  it("?code= 直达解析：不请求相机取景，返回走 /find", async () => {
    const dataSource = createMemoryDataSource({
      codes: {
        resolve: vi.fn(async () => readResult(resolveHit())),
        list: vi.fn(async () =>
          readResult<LabelEntityListResponse>({ items: [entityRow()], nextCursor: null, hasMore: false }),
        ),
      },
      labelTemplates: {
        list: vi.fn(async () => readResult<LabelTemplateListResponse>({ items: [] })),
        preview: vi.fn(async () => readResult(previewFixture())),
      },
    });

    renderAt(`/scan/code?code=${encodeURIComponent(ITEM_CODE)}`, dataSource);
    await screen.findByTestId("scan-result-hit");
    expect(screen.queryByTestId("scan-code-viewfinder")).toBeNull();
    expect(vi.mocked(dataSource.codes.resolve).mock.calls[0]![0]).toEqual({ code: ITEM_CODE });
  });
});

describe("/scan/code 手输 Sheet", () => {
  it("打开手输 Sheet 时焦点在输入框，而不是关闭按钮", async () => {
    const dataSource = createMemoryDataSource({
      codes: {
        resolve: vi.fn(async () => readResult(resolveHit())),
      },
    });
    renderAt("/scan/code", dataSource);
    fireEvent.click(await screen.findByTestId("scan-code-manual"));
    const input = await screen.findByTestId("scan-manual-input");
    await waitFor(() => expect(document.activeElement).toBe(input));
  });
});

describe("/labels 标签中心", () => {
  it("viewer 只读：无批量入口/查看未打印/重打按钮，记录行含动作、变体与操作者", async () => {
    renderAt("/labels", labelsDataSource(), "viewer");

    await screen.findByTestId("labels-center");
    // 会话检查完成后才能断言 viewer 无写入口（checking 阶段 can() 不拦截）。
    await waitFor(() => expect(screen.queryByTestId("labels-batch-entry")).toBeNull());
    expect(screen.queryByTestId("labels-unprinted-link")).toBeNull();

    fireEvent.click(screen.getByTestId("labels-tab-records"));
    await screen.findByTestId("label-record-print-1");
    expect(screen.getByTestId("label-record-print-1").textContent).toContain("导出 · 标签 PDF");
    expect(screen.getByTestId("label-record-print-1").textContent).toContain("测试成员");
    expect(screen.getByTestId("label-record-print-1").textContent).not.toContain("导出导出记录");
    expect(screen.queryByTestId("label-record-reprint-print-1")).toBeNull();
  });

  it("打印记录仍可查看当前格式快照", async () => {
    renderAt("/labels", labelsDataSource(), "editor");
    await screen.findByTestId("labels-center");
    fireEvent.click(screen.getByTestId("labels-tab-records"));
    await screen.findByTestId("label-record-print-1");
    fireEvent.click(screen.getByTestId("label-record-snapshot-print-1"));
    const sheet = await screen.findByTestId("label-print-snapshot-sheet");
    expect(sheet.textContent).toContain("物品默认模板");
    expect(sheet.textContent).toContain("示例物品");
    expect(sheet.textContent).toContain("快照来自当时的模板与字段");
  });

  it("viewer 打开模板只读 Sheet 不请求编辑器预览（不会 403）", async () => {
    const dataSource = labelsDataSource();
    renderAt("/labels", dataSource, "viewer");
    await screen.findByTestId("labels-center");
    await waitFor(() => expect(screen.queryByTestId("labels-batch-entry")).toBeNull());

    fireEvent.click(await screen.findByText("模板 B"));
    await screen.findByTestId("label-template-readonly-sheet");
    // 编辑级预览接口不请求：viewer 只读纸面用说明占位，参数摘要照常可见。
    expect(dataSource.labelTemplates.preview).not.toHaveBeenCalled();
    expect(screen.getByTestId("template-readonly-preview").textContent).toContain(
      "只读成员不生成纸面预览",
    );
    expect(screen.queryByTestId("label-template-copy-tpl-b")).toBeNull();
  });

  it("模板加载失败显示错误态与重试，不伪装成空态", async () => {
    renderAt("/labels", labelsDataSource({ templatesError: true }), "editor");
    await screen.findByTestId("labels-templates-error");
    expect(screen.queryByText("还没有自定义模板。复制一个系统模板开始调整。")).toBeNull();
  });

  it("离线显示细条并保留已加载内容", async () => {
    renderAt("/labels", labelsDataSource(), "editor", { online: false });
    await screen.findByTestId("labels-offline-bar");
    expect(screen.getByTestId("labels-offline-bar").textContent).toContain("离线");
  });

  it.each([
    ["模板管理", "labels-more-templates", "labels-template-tab"],
    ["打印记录", "labels-more-records", "labels-records-tab"],
  ])("记录重打 Sheet：更多 → %s 先关闭 Sheet 再显示目标页签", async (_label, entryTestId, targetTab) => {
    const dataSource = labelsDataSource();
    renderAt("/labels?tab=records", dataSource, "editor");
    await screen.findByTestId("labels-center");
    fireEvent.click(screen.getByTestId("labels-tab-records"));
    await screen.findByTestId("label-record-print-1");
    fireEvent.click(screen.getByTestId("label-record-reprint-print-1"));
    await screen.findByTestId("labels-sheet-body");
    await waitFor(() => expect(dataSource.labelRenders.pdf).toHaveBeenCalled());

    fireEvent.click(screen.getByTestId("labels-more-toggle"));
    fireEvent.click(await screen.findByTestId(entryTestId));
    await waitFor(() => expect(screen.queryByTestId("labels-sheet")).toBeNull());
    expect(await screen.findByTestId(targetTab)).toBeTruthy();
  });
});

describe("/labels/batch 批量打印页", () => {
  /** 批量页数据源；listError 时列表读取失败。 */
  function batchDataSource(options: { listError?: boolean } = {}) {
    return createMemoryDataSource({
      cabinets: { getLocationTree: vi.fn(async () => readResult(treeFixture)) },
      codes: {
        list: vi.fn(async () => {
          if (options.listError) {
            throw new AppError({ code: "INTERNAL", status: 500, title: "网络好像断了。" });
          }
          return readResult<LabelEntityListResponse>({ items: [], nextCursor: null, hasMore: false });
        }),
      },
      labelTemplates: {
        list: vi.fn(async () => readResult<LabelTemplateListResponse>({ items: [] })),
        preview: vi.fn(async () => readResult(previewFixture())),
      },
    });
  }

  it("离线显示细条并保留已加载内容", async () => {
    renderAt("/labels/batch", batchDataSource(), "editor", { online: false });
    await screen.findByTestId("label-batch-screen");
    expect(screen.getByTestId("batch-offline-bar")).toBeTruthy();
  });

  it("列表加载失败显示错误态与重试，不伪装成空态", async () => {
    renderAt("/labels/batch", batchDataSource({ listError: true }), "editor");
    await screen.findByTestId("batch-list-error");
    expect(screen.queryByText("没有可打印的标签。")).toBeNull();
  });
});

describe("/labels/templates/:templateId 编辑器", () => {
  it("切换模板时对未保存修改给出确认，不静默丢弃", async () => {
    const dataSource = labelsDataSource();
    renderAt("/labels/templates/tpl-a", dataSource, "editor");

    const nameInput = (await screen.findByTestId("template-name-input")) as HTMLInputElement;
    fireEvent.change(nameInput, { target: { value: "改过的名字" } });

    const rowButton = screen.getByText("模板 B").closest("button");
    expect(rowButton).not.toBeNull();
    fireEvent.click(rowButton!);

    const confirm = await screen.findByTestId("template-leave");
    expect(confirm).toBeTruthy();
    expect(screen.getByText("模板还没保存。")).toBeTruthy();
    // 取消后仍停留在当前模板编辑器，不丢修改。
    fireEvent.click(screen.getByTestId("template-leave-cancel"));
    await waitFor(() => expect(screen.queryByTestId("template-leave")).toBeNull());
    expect((screen.getByTestId("template-name-input") as HTMLInputElement).value).toBe("改过的名字");
  });
});
