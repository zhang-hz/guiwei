// @vitest-environment jsdom
/**
 * 标签打印流程测试（不写记录/记录失败口径）。
 *
 * 覆盖修复项：
 * - 单件 Sheet 临时换模板后，渲染请求与记录请求携带同一 templateId（P1-1）；
 * - 批量页始终显式携带当前模板，混合类型行不可勾选（P0-1）；
 * - 桌面批量 PDF 下载后用响应头 renderKey 写 exported+batch_pdf 记录（P1-3）；
 * - 照片批次记录失败时不显示成功、保留该批并以「重试记录」收口（P1-6 / P1-2）；
 * - 单件两步分享准备后切换模板：旧字节作废、记录用渲染时模板；409 给「重新生成」出口（P1-A）；
 * - 分批照片批次索引随换选重置、多批完成后可重新开始（P1-B）。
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
import { AppError } from "../../../data/http/app-error";
import type { ReadResult, WriteResult } from "../../../data/http/types";
import { createAppQueryClient } from "../../../data/query/query-client";
import { PlatformProvider } from "../../../platform/PlatformContext";
import { BatchPrintPanel } from "./BatchPrintPanel";
import { LabelTemplateEditor } from "./LabelTemplateEditor";
import { LabelsSheet } from "./LabelsSheet";

const harness = vi.hoisted(() => ({
  apple: false,
  saveBlob: vi.fn(),
  shareFiles: vi.fn(async () => "shared" as const),
}));

vi.mock("../file-actions", () => ({
  isAppleMobile: () => harness.apple,
  saveBlob: harness.saveBlob,
  shareFiles: harness.shareFiles,
}));

beforeEach(() => {
  // Sheet 通过 portal 挂载到宿主 `.app` 容器；测试需复现真实壳层根节点。
  document.body.innerHTML = '<div class="app"></div>';
  harness.apple = false;
  harness.saveBlob.mockClear();
  harness.shareFiles.mockReset();
  harness.shareFiles.mockResolvedValue("shared");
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

/** 模板 spec 夹具（40×30 standard）。 */
function templateSpec(kind: "item" | "container", widthDots = 320): LabelTemplateSpec {
  return {
    format: 1,
    dpi: 203,
    kind,
    layout: "standard",
    size: { widthDots, heightDots: 240 },
    media: {
      presetId: "media-40x30-gap",
      paper: "gap",
      material: "thermal",
      print: { widthMm: widthDots / 8, heightMm: 30, widthCorrectionPermille: 0, heightCorrectionPermille: 0 },
      offsetDots: { x: 0, y: 0 },
      calibratedAt: null,
      note: "",
    },
    fields: {
      name: { enabled: true, sizePt: 7, maxLines: 3, align: "left" },
      location: { enabled: true, sizePt: 6, maxLines: 2, align: "left" },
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
    widthDots: 320,
    heightDots: 240,
    qrBoxDots: 180,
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
    templateId: "tpl-item",
    templateNameSnapshot: "物品标准模板",
    templateSnapshot: templateSpec("item"),
    fieldsSnapshot,
    variant: "label_pdf",
    widthDots: 320,
    heightDots: 240,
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
    widthDots: 320,
    heightDots: 240,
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

describe("单件标签 Sheet：换模板贯通渲染与记录", () => {
  it("选择非默认模板后，PDF 渲染与 exported 记录都携带同一 templateId", async () => {
    const defaultTemplate = templateFixture("tpl-item-default", "item", {
      name: "物品默认模板",
      isDefault: true,
      system: false,
    });
    const altTemplate = templateFixture("tpl-item-alt", "item", { name: "物品 45×30 模板" });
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
        create: vi.fn(async () =>
          writeResult<CreateLabelPrintResponse>({ items: [recordFixture()] }),
        ),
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
    fireEvent.click(await screen.findByTestId("labels-template-tpl-item-alt"));
    fireEvent.click(screen.getByTestId("labels-pdf"));

    await waitFor(() => expect(dataSource.labelRenders.pdf).toHaveBeenCalledTimes(1));
    expect(dataSource.labelRenders.pdf).toHaveBeenCalledWith("code-item", {
      templateId: "tpl-item-alt",
    });

    await waitFor(() => expect(dataSource.labelPrints.create).toHaveBeenCalledTimes(1));
    const createInput = vi.mocked(dataSource.labelPrints.create).mock
      .calls[0]![0] as CreateLabelPrintRequest;
    expect(createInput.action).toBe("exported");
    expect(createInput.variant).toBe("label_pdf");
    expect(createInput.templateId).toBe("tpl-item-alt");
    expect(createInput.items?.[0]).toEqual({ codeId: "code-item", renderKey: RENDER_KEY });
    expect(harness.saveBlob).toHaveBeenCalledTimes(1);
  });
});

describe("批量打印：模板同一性与记录", () => {
  /** 构造批量页数据源；返回调用记录便于断言。 */
  function batchDataSource(options: { recordFails?: boolean } = {}) {
    const itemRow = entityRow("item", "item-1", "code-item", "GW-0123-1000123-0", "物品一");
    const containerRow = entityRow(
      "container",
      "container-1",
      "code-container",
      "GW-0001-2000001-3",
      "收纳盒一",
    );
    const itemTemplate = templateFixture("tpl-item", "item", { name: "物品标准模板", isDefault: true, system: false });
    const containerTemplate = templateFixture("tpl-container", "container", { name: "收纳盒标准模板" });
    const preflight: BatchPreflightResponse = {
      counts: { printable: 1, needsAdjust: 0, skipped: 0 },
      items: [
        {
          codeId: "code-item",
          status: "printable",
          errors: [],
          warnings: [
            { code: "LABEL_TEXT_TRUNCATED", message: "名称过长，已按标签宽度截断" },
            { code: "LABEL_FONT_TOO_SMALL", message: "位置字号偏小，可能不易辨认" },
          ],
        },
      ],
    };
    const dataSource = createMemoryDataSource({
      cabinets: {
        getLocationTree: vi.fn(async () => readResult(treeFixture)),
      },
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
        create: vi.fn(async () => {
          if (options.recordFails) {
            throw new AppError({ code: "LABEL_RENDER_KEY_STALE", status: 409, title: "标签内容已更新。" });
          }
          return writeResult<CreateLabelPrintResponse>({ items: [recordFixture()] });
        }),
      },
    });
    return { dataSource, itemTemplate, containerTemplate, preflight };
  }

  it("混合列表只允许勾选与当前模板同类型的行，预检与生成显式携带同一模板", async () => {
    const { dataSource, itemTemplate } = batchDataSource();
    renderInApp(<BatchPrintPanel canWrite />, dataSource);

    const itemCheckbox = await screen.findByRole("checkbox", { name: "选择物品一" });
    const containerCheckbox = screen.getByRole("checkbox", { name: "选择收纳盒一" });
    expect(containerCheckbox.hasAttribute("disabled")).toBe(true);
    expect(screen.getByTestId("batch-type-hint")).toBeTruthy();
    expect(screen.getByText(/收纳盒要切到对应类型分开批量/)).toBeTruthy();

    fireEvent.click(itemCheckbox);
    fireEvent.click(screen.getByTestId("batch-preflight"));
    await waitFor(() => expect(dataSource.labelRenders.batchPreflight).toHaveBeenCalledTimes(1));
    const preflightInput = vi.mocked(dataSource.labelRenders.batchPreflight).mock
      .calls[0]![0] as BatchRenderRequest;
    expect(preflightInput.templateId).toBe(itemTemplate.id);
    expect(preflightInput.dryRun).toBe(true);
    expect(preflightInput.codeIds).toEqual(["code-item"]);
    await screen.findByText("可打印 1 / 需调整 0 / 跳过 0");
    // 标签渲染警告在批量列表行内展示（不阻断、不进入全局提示）。
    const rowWarnings = await screen.findByTestId("batch-row-warnings-item-1");
    expect(rowWarnings.textContent).toContain("名称过长，已按标签宽度截断");
    expect(rowWarnings.textContent).toContain("位置字号偏小");

    const generate = screen.getByTestId("batch-generate-pdf");
    await waitFor(() => expect(generate.hasAttribute("disabled")).toBe(false));
    fireEvent.click(generate);
    await waitFor(() => expect(dataSource.labelRenders.batchPdf).toHaveBeenCalledTimes(1));
    const generateInput = vi.mocked(dataSource.labelRenders.batchPdf).mock
      .calls[0]![0] as BatchRenderRequest;
    expect(generateInput.templateId).toBe(itemTemplate.id);
    expect(generateInput.dryRun).toBe(false);
  });

  it("桌面下载 PDF 后用响应头 renderKey 写 exported+batch_pdf 记录", async () => {
    const { dataSource, itemTemplate } = batchDataSource();
    renderInApp(<BatchPrintPanel canWrite />, dataSource);

    fireEvent.click(await screen.findByRole("checkbox", { name: "选择物品一" }));
    fireEvent.click(screen.getByTestId("batch-preflight"));
    await waitFor(() => expect(dataSource.labelRenders.batchPreflight).toHaveBeenCalled());
    const generate = screen.getByTestId("batch-generate-pdf");
    await waitFor(() => expect(generate.hasAttribute("disabled")).toBe(false));
    fireEvent.click(generate);

    await waitFor(() => expect(dataSource.labelPrints.create).toHaveBeenCalledTimes(1));
    const recordInput = vi.mocked(dataSource.labelPrints.create).mock
      .calls[0]![0] as CreateLabelPrintRequest;
    expect(recordInput.action).toBe("exported");
    expect(recordInput.variant).toBe("batch_pdf");
    expect(recordInput.templateId).toBe(itemTemplate.id);
    expect(recordInput.codeIds).toEqual(["code-item"]);
    expect(recordInput.renderKey).toBe(RENDER_KEY);
    expect(harness.saveBlob).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(screen.queryByTestId("batch-error")).toBeNull());
  });

  it("照片批次记录失败：保留该批、显示失败并给「重试记录」，不推进批次", async () => {
    harness.apple = true;
    const { dataSource } = batchDataSource({ recordFails: true });
    renderInApp(<BatchPrintPanel canWrite />, dataSource);

    fireEvent.click(await screen.findByRole("checkbox", { name: "选择物品一" }));
    fireEvent.click(screen.getByTestId("batch-preflight"));
    await waitFor(() => expect(dataSource.labelRenders.batchPreflight).toHaveBeenCalled());
    const photosButton = screen.getByTestId("batch-photos");
    await waitFor(() => expect(photosButton.hasAttribute("disabled")).toBe(false));
    fireEvent.click(photosButton);

    const shareButton = await screen.findByTestId("batch-share-photos");
    fireEvent.click(shareButton);

    await waitFor(() => expect(dataSource.labelPrints.create).toHaveBeenCalledTimes(1));
    await screen.findByTestId("batch-error");
    expect(screen.getByTestId("batch-error").textContent).toContain("记录失败");
    // 分享已发生但记录失败：该批仍在，按钮变为「重试记录」，不显示成功/不推进。
    await waitFor(() =>
      expect(screen.getByTestId("batch-share-photos").textContent).toContain("重试记录"),
    );
    expect(vi.mocked(dataSource.labelRenders.png)).toHaveBeenCalledWith("code-item", {
      scale: 2,
      templateId: "tpl-item",
    });
  });
});

/** 单件 Sheet 数据源：默认 + 另一个物品模板，便于切换模板。 */
function sheetDataSource(overrides: { createFails?: "stale" | null } = {}) {
  const defaultTemplate = templateFixture("tpl-default", "item", {
    name: "物品默认模板",
    isDefault: false,
    system: true,
  });
  const altTemplate = templateFixture("tpl-alt", "item", { name: "物品 45×30 模板" });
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
      create: vi.fn(async () => {
        if (overrides.createFails === "stale") {
          throw new AppError({
            code: "LABEL_RENDER_KEY_STALE",
            status: 409,
            title: "标签内容已更新。",
          });
        }
        return writeResult<CreateLabelPrintResponse>({ items: [recordFixture()] });
      }),
    },
  });
  return { dataSource, defaultTemplate, altTemplate };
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

describe("单件两步分享：准备后切换模板（P1-A）", () => {
  it("切换模板后旧字节作废；重新生成后分享与记录使用新模板", async () => {
    harness.apple = true;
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
    // 第一步：生成图片（默认系统模板）。
    fireEvent.click(await screen.findByTestId("labels-share"));
    await waitFor(() => expect(dataSource.labelRenders.png).toHaveBeenCalledTimes(1));
    expect(vi.mocked(dataSource.labelRenders.png).mock.calls[0]![1]).toEqual({
      scale: 2,
      templateId: "tpl-default",
    });
    await waitFor(() =>
      expect(screen.getByTestId("labels-share").textContent).toContain("分享标签图片"),
    );

    // 切换模板：旧字节清空，主操作回到「生成标签图片」，并给出可见提示。
    fireEvent.click(screen.getByTestId("labels-template-tpl-alt"));
    await screen.findByTestId("labels-sheet-notice");
    expect(screen.getByTestId("labels-sheet-notice").textContent).toContain("已切换模板");
    expect(screen.getByTestId("labels-share").textContent).toContain("生成标签图片");
    expect(harness.shareFiles).not.toHaveBeenCalled();

    // 重新生成 → 用新模板取字节，再分享。
    fireEvent.click(screen.getByTestId("labels-share"));
    await waitFor(() => expect(dataSource.labelRenders.png).toHaveBeenCalledTimes(2));
    expect(vi.mocked(dataSource.labelRenders.png).mock.calls[1]![1]).toEqual({
      scale: 2,
      templateId: "tpl-alt",
    });
    await waitFor(() =>
      expect(screen.getByTestId("labels-share").textContent).toContain("分享标签图片"),
    );
    fireEvent.click(screen.getByTestId("labels-share"));
    await waitFor(() => expect(harness.shareFiles).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(dataSource.labelPrints.create).toHaveBeenCalledTimes(1));

    const createInput = vi.mocked(dataSource.labelPrints.create).mock
      .calls[0]![0] as CreateLabelPrintRequest;
    expect(createInput.action).toBe("shared");
    expect(createInput.templateId).toBe("tpl-alt");
    expect(createInput.items?.[0]).toEqual({ codeId: "code-item", renderKey: RENDER_KEY });
  });

  it("记录 409 LABEL_RENDER_KEY_STALE：清空旧字节并提供「重新生成」入口", async () => {
    harness.apple = true;
    const { dataSource } = sheetDataSource({ createFails: "stale" });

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
    fireEvent.click(await screen.findByTestId("labels-share"));
    await waitFor(() =>
      expect(screen.getByTestId("labels-share").textContent).toContain("分享标签图片"),
    );
    fireEvent.click(screen.getByTestId("labels-share"));

    const errorBox = await screen.findByTestId("labels-sheet-error");
    expect(errorBox.textContent).toContain("重新生成");
    const regenerate = await screen.findByTestId("labels-stale-regenerate");
    // 旧字节已清空：主操作回到生成，不再指向旧 prepared。
    await waitFor(() =>
      expect(screen.getByTestId("labels-share").textContent).toContain("生成标签图片"),
    );

    const pngCalls = vi.mocked(dataSource.labelRenders.png).mock.calls.length;
    fireEvent.click(regenerate);
    await waitFor(() =>
      expect(dataSource.labelRenders.png).toHaveBeenCalledTimes(pngCalls + 1),
    );
    await waitFor(() => expect(screen.queryByTestId("labels-sheet-error")).toBeNull());
  });
});

describe("批量分批照片：批次索引与完成态（P1-B）", () => {
  it("10 个标签分 2 批分享；全部完成后显示完成态并可重新开始", async () => {
    harness.apple = true;
    const dataSource = photoBatchDataSource(10);
    renderInApp(<BatchPrintPanel canWrite />, dataSource);

    // 列表异步加载：全选按钮在有一页可选行之前是禁用的，点禁用按钮不会触发选择。
    const selectAll = await screen.findByTestId("batch-select-all");
    await waitFor(() => expect(selectAll.hasAttribute("disabled")).toBe(false));
    fireEvent.click(selectAll);
    await waitFor(() =>
      expect(screen.getByTestId("batch-preflight").hasAttribute("disabled")).toBe(false),
    );
    fireEvent.click(screen.getByTestId("batch-preflight"));
    await waitFor(() => expect(dataSource.labelRenders.batchPreflight).toHaveBeenCalledTimes(1));

    const photosButton = screen.getByTestId("batch-photos");
    await waitFor(() => expect(photosButton.hasAttribute("disabled")).toBe(false));
    expect(photosButton.textContent).toContain("第 1/2 批");

    // 第 1 批：生成 9 张并分享（生成期间按钮 busy/disabled，需等可点）。
    fireEvent.click(photosButton);
    const firstShare = await screen.findByTestId("batch-share-photos");
    await waitFor(() => expect(firstShare.hasAttribute("disabled")).toBe(false));
    fireEvent.click(firstShare);
    await waitFor(() => expect(dataSource.labelPrints.create).toHaveBeenCalledTimes(1));
    await waitFor(() =>
      expect(screen.getByTestId("batch-photos").textContent).toContain("第 2/2 批"),
    );

    // 第 2 批：只剩 1 张，分享后完成态可见、按钮不再是永久禁用。
    fireEvent.click(screen.getByTestId("batch-photos"));
    const secondShare = await screen.findByTestId("batch-share-photos");
    await waitFor(() => expect(secondShare.hasAttribute("disabled")).toBe(false));
    fireEvent.click(secondShare);
    await waitFor(() => expect(dataSource.labelPrints.create).toHaveBeenCalledTimes(2));
    await screen.findByTestId("batch-photos-done");
    const restart = screen.getByTestId("batch-photos");
    expect(restart.textContent).toContain("重新开始");
    expect(restart.hasAttribute("disabled")).toBe(false);

    // 重新开始：从第 1 批重新生成（不刷新页面）。共 9 + 1 + 9 = 19 张。
    fireEvent.click(restart);
    await waitFor(() => expect(screen.getByTestId("batch-share-photos").textContent).toContain("9"));
    expect(vi.mocked(dataSource.labelRenders.png)).toHaveBeenCalledTimes(19);
  });

  it("换选后批次索引重置：不会从第 2 批开始漏打", async () => {
    harness.apple = true;
    const dataSource = photoBatchDataSource(10);
    renderInApp(<BatchPrintPanel canWrite />, dataSource);

    // 列表异步加载：等全选可用后再选，避免点击禁用态不生效。
    const selectAll = await screen.findByTestId("batch-select-all");
    await waitFor(() => expect(selectAll.hasAttribute("disabled")).toBe(false));
    fireEvent.click(selectAll);
    await waitFor(() =>
      expect(screen.getByTestId("batch-preflight").hasAttribute("disabled")).toBe(false),
    );
    fireEvent.click(screen.getByTestId("batch-preflight"));
    await waitFor(() => expect(dataSource.labelRenders.batchPreflight).toHaveBeenCalledTimes(1));
    await waitFor(() =>
      expect(screen.getByTestId("batch-photos").hasAttribute("disabled")).toBe(false),
    );

    // 先分享第 1 批，使索引推进到 2。
    fireEvent.click(screen.getByTestId("batch-photos"));
    const firstShare = await screen.findByTestId("batch-share-photos");
    await waitFor(() => expect(firstShare.hasAttribute("disabled")).toBe(false));
    fireEvent.click(firstShare);
    await waitFor(() => expect(dataSource.labelPrints.create).toHaveBeenCalledTimes(1));
    await waitFor(() =>
      expect(screen.getByTestId("batch-photos").textContent).toContain("第 2/2 批"),
    );

    // 换选（取消一个）：批次索引回到第 1 批；预检已失效，需重新预检。
    fireEvent.click(screen.getByLabelText("选择物品1"));
    await waitFor(() =>
      expect(screen.getByTestId("batch-photos").textContent).toContain("第 1/1 批"),
    );
    expect(screen.getByTestId("batch-photos").hasAttribute("disabled")).toBe(true);

    fireEvent.click(screen.getByTestId("batch-preflight"));
    await waitFor(() =>
      expect(screen.getByTestId("batch-photos").hasAttribute("disabled")).toBe(false),
    );
    fireEvent.click(screen.getByTestId("batch-photos"));
    await waitFor(() => expect(screen.getByTestId("batch-share-photos")).toBeTruthy());
    expect(vi.mocked(dataSource.labelRenders.png)).toHaveBeenCalledTimes(18);
  });
});

describe("模板编辑器：单位在输入框内", () => {
  it("宽/高修正与自定义尺寸单位在框内，标签与范围信息保留", async () => {
    const template = templateFixture("tpl-edit", "item", {
      name: "我的物品模板",
      system: false,
    });
    const dataSource = createMemoryDataSource({
      labelTemplates: {
        list: vi.fn(async () =>
          readResult<LabelTemplateListResponse>({ items: [template] }),
        ),
        preview: vi.fn(async () => readResult(previewFixture())),
      },
    });

    renderInApp(<LabelTemplateEditor templateId={template.id} />, dataSource);
    await screen.findByTestId("template-editor-form");

    const widthCorrection = screen.getByLabelText("宽度修正千分比") as HTMLInputElement;
    const heightCorrection = screen.getByLabelText("高度修正千分比") as HTMLInputElement;
    for (const input of [widthCorrection, heightCorrection]) {
      expect(input.className).toBe("field-affix__input");
      const shell = input.closest(".field-affix");
      const suffix = shell?.querySelector(".field-affix__suffix");
      expect(suffix?.textContent).toBe("‰");
      expect(suffix?.getAttribute("aria-hidden")).toBe("true");
    }
    expect(widthCorrection.min).toBe("-100");
    expect(widthCorrection.max).toBe("100");
    expect(heightCorrection.min).toBe("-100");
    expect(heightCorrection.max).toBe("100");
    expect(screen.getByText("宽修正")).toBeTruthy();
    expect(screen.getByText("高修正")).toBeTruthy();
    expect(screen.queryByText("宽修正（‰）")).toBeNull();
    expect(screen.queryByText("高修正（‰）")).toBeNull();
    expect(screen.getAllByText("‰")).toHaveLength(2);
    expect(screen.getByText("打印宽/高（毫米）")).toBeTruthy();
    expect(screen.getByTestId("template-print-size").textContent).toContain("宽 40、高 30");

    fireEvent.click(screen.getByRole("button", { name: "自定义" }));
    const width = (await screen.findByLabelText("宽度（毫米）")) as HTMLInputElement;
    const height = screen.getByLabelText("高度（毫米）") as HTMLInputElement;
    for (const input of [width, height]) {
      expect(input.className).toBe("field-affix__input");
      const shell = input.closest(".field-affix");
      const suffix = shell?.querySelector(".field-affix__suffix");
      expect(suffix?.textContent).toBe("毫米");
      expect(suffix?.getAttribute("aria-hidden")).toBe("true");
    }
    expect(width.value).toBe("40");
    expect(height.value).toBe("30");
    expect(width.step).toBe("0.1");
    expect(screen.getByText("宽", { selector: ".form-label" })).toBeTruthy();
    expect(screen.getByText("高", { selector: ".form-label" })).toBeTruthy();
    expect(screen.queryByText("宽（毫米）")).toBeNull();
    expect(screen.queryByText("高（毫米）")).toBeNull();
    expect(
      screen.getByText(/宽 26\.5–48 毫米、高 30–100 毫米；超出会被服务端拒绝。/),
    ).toBeTruthy();
  });
});
