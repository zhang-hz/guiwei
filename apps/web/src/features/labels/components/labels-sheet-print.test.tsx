// @vitest-environment jsdom
/**
 * 单件标签 Sheet 主操作测试：后台预生成 PDF、单击系统分享、降级下载、失败重试与旧入口移除。
 *
 * 覆盖：
 * - 打开即后台预生成并缓存 PDF（0 写）；准备完成前主按钮加载/禁用；
 * - 单击在同一用户手势内同步构造 PDF File 并调用系统分享；成功写 shared + label_pdf 且可再次打印；
 * - 分享结果异步返回期间实体行换码，记录仍使用生成字节时的码/模板/模式快照；
 * - 模板切换作废旧 PDF，过期响应不得覆盖新结果；位置切换在位置打印测试中覆盖；
 * - 取消不写记录不报错；其它分享失败可见错误并可重试且不降级下载；
 * - 浏览器明确不支持分享文件时同步降级下载同一 PDF 并写 exported + label_pdf；
 * - 准备失败可见错误与重试；分享/下载后记录失败分别明示但不冒充成功；409 由渲染键失效测试覆盖；
 * - 旧按钮/汉码 App 指引不存在；
 * - 「标签贴好了」条件与 stuck 记录保留；更多入口在跳转前关闭 Sheet。
 *
 * 边界：只驱动单件 `LabelsSheet` 与其内存数据源；不测批量页、模板编辑器与真实浏览器分享。
 * 依赖方向：测试依赖组件、Provider、内存 DataSource；通过 mock 替换 file-actions 的系统调用，
 * 不反向进入生产代码。
 * 关键不变量：预生成/分享/下载/记录使用同一份字节与快照；取消不写记录；降级下载只在浏览器
 * 明确不支持分享文件时发生。
 */
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClientProvider, type QueryClient } from "@tanstack/react-query";
import { MemoryRouter, useLocation } from "react-router-dom";
import type {
  CreateLabelPrintRequest,
  CreateLabelPrintResponse,
  LabelEntityListResponse,
  LabelEntityView,
  LabelFieldsSnapshot,
  LabelPreviewResponse,
  LabelPrintView,
  LabelTemplateListResponse,
  LabelTemplateSpec,
  LabelTemplateView,
} from "@guiwei/shared";

import { SessionProvider } from "../../../app/providers/SessionProvider";
import { ToastProvider } from "../../../app/providers/ToastProvider";
import { DataSourceProvider } from "../../../data/datasource/context";
import { createMemoryDataSource, createSessionFixture } from "../../../data/datasource/memory-datasource";
import type { DataSource, LabelRenderDownload } from "../../../data/datasource/types";
import { AppError } from "../../../data/http/app-error";
import type { ReadResult, WriteResult } from "../../../data/http/types";
import { createAppQueryClient } from "../../../data/query/query-client";
import { PlatformProvider } from "../../../platform/PlatformContext";
import { LabelsSheet } from "./LabelsSheet";

const harness = vi.hoisted(() => ({
  canShare: true,
  saveBlob: vi.fn(),
  shareFiles: vi.fn(async (_files: File[]): Promise<"shared" | "cancelled" | "blocked"> => "shared"),
}));

vi.mock("../file-actions", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../file-actions")>();
  return {
    ...actual,
    canShareFiles: () => harness.canShare,
    saveBlob: harness.saveBlob,
    shareFiles: harness.shareFiles,
  };
});

beforeEach(() => {
  document.body.innerHTML = '<div class="app"></div>';
  Object.defineProperty(navigator, "onLine", { configurable: true, value: true });
  harness.canShare = true;
  harness.saveBlob.mockClear();
  harness.shareFiles.mockReset();
  harness.shareFiles.mockResolvedValue("shared" as const);
});
afterEach(() => {
  cleanup();
  document.body.innerHTML = "";
  Object.defineProperty(navigator, "onLine", { configurable: true, value: true });
});

const NOW = "2026-11-28T02:00:00.000Z";
const ITEM_CODE = "GW-0123-1000123-0";
const RENDER_KEY = "a".repeat(64);

/** 读结果夹具。 */
function readResult<T>(data: T): ReadResult<T> {
  return { data, etag: null, notModified: false };
}

/** 写结果夹具。 */
function writeResult<T>(data: T): WriteResult<T> {
  return { data, etag: null, replayed: false };
}

/** 模板 spec 夹具（60×40 standard）。 */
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
  kind: "item" | "container",
  overrides: Partial<LabelTemplateView> = {},
): LabelTemplateView {
  return {
    id,
    familyId: "fam_fixture",
    kind,
    name: kind === "item" ? "物品标准模板" : "收纳盒标准模板",
    spec: templateSpec(kind),
    isDefault: false,
    system: true,
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  };
}

/** 实体标签行夹具（active 码）。 */
function entityRow(
  entityType: "item" | "container",
  entityId: string,
  codeId: string,
  code: string,
  entityName: string,
): LabelEntityView {
  return {
    entityType,
    entityId,
    entityName,
    locationShort: "书房 · 抽屉柜",
    code: { id: codeId, code, state: "active", retiredAt: null, retiredReason: null },
    printState: "unprinted",
    contentUpdated: false,
    printSummary: { exportCount: 0, lastExportedAt: null, stuckAt: null },
    entityCreatedAt: NOW,
    entityDeleted: false,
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
    templateId: "tpl-default",
    templateNameSnapshot: "物品默认模板",
    templateSnapshot: templateSpec("item"),
    fieldsSnapshot,
    variant: "label_pdf",
    widthDots: 480,
    heightDots: 320,
    renderKey: RENDER_KEY,
    rendererVersion: "label-renderer/1",
    createdAt: NOW,
    actorName: "测试成员",
    canReprint: true,
    disabledReason: null,
  };
}

/** 渲染下载夹具（单件 PDF）。 */
function downloadFixture(overrides: Partial<LabelRenderDownload> = {}): LabelRenderDownload {
  return {
    blob: new Blob(["pdf-bytes"], { type: "application/pdf" }),
    filename: `guiwei-${ITEM_CODE}.pdf`,
    renderKey: RENDER_KEY,
    widthDots: 480,
    heightDots: 320,
    variant: "label_pdf",
    code: ITEM_CODE,
    contentType: "application/pdf",
    ...overrides,
  };
}

/** 可手动结算的异步结果。 */
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}

/** 统一 Provider 包装。 */
function renderInApp(
  ui: React.ReactElement,
  dataSource: DataSource,
  role: "owner" | "editor" | "viewer" = "editor",
) {
  const client: QueryClient = createAppQueryClient({
    persistence: false,
    overrides: { defaultOptions: { queries: { retry: false }, mutations: { retry: false } } },
  });
  const result = render(
    <MemoryRouter initialEntries={["/"]}>
      <QueryClientProvider client={client}>
        <DataSourceProvider dataSource={dataSource}>
          <SessionProvider source={{ load: async () => createSessionFixture(role) }}>
            <PlatformProvider kind="iphone">
              <ToastProvider>{ui}</ToastProvider>
            </PlatformProvider>
          </SessionProvider>
        </DataSourceProvider>
      </QueryClientProvider>
    </MemoryRouter>,
  );
  return { client, ...result };
}

/** 单件 Sheet 数据源：默认 + 备用物品模板；`pdf` 可注入预生成返回。 */
function sheetDataSource(
  options: {
    pdf?: (codeId: string) => Promise<LabelRenderDownload>;
    row?: Partial<LabelEntityView>;
    create?: () => Promise<WriteResult<CreateLabelPrintResponse>>;
  } = {},
) {
  const defaultTemplate = templateFixture("tpl-default", "item", {
    name: "物品默认模板",
    isDefault: false,
    system: true,
  });
  const altTemplate = templateFixture("tpl-alt", "item", { name: "物品备用模板" });
  const row: LabelEntityView = {
    ...entityRow("item", "item-1", "code-item", ITEM_CODE, "示例物品"),
    ...options.row,
  };
  const dataSource = createMemoryDataSource({
    codes: {
      list: vi.fn(async () =>
        readResult<LabelEntityListResponse>({ items: [row], nextCursor: null, hasMore: false }),
      ),
    },
    labelTemplates: {
      list: vi.fn(async () =>
        readResult<LabelTemplateListResponse>({ items: [defaultTemplate, altTemplate] }),
      ),
      preview: vi.fn(async () => readResult(previewFixture())),
    },
    labelRenders: {
      pdf: vi.fn(options.pdf ?? (async () => downloadFixture())),
    },
    labelPrints: {
      create: vi.fn(
        options.create ??
          (async () => writeResult<CreateLabelPrintResponse>({ items: [recordFixture()] })),
      ),
    },
  });
  return { dataSource, defaultTemplate, altTemplate };
}

/** 渲染单件标签 Sheet。 */
function renderSheet(dataSource: DataSource) {
  return renderInApp(
    <LabelsSheet
      open
      context={{ entityType: "item", entityId: "item-1", entityName: "示例物品" }}
      canWrite
      onClose={() => undefined}
    />,
    dataSource,
  );
}

/** 等待主按钮可用（预生成完成）。 */
async function waitPrintable(): Promise<HTMLButtonElement> {
  await waitFor(() => expect(screen.getByTestId("labels-print").hasAttribute("disabled")).toBe(false));
  return screen.getByTestId("labels-print") as HTMLButtonElement;
}

describe("标签 Sheet：后台预生成与单击分享", () => {
  it("打开即后台预生成并缓存 PDF；准备完成前主按钮加载/禁用，不分享也不写记录", async () => {
    const pending = deferred<LabelRenderDownload>();
    const { dataSource } = sheetDataSource({ pdf: () => pending.promise });
    renderSheet(dataSource);

    await screen.findByTestId("labels-sheet-body");
    await waitFor(() => expect(dataSource.labelRenders.pdf).toHaveBeenCalledTimes(1));
    expect(vi.mocked(dataSource.labelRenders.pdf).mock.calls[0]![1]).toEqual({
      templateId: "tpl-default",
      locationPrint: "auto",
    });
    await waitFor(() => {
      const button = screen.getByTestId("labels-print");
      expect(button.hasAttribute("disabled")).toBe(true);
      expect(button.textContent).toContain("正在准备…");
    });

    fireEvent.click(screen.getByTestId("labels-print"));
    expect(harness.shareFiles).not.toHaveBeenCalled();
    expect(harness.saveBlob).not.toHaveBeenCalled();
    expect(dataSource.labelPrints.create).not.toHaveBeenCalled();

    await act(async () => {
      pending.resolve(downloadFixture());
    });
    await waitPrintable();
    expect(screen.getByTestId("labels-print").textContent).toContain("打印标签");
    expect(dataSource.labelRenders.pdf).toHaveBeenCalledTimes(1);
    expect(harness.shareFiles).not.toHaveBeenCalled();
    expect(dataSource.labelPrints.create).not.toHaveBeenCalled();
  });

  it("单击同步调用分享；成功后写 shared + label_pdf，按钮保持可用可再次打印", async () => {
    const { dataSource } = sheetDataSource();
    renderSheet(dataSource);

    await screen.findByTestId("labels-sheet-body");
    await waitFor(() => expect(dataSource.labelRenders.pdf).toHaveBeenCalledTimes(1));
    await waitPrintable();

    fireEvent.click(screen.getByTestId("labels-print"));
    // 不 await 任何异步结果，分享必须已在同一手势链内被调用，且没有重新请求 PDF。
    expect(harness.shareFiles).toHaveBeenCalledTimes(1);
    const file = harness.shareFiles.mock.calls[0]![0][0] as File;
    expect(file.name).toBe(`guiwei-${ITEM_CODE}.pdf`);
    expect(file.type).toBe("application/pdf");
    expect(dataSource.labelRenders.pdf).toHaveBeenCalledTimes(1);

    await waitFor(() => expect(dataSource.labelPrints.create).toHaveBeenCalledTimes(1));
    const createInput = vi.mocked(dataSource.labelPrints.create).mock
      .calls[0]![0] as CreateLabelPrintRequest;
    expect(createInput).toMatchObject({
      action: "shared",
      variant: "label_pdf",
      templateId: "tpl-default",
      locationPrint: "auto",
      items: [{ codeId: "code-item", renderKey: RENDER_KEY }],
    });
    expect(harness.saveBlob).not.toHaveBeenCalled();
    await waitPrintable();
    expect(screen.getByTestId("labels-sheet-notice").textContent).toContain("已分享");

    fireEvent.click(screen.getByTestId("labels-print"));
    expect(harness.shareFiles).toHaveBeenCalledTimes(2);
    await waitFor(() => expect(dataSource.labelPrints.create).toHaveBeenCalledTimes(2));
    expect(dataSource.labelRenders.pdf).toHaveBeenCalledTimes(1);
  });

  it("离线打开不预生成 PDF、不显示主操作", async () => {
    Object.defineProperty(navigator, "onLine", { configurable: true, value: false });
    const { dataSource } = sheetDataSource();
    renderSheet(dataSource);

    await screen.findByTestId("labels-sheet-offline");
    expect(dataSource.labelRenders.pdf).not.toHaveBeenCalled();
    expect(screen.queryByTestId("labels-print")).toBeNull();
    expect(screen.queryByTestId("labels-sheet-error")).toBeNull();
  });

  it("切换模板立即作废旧 PDF；旧请求的过期响应不得覆盖新模板结果", async () => {
    const pending: Array<ReturnType<typeof deferred<LabelRenderDownload>>> = [];
    const pdf = () => {
      const request = deferred<LabelRenderDownload>();
      pending.push(request);
      return request.promise;
    };
    const { dataSource } = sheetDataSource({ pdf });
    renderSheet(dataSource);

    await screen.findByTestId("labels-sheet-body");
    await waitFor(() => expect(dataSource.labelRenders.pdf).toHaveBeenCalledTimes(1));
    expect(vi.mocked(dataSource.labelRenders.pdf).mock.calls[0]![1]).toEqual({
      templateId: "tpl-default",
      locationPrint: "auto",
    });

    fireEvent.click(await screen.findByTestId("labels-template-tpl-alt"));
    expect(screen.getByTestId("labels-print").hasAttribute("disabled")).toBe(true);
    fireEvent.click(screen.getByTestId("labels-print"));
    expect(harness.shareFiles).not.toHaveBeenCalled();
    await waitFor(() => expect(dataSource.labelRenders.pdf).toHaveBeenCalledTimes(2));
    expect(vi.mocked(dataSource.labelRenders.pdf).mock.calls[1]![1]).toEqual({
      templateId: "tpl-alt",
      locationPrint: "auto",
    });

    await act(async () => {
      pending[1]!.resolve(
        downloadFixture({ filename: "alt.pdf", renderKey: "b".repeat(64) }),
      );
    });
    await waitPrintable();
    await act(async () => {
      pending[0]!.resolve(downloadFixture({ filename: "default.pdf" }));
    });
    expect(screen.queryByTestId("labels-sheet-error")).toBeNull();
    expect(screen.queryByTestId("labels-sheet-prepare-error")).toBeNull();

    fireEvent.click(screen.getByTestId("labels-print"));
    expect(harness.shareFiles).toHaveBeenCalledTimes(1);
    const file = harness.shareFiles.mock.calls[0]![0][0] as File;
    expect(file.name).toBe("alt.pdf");
    await waitFor(() => expect(dataSource.labelPrints.create).toHaveBeenCalledTimes(1));
    const createInput = vi.mocked(dataSource.labelPrints.create).mock
      .calls[0]![0] as CreateLabelPrintRequest;
    expect(createInput.templateId).toBe("tpl-alt");
    expect(createInput.items?.[0]).toEqual({ codeId: "code-item", renderKey: "b".repeat(64) });
  });

  it("分享是异步结果：期间实体行换码也不改写到新码，记录沿用生成字节时的快照", async () => {
    const share = deferred<"shared">();
    harness.shareFiles.mockReturnValueOnce(share.promise);
    const { dataSource } = sheetDataSource({
      pdf: async (codeId) =>
        codeId === "code-item"
          ? downloadFixture()
          : downloadFixture({ filename: "new.pdf", renderKey: "b".repeat(64) }),
    });
    let currentRow = entityRow("item", "item-1", "code-item", ITEM_CODE, "示例物品");
    vi.mocked(dataSource.codes.list).mockImplementation(async () =>
      readResult<LabelEntityListResponse>({ items: [currentRow], nextCursor: null, hasMore: false }),
    );
    const { client } = renderSheet(dataSource);

    await screen.findByTestId("labels-sheet-body");
    await waitPrintable();
    fireEvent.click(screen.getByTestId("labels-print"));
    expect(harness.shareFiles).toHaveBeenCalledTimes(1);

    currentRow = entityRow("item", "item-1", "code-new", "GW-0124-1000124-0", "示例物品");
    await act(async () => {
      await client.invalidateQueries();
    });
    await waitFor(() =>
      expect(dataSource.labelRenders.pdf).toHaveBeenCalledWith("code-new", {
        templateId: "tpl-default",
        locationPrint: "auto",
      }),
    );

    share.resolve("shared");
    await waitFor(() => expect(dataSource.labelPrints.create).toHaveBeenCalledTimes(1));
    const createInput = vi.mocked(dataSource.labelPrints.create).mock
      .calls[0]![0] as CreateLabelPrintRequest;
    expect(createInput.action).toBe("shared");
    expect(createInput.variant).toBe("label_pdf");
    expect(createInput.templateId).toBe("tpl-default");
    expect(createInput.locationPrint).toBe("auto");
    expect(createInput.items).toEqual([{ codeId: "code-item", renderKey: RENDER_KEY }]);
  });
});

describe("标签 Sheet：分享结果与降级", () => {
  it("取消分享不写记录不报错，按钮仍可再次打印", async () => {
    harness.shareFiles.mockResolvedValueOnce("cancelled").mockResolvedValueOnce("shared");
    const { dataSource } = sheetDataSource();
    renderSheet(dataSource);
    await screen.findByTestId("labels-sheet-body");
    await waitPrintable();

    fireEvent.click(screen.getByTestId("labels-print"));
    expect(harness.shareFiles).toHaveBeenCalledTimes(1);
    await waitPrintable();
    expect(screen.queryByTestId("labels-sheet-error")).toBeNull();
    expect(screen.queryByTestId("labels-sheet-notice")).toBeNull();
    expect(dataSource.labelPrints.create).not.toHaveBeenCalled();
    expect(harness.saveBlob).not.toHaveBeenCalled();

    fireEvent.click(screen.getByTestId("labels-print"));
    expect(harness.shareFiles).toHaveBeenCalledTimes(2);
    await waitFor(() => expect(dataSource.labelPrints.create).toHaveBeenCalledTimes(1));
  });

  it("明确不支持分享文件时同步下载同一 PDF，写 exported + label_pdf 并显示说明", async () => {
    harness.canShare = false;
    const download = downloadFixture({ filename: "fallback.pdf", renderKey: "c".repeat(64) });
    const { dataSource } = sheetDataSource({ pdf: async () => download });
    renderSheet(dataSource);
    await screen.findByTestId("labels-sheet-body");
    await waitPrintable();

    fireEvent.click(screen.getByTestId("labels-print"));
    expect(harness.saveBlob).toHaveBeenCalledTimes(1);
    expect(harness.saveBlob).toHaveBeenCalledWith(download.blob, download.filename);
    expect(harness.shareFiles).not.toHaveBeenCalled();
    const notice = await screen.findByTestId("labels-sheet-notice");
    expect(notice.textContent).toContain("不能直接分享");
    expect(notice.textContent).toContain("下载");

    await waitFor(() => expect(dataSource.labelPrints.create).toHaveBeenCalledTimes(1));
    const createInput = vi.mocked(dataSource.labelPrints.create).mock
      .calls[0]![0] as CreateLabelPrintRequest;
    expect(createInput).toMatchObject({
      action: "exported",
      variant: "label_pdf",
      templateId: "tpl-default",
      locationPrint: "auto",
      items: [{ codeId: "code-item", renderKey: "c".repeat(64) }],
    });
    expect(screen.queryByTestId("labels-sheet-error")).toBeNull();
    await waitPrintable();
  });

  it("其它分享失败给可见错误与重试，不降级下载也不写记录", async () => {
    harness.shareFiles.mockResolvedValueOnce("blocked").mockResolvedValueOnce("shared");
    const { dataSource } = sheetDataSource();
    renderSheet(dataSource);
    await screen.findByTestId("labels-sheet-body");
    await waitPrintable();

    fireEvent.click(screen.getByTestId("labels-print"));
    expect(harness.shareFiles).toHaveBeenCalledTimes(1);
    const errorBox = await screen.findByTestId("labels-sheet-error");
    expect(errorBox.textContent).toContain("分享没有成功");
    expect(dataSource.labelPrints.create).not.toHaveBeenCalled();
    expect(harness.saveBlob).not.toHaveBeenCalled();
    await waitPrintable();

    fireEvent.click(screen.getByTestId("labels-print"));
    expect(harness.shareFiles).toHaveBeenCalledTimes(2);
    await waitFor(() => expect(dataSource.labelPrints.create).toHaveBeenCalledTimes(1));
    expect(screen.queryByTestId("labels-sheet-error")).toBeNull();
    expect(harness.saveBlob).not.toHaveBeenCalled();
  });

  it("分享成功但记录失败：显示「已分享，但记录失败」，不冒充成功且可再次打印补记", async () => {
    let attempts = 0;
    const { dataSource } = sheetDataSource({
      create: async () => {
        attempts += 1;
        if (attempts === 1) {
          throw new AppError({ code: "INTERNAL", status: 500, title: "服务暂时不可用。" });
        }
        return writeResult<CreateLabelPrintResponse>({ items: [recordFixture()] });
      },
    });
    renderSheet(dataSource);
    await screen.findByTestId("labels-sheet-body");
    await waitPrintable();

    fireEvent.click(screen.getByTestId("labels-print"));
    expect(harness.shareFiles).toHaveBeenCalledTimes(1);
    const errorBox = await screen.findByTestId("labels-sheet-error");
    expect(errorBox.textContent).toContain("已分享，但记录失败");
    expect(screen.queryByTestId("labels-sheet-notice")).toBeNull();
    expect(harness.saveBlob).not.toHaveBeenCalled();
    await waitPrintable();

    fireEvent.click(screen.getByTestId("labels-print"));
    expect(harness.shareFiles).toHaveBeenCalledTimes(2);
    await waitFor(() => expect(dataSource.labelPrints.create).toHaveBeenCalledTimes(2));
    expect(screen.queryByTestId("labels-sheet-error")).toBeNull();
    expect(screen.getByTestId("labels-sheet-notice").textContent).toContain("已分享");
  });

  it("降级下载后记录失败：显示「已生成，但记录失败」，下载说明仍保留", async () => {
    harness.canShare = false;
    let attempts = 0;
    const { dataSource } = sheetDataSource({
      create: async () => {
        attempts += 1;
        if (attempts === 1) {
          throw new AppError({ code: "INTERNAL", status: 500, title: "服务暂时不可用。" });
        }
        return writeResult<CreateLabelPrintResponse>({ items: [recordFixture()] });
      },
    });
    renderSheet(dataSource);
    await screen.findByTestId("labels-sheet-body");
    await waitPrintable();

    fireEvent.click(screen.getByTestId("labels-print"));
    expect(harness.saveBlob).toHaveBeenCalledTimes(1);
    const errorBox = await screen.findByTestId("labels-sheet-error");
    expect(errorBox.textContent).toContain("已生成，但记录失败");
    expect(screen.getByTestId("labels-sheet-notice").textContent).toContain("不能直接分享");
    await waitPrintable();

    fireEvent.click(screen.getByTestId("labels-print"));
    expect(harness.saveBlob).toHaveBeenCalledTimes(2);
    await waitFor(() => expect(dataSource.labelPrints.create).toHaveBeenCalledTimes(2));
    expect(screen.queryByTestId("labels-sheet-error")).toBeNull();
  });

  it("准备失败显示错误与重试；重试成功后主按钮可用并可分享", async () => {
    let attempts = 0;
    const { dataSource } = sheetDataSource({
      pdf: async () => {
        attempts += 1;
        if (attempts === 1) {
          throw new AppError({
            code: "LABEL_RENDER_FAILED",
            status: 422,
            title: "标签没有生成成功。",
          });
        }
        return downloadFixture();
      },
    });
    renderSheet(dataSource);

    const errorBox = await screen.findByTestId("labels-sheet-prepare-error");
    expect(errorBox.textContent).toContain("标签还没有准备好");
    expect(errorBox.textContent).toContain("标签没有生成成功");
    expect(screen.getByTestId("labels-print").hasAttribute("disabled")).toBe(true);
    expect(screen.getByTestId("labels-print").textContent).toContain("打印标签");
    expect(dataSource.labelPrints.create).not.toHaveBeenCalled();
    expect(harness.shareFiles).not.toHaveBeenCalled();

    fireEvent.click(screen.getByTestId("labels-prepare-retry"));
    await waitFor(() => expect(dataSource.labelRenders.pdf).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.queryByTestId("labels-sheet-prepare-error")).toBeNull());
    await waitPrintable();
    expect(dataSource.labelPrints.create).not.toHaveBeenCalled();

    fireEvent.click(screen.getByTestId("labels-print"));
    expect(harness.shareFiles).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(dataSource.labelPrints.create).toHaveBeenCalledTimes(1));
  });
});

describe("标签 Sheet：保留动作与入口清理", () => {
  it("只保留一个「打印标签」主操作；旧 PDF/PNG 按钮与汉码 App 指引不存在", async () => {
    const { dataSource } = sheetDataSource();
    renderSheet(dataSource);
    await screen.findByTestId("labels-sheet-body");
    await waitPrintable();

    for (const oldTestId of ["labels-pdf", "labels-png", "labels-share", "labels-save-png", "print-guide-sheet"]) {
      expect(screen.queryByTestId(oldTestId)).toBeNull();
    }
    for (const oldText of [
      "导出 PDF",
      "下载 PNG",
      "保存 PNG",
      "下载打印 PDF",
      "生成标签图片",
      "分享标签图片",
      "在汉码 App 里打印",
    ]) {
      expect(screen.queryByText(oldText)).toBeNull();
    }
    expect(screen.getByTestId("labels-print").textContent).toContain("打印标签");
    expect(screen.getByTestId("labels-more-toggle").textContent).toContain("更多");
  });

  it("「标签贴好了」仅在已有导出/分享记录状态出现，确认写 stuck", async () => {
    const { dataSource } = sheetDataSource({ row: { printState: "exported" } });
    renderSheet(dataSource);
    await screen.findByTestId("labels-sheet-body");
    await waitPrintable();

    fireEvent.click(screen.getByTestId("labels-confirm-stuck"));
    fireEvent.click(await screen.findByTestId("labels-stuck-confirm-confirm"));
    await waitFor(() => expect(dataSource.labelPrints.create).toHaveBeenCalledTimes(1));
    const createInput = vi.mocked(dataSource.labelPrints.create).mock
      .calls[0]![0] as CreateLabelPrintRequest;
    expect(createInput.action).toBe("stuck");
    expect(createInput.variant).toBeUndefined();
    expect(createInput.templateId).toBeUndefined();
    expect(createInput.locationPrint).toBeUndefined();
    expect(createInput.items).toEqual([{ codeId: "code-item" }]);
    await waitFor(() => expect(screen.queryByTestId("labels-stuck-confirm-confirm")).toBeNull());
    expect(screen.getByTestId("labels-sheet-notice").textContent).toContain("已记录为已贴好");
  });
});

/** 独立父级壳：Sheet 与路由探针同层，验证关闭与跳转的先后契约。 */
function SheetNavigationHarness({ onClose }: { onClose?: () => void }) {
  const [open, setOpen] = useState(true);
  const location = useLocation();
  return (
    <>
      <LabelsSheet
        open={open}
        context={{ entityType: "item", entityId: "item-1", entityName: "示例物品" }}
        canWrite
        onClose={() => {
          setOpen(false);
          onClose?.();
        }}
      />
      <div data-testid="sheet-route">
        {location.pathname}
        {location.search}
      </div>
    </>
  );
}

describe("标签 Sheet：更多入口导航", () => {
  it.each([
    ["模板管理", "templates", "labels-more-templates"],
    ["打印记录", "records", "labels-more-records"],
  ])("更多 → %s 先关闭当前 Sheet 再跳转", async (_label, tab, testId) => {
    const onClose = vi.fn();
    const { dataSource } = sheetDataSource();
    renderInApp(<SheetNavigationHarness onClose={onClose} />, dataSource);
    await screen.findByTestId("labels-sheet-body");

    fireEvent.click(screen.getByTestId("labels-more-toggle"));
    fireEvent.click(await screen.findByTestId(testId));
    await waitFor(() => expect(screen.queryByTestId("labels-sheet")).toBeNull());
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId("sheet-route").textContent).toBe(`/labels?tab=${tab}`);
  });
});
