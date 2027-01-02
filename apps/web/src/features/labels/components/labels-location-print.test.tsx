// @vitest-environment jsdom
/**
 * 标签位置打印选项测试（单件 Sheet 与批量页）。
 *
 * 覆盖：默认选中、模板关闭位置字段时的禁用说明、切换后预览/旧字节作废、
 * 预检/生成/照片/记录请求携带同一模式、批量切换清空预检与已准备产物但保留选择、
 * 已准备 PDF/照片记录使用生成时模式快照。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClientProvider, type QueryClient } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import type {
  BatchPreflightResponse,
  BatchRenderRequest,
  CreateLabelPrintRequest,
  CreateLabelPrintResponse,
  LabelEntityListResponse,
  LabelEntityView,
  LabelFieldsSnapshot,
  LabelPreviewRequest,
  LabelPreviewResponse,
  LabelPrintView,
  LabelTemplateListResponse,
  LabelTemplateSpec,
  LabelTemplateView,
  LocationTreeResponse,
} from "@guiwei/shared";

import { SessionProvider } from "../../../app/providers/SessionProvider";
import { ToastProvider } from "../../../app/providers/ToastProvider";
import { DataSourceProvider } from "../../../data/datasource/context";
import { createMemoryDataSource, createSessionFixture } from "../../../data/datasource/memory-datasource";
import type { DataSource, LabelRenderDownload } from "../../../data/datasource/types";
import type { ReadResult, WriteResult } from "../../../data/http/types";
import { createAppQueryClient } from "../../../data/query/query-client";
import { PlatformProvider } from "../../../platform/PlatformContext";
import { BatchPrintPanel } from "./BatchPrintPanel";
import { LabelsSheet } from "./LabelsSheet";

const harness = vi.hoisted(() => ({
  apple: false,
  canShare: true,
  saveBlob: vi.fn(),
  shareFiles: vi.fn(async (_files: File[]): Promise<"shared" | "cancelled" | "blocked"> => "shared"),
}));

vi.mock("../file-actions", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../file-actions")>();
  return {
    ...actual,
    isAppleMobile: () => harness.apple,
    canShareFiles: () => harness.canShare,
    saveBlob: harness.saveBlob,
    shareFiles: harness.shareFiles,
  };
});

beforeEach(() => {
  document.body.innerHTML = '<div class="app"></div>';
  harness.apple = false;
  harness.canShare = true;
  harness.saveBlob.mockClear();
  harness.shareFiles.mockReset();
  harness.shareFiles.mockResolvedValue("shared" as const);
});

afterEach(() => {
  cleanup();
  document.body.innerHTML = "";
});

const NOW = "2026-11-28T02:00:00.000Z";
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
    shortCode: "GW-0123-1000123-0",
    displayWidths: { name: 8, location: 10, meta: 0, footer: 0 },
  };
  return {
    id: "print-1",
    code: "GW-0123-1000123-0",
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

/** 渲染下载夹具。 */
function downloadFixture(variant: "label_pdf" | "batch_pdf" | "png_2x" = "label_pdf"): LabelRenderDownload {
  return {
    blob: new Blob(["bytes"]),
    filename: variant === "batch_pdf" ? "guiwei-labels-batch-1.pdf" : "guiwei-GW-0123-1000123-0.pdf",
    renderKey: RENDER_KEY,
    widthDots: 480,
    heightDots: 320,
    variant,
    code: "GW-0123-1000123-0",
    contentType: variant === "png_2x" ? "image/png" : "application/pdf",
  };
}

/** 渲染树夹具（房间/柜子筛选没有数据即可）。 */
const treeFixture: LocationTreeResponse = {
  rooms: [],
  inbox: { itemCount: 0, containerCount: 0 },
};

/** 统一 Provider 包装。 */
function renderInApp(ui: React.ReactElement, dataSource: DataSource, role: "owner" | "editor" | "viewer" = "editor") {
  const client: QueryClient = createAppQueryClient({
    persistence: false,
    overrides: { defaultOptions: { queries: { retry: false }, mutations: { retry: false } } },
  });
  return render(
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
}

/** 单件 Sheet 数据源：默认 + 另一个物品模板，便于切换模板。 */
function sheetDataSource() {
  const defaultTemplate = templateFixture("tpl-default", "item", {
    name: "物品默认模板",
    isDefault: false,
    system: true,
  });
  const altTemplate = templateFixture("tpl-alt", "item", { name: "物品备用模板" });
  const row = entityRow("item", "item-1", "code-item", "GW-0123-1000123-0", "示例物品");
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
      png: vi.fn(async () => downloadFixture("png_2x")),
      pdf: vi.fn(async () => downloadFixture("label_pdf")),
    },
    labelPrints: {
      create: vi.fn(async () => writeResult<CreateLabelPrintResponse>({ items: [recordFixture()] })),
    },
  });
  return { dataSource, defaultTemplate, altTemplate };
}

/** 批量页数据源：一个物品行与一个收纳盒行，预检恒为可打印。 */
function batchDataSource() {
  const itemRow = entityRow("item", "item-1", "code-item", "GW-0123-1000123-0", "物品一");
  const containerRow = entityRow(
    "container",
    "container-1",
    "code-container",
    "GW-0001-2000001-3",
    "收纳盒一",
  );
  const itemTemplate = templateFixture("tpl-item", "item", {
    name: "物品标准模板",
    isDefault: true,
    system: false,
  });
  const containerTemplate = templateFixture("tpl-container", "container", { name: "收纳盒标准模板" });
  const preflight: BatchPreflightResponse = {
    counts: { printable: 1, needsAdjust: 0, skipped: 0 },
    items: [{ codeId: "code-item", status: "printable", errors: [], warnings: [] }],
  };
  const dataSource = createMemoryDataSource({
    cabinets: { getLocationTree: vi.fn(async () => readResult(treeFixture)) },
    codes: {
      list: vi.fn(async (query?: { entityType?: string }) => {
        const rows = [itemRow, containerRow].filter(
          (row) => !query?.entityType || row.entityType === query.entityType,
        );
        return readResult<LabelEntityListResponse>({ items: rows, nextCursor: null, hasMore: false });
      }),
    },
    labelTemplates: {
      list: vi.fn(async () =>
        readResult<LabelTemplateListResponse>({ items: [itemTemplate, containerTemplate] }),
      ),
      preview: vi.fn(async () => readResult(previewFixture())),
    },
    labelRenders: {
      batchPreflight: vi.fn(async () => readResult<BatchPreflightResponse>(preflight)),
      batchPdf: vi.fn(async () => downloadFixture("batch_pdf")),
      png: vi.fn(async () => downloadFixture("png_2x")),
    },
    labelPrints: {
      create: vi.fn(async () => writeResult<CreateLabelPrintResponse>({ items: [recordFixture()] })),
    },
  });
  return { dataSource, itemTemplate, preflight };
}

/** 批量照片数据源：`count` 个物品行，预检按请求动态返回全部可打印。 */
function photoBatchDataSource(count: number) {
  const rows = Array.from({ length: count }, (_, index) =>
    entityRow(
      "item",
      `item-${index + 1}`,
      `code-${index + 1}`,
      `GW-0123-1000123-${index}`,
      `物品${index + 1}`,
    ),
  );
  const itemTemplate = templateFixture("tpl-item", "item", {
    name: "物品标准模板",
    isDefault: true,
    system: false,
  });
  return createMemoryDataSource({
    cabinets: { getLocationTree: vi.fn(async () => readResult(treeFixture)) },
    codes: {
      list: vi.fn(async () =>
        readResult<LabelEntityListResponse>({ items: rows, nextCursor: null, hasMore: false }),
      ),
    },
    labelTemplates: {
      list: vi.fn(async () =>
        readResult<LabelTemplateListResponse>({ items: [itemTemplate] }),
      ),
      preview: vi.fn(async () => readResult(previewFixture())),
    },
    labelRenders: {
      batchPreflight: vi.fn(async (input: BatchRenderRequest) =>
        readResult<BatchPreflightResponse>({
          counts: { printable: input.codeIds.length, needsAdjust: 0, skipped: 0 },
          items: input.codeIds.map((codeId) => ({
            codeId,
            status: "printable" as const,
            errors: [],
            warnings: [],
          })),
        }),
      ),
      batchPdf: vi.fn(async () => downloadFixture("batch_pdf")),
      png: vi.fn(async () => downloadFixture("png_2x")),
    },
    labelPrints: {
      create: vi.fn(async () => writeResult<CreateLabelPrintResponse>({ items: [recordFixture()] })),
    },
  });
}

describe("单件标签 Sheet：位置打印选项", () => {
  it("默认选中默认；切换后旧 PDF 作废，预览与预生成/记录携带同一模式", async () => {
    const { dataSource } = sheetDataSource();
    renderInApp(
      <LabelsSheet
        open
        context={{ entityType: "item", entityId: "item-1", entityName: "示例物品" }}
        canWrite
        onClose={() => undefined}
      />,
      dataSource,
    );

    await screen.findByTestId("labels-sheet-body");
    await screen.findByTestId("labels-template-tpl-alt");
    expect(screen.getByTestId("labels-location-print-auto").getAttribute("aria-pressed")).toBe("true");
    await waitFor(() => expect(dataSource.labelTemplates.preview).toHaveBeenCalled());

    // 打开即按默认模式后台预生成 PDF。
    await waitFor(() => expect(dataSource.labelRenders.pdf).toHaveBeenCalledTimes(1));
    expect(vi.mocked(dataSource.labelRenders.pdf).mock.calls[0]![1]).toEqual({
      templateId: "tpl-default",
      locationPrint: "auto",
    });
    await waitFor(() => expect(screen.getByTestId("labels-print").hasAttribute("disabled")).toBe(false));

    // 切换位置模式：旧 PDF 作废并按新模式重新准备。
    fireEvent.click(screen.getByTestId("labels-location-print-off"));
    await waitFor(() =>
      expect(screen.getByTestId("labels-sheet-notice").textContent).toContain("已切换位置显示方式"),
    );
    expect(screen.getByTestId("labels-location-print-off").getAttribute("aria-pressed")).toBe("true");
    expect(harness.shareFiles).not.toHaveBeenCalled();
    await waitFor(() => expect(dataSource.labelRenders.pdf).toHaveBeenCalledTimes(2));
    expect(vi.mocked(dataSource.labelRenders.pdf).mock.calls[1]![1]).toEqual({
      templateId: "tpl-default",
      locationPrint: "off",
    });
    expect(dataSource.labelRenders.png).not.toHaveBeenCalled();

    // 预览随新模式刷新。
    await waitFor(
      () => {
        const calls = vi.mocked(dataSource.labelTemplates.preview).mock.calls;
        const last = calls[calls.length - 1]?.[0] as LabelPreviewRequest | undefined;
        expect(last?.locationPrint).toBe("off");
      },
      { timeout: 3000 },
    );

    // 新 PDF 准备好后单击分享：记录使用生成时模式。
    await waitFor(() => expect(screen.getByTestId("labels-print").hasAttribute("disabled")).toBe(false));
    fireEvent.click(screen.getByTestId("labels-print"));
    expect(harness.shareFiles).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(dataSource.labelPrints.create).toHaveBeenCalledTimes(1));
    const createInput = vi.mocked(dataSource.labelPrints.create).mock
      .calls[0]![0] as CreateLabelPrintRequest;
    expect(createInput.action).toBe("shared");
    expect(createInput.variant).toBe("label_pdf");
    expect(createInput.templateId).toBe("tpl-default");
    expect(createInput.locationPrint).toBe("off");
  });

  it("模板关闭位置字段时选项禁用并解释原因", async () => {
    const base = templateFixture("tpl-item-location-off", "item", {
      name: "无位置模板",
      isDefault: true,
      system: false,
    });
    const locationOff: LabelTemplateView = {
      ...base,
      spec: {
        ...base.spec,
        fields: {
          ...base.spec.fields,
          location: { ...base.spec.fields.location, enabled: false },
        },
      },
    };
    const row = entityRow("item", "item-1", "code-item", "GW-0123-1000123-0", "示例物品");
    const dataSource = createMemoryDataSource({
      codes: {
        list: vi.fn(async () =>
          readResult<LabelEntityListResponse>({ items: [row], nextCursor: null, hasMore: false }),
        ),
      },
      labelTemplates: {
        list: vi.fn(async () =>
          readResult<LabelTemplateListResponse>({ items: [locationOff] }),
        ),
        preview: vi.fn(async () => readResult(previewFixture())),
      },
      labelRenders: {
        png: vi.fn(async () => downloadFixture("png_2x")),
        pdf: vi.fn(async () => downloadFixture("label_pdf")),
      },
      labelPrints: {
        create: vi.fn(async () => writeResult<CreateLabelPrintResponse>({ items: [recordFixture()] })),
      },
    });
    renderInApp(
      <LabelsSheet
        open
        context={{ entityType: "item", entityId: "item-1", entityName: "示例物品" }}
        canWrite
        onClose={() => undefined}
      />,
      dataSource,
    );

    await screen.findByTestId("labels-sheet-body");
    await screen.findByText(/当前模板关闭了位置字段/);
    expect(screen.getByRole("group", { name: "位置打印方式" })).toBeTruthy();
    for (const value of ["auto", "off", "full", "relative"] as const) {
      expect(
        (screen.getByTestId(`labels-location-print-${value}`) as HTMLButtonElement).disabled,
      ).toBe(true);
    }
    expect(screen.getByText(/当前模板关闭了位置字段/)).toBeTruthy();
  });
});

describe("批量打印：位置打印选项", () => {
  it("位置模式参与预检/生成/分享记录；切换清空预检与已准备但保留选择", async () => {
    harness.apple = true;
    const { dataSource } = batchDataSource();
    renderInApp(<BatchPrintPanel canWrite />, dataSource);

    fireEvent.click(await screen.findByRole("checkbox", { name: "选择物品一" }));
    const preflightButton = screen.getByTestId("batch-preflight");
    await waitFor(() => expect(preflightButton.hasAttribute("disabled")).toBe(false));
    fireEvent.click(preflightButton);
    await waitFor(() => expect(dataSource.labelRenders.batchPreflight).toHaveBeenCalledTimes(1));
    expect(
      (vi.mocked(dataSource.labelRenders.batchPreflight).mock.calls[0]![0] as BatchRenderRequest)
        .locationPrint,
    ).toBe("auto");
    await screen.findByText("可打印 1 / 需调整 0 / 跳过 0");

    // 生成一份待分享 PDF，再切换位置模式：已准备产物与预检结果清空，选择保留。
    fireEvent.click(screen.getByTestId("batch-generate-pdf"));
    const firstShare = await screen.findByTestId("batch-share-pdf");
    await waitFor(() => expect(firstShare.hasAttribute("disabled")).toBe(false));
    fireEvent.click(screen.getByTestId("batch-location-print-full"));
    await waitFor(() => expect(screen.queryByTestId("batch-share-pdf")).toBeNull());
    expect(screen.getByText("已选 1 个")).toBeTruthy();
    expect(screen.getByTestId("batch-preflight-chips").textContent).toBe("未预检");
    expect(screen.getByTestId("batch-info").textContent).toContain("位置显示方式已切换");

    // 重新预检/生成：模式进入预检缓存键与请求；分享记录使用生成时模式快照。
    fireEvent.click(screen.getByTestId("batch-preflight"));
    await waitFor(() => expect(dataSource.labelRenders.batchPreflight).toHaveBeenCalledTimes(2));
    expect(
      (vi.mocked(dataSource.labelRenders.batchPreflight).mock.calls[1]![0] as BatchRenderRequest)
        .locationPrint,
    ).toBe("full");
    await waitFor(() =>
      expect(screen.getByTestId("batch-generate-pdf").hasAttribute("disabled")).toBe(false),
    );
    fireEvent.click(screen.getByTestId("batch-generate-pdf"));
    await waitFor(() => expect(dataSource.labelRenders.batchPdf).toHaveBeenCalledTimes(2));
    expect(
      (vi.mocked(dataSource.labelRenders.batchPdf).mock.calls[0]![0] as BatchRenderRequest)
        .locationPrint,
    ).toBe("auto");
    expect(
      (vi.mocked(dataSource.labelRenders.batchPdf).mock.calls[1]![0] as BatchRenderRequest)
        .locationPrint,
    ).toBe("full");
    const share = await screen.findByTestId("batch-share-pdf");
    await waitFor(() => expect(share.hasAttribute("disabled")).toBe(false));
    fireEvent.click(share);

    await waitFor(() => expect(dataSource.labelPrints.create).toHaveBeenCalledTimes(1));
    const recordInput = vi.mocked(dataSource.labelPrints.create).mock
      .calls[0]![0] as CreateLabelPrintRequest;
    expect(recordInput.locationPrint).toBe("full");
    expect(recordInput.variant).toBe("batch_pdf");
  });

  it("位置模式随逐张 PNG 与照片记录保持一致", async () => {
    harness.apple = true;
    const dataSource = photoBatchDataSource(1);
    renderInApp(<BatchPrintPanel canWrite />, dataSource);

    const selectAll = await screen.findByTestId("batch-select-all");
    await waitFor(() => expect(selectAll.hasAttribute("disabled")).toBe(false));
    fireEvent.click(selectAll);
    await waitFor(() =>
      expect(screen.getByTestId("batch-preflight").hasAttribute("disabled")).toBe(false),
    );
    fireEvent.click(screen.getByTestId("batch-preflight"));
    await waitFor(() => expect(dataSource.labelRenders.batchPreflight).toHaveBeenCalledTimes(1));
    await screen.findByText("可打印 1 / 需调整 0 / 跳过 0");

    fireEvent.click(screen.getByTestId("batch-location-print-relative"));
    await waitFor(() =>
      expect(screen.getByTestId("batch-preflight-chips").textContent).toBe("未预检"),
    );
    fireEvent.click(screen.getByTestId("batch-preflight"));
    await waitFor(() => expect(dataSource.labelRenders.batchPreflight).toHaveBeenCalledTimes(2));
    expect(
      (vi.mocked(dataSource.labelRenders.batchPreflight).mock.calls[1]![0] as BatchRenderRequest)
        .locationPrint,
    ).toBe("relative");

    const photosButton = screen.getByTestId("batch-photos");
    await waitFor(() => expect(photosButton.hasAttribute("disabled")).toBe(false));
    fireEvent.click(photosButton);
    const shareButton = await screen.findByTestId("batch-share-photos");
    await waitFor(() => expect(shareButton.hasAttribute("disabled")).toBe(false));
    expect(vi.mocked(dataSource.labelRenders.png)).toHaveBeenCalledWith("code-1", {
      scale: 2,
      templateId: "tpl-item",
      locationPrint: "relative",
    });
    fireEvent.click(shareButton);
    await waitFor(() => expect(dataSource.labelPrints.create).toHaveBeenCalledTimes(1));
    const recordInput = vi.mocked(dataSource.labelPrints.create).mock
      .calls[0]![0] as CreateLabelPrintRequest;
    expect(recordInput.action).toBe("shared");
    expect(recordInput.variant).toBe("png_2x");
    expect(recordInput.locationPrint).toBe("relative");
    expect(recordInput.items?.[0]).toEqual({ codeId: "code-1", renderKey: RENDER_KEY });
  });
});
