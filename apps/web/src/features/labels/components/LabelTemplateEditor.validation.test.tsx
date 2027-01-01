// @vitest-environment jsdom
/**
 * 模板编辑器测试：字段语义（meta 行标签随模板类型显示颜色/家庭名，名称行数可选 1–4）
 * 与共享数值控件（宽/高修正的草稿、提交、范围与框内单位，自定义尺寸单位仍在框内）。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClientProvider, type QueryClient } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import type {
  LabelPreviewResponse,
  LabelTemplateListResponse,
  LabelTemplateSpec,
  LabelTemplateView,
} from "@guiwei/shared";

import { SessionProvider } from "../../../app/providers/SessionProvider";
import { ToastProvider } from "../../../app/providers/ToastProvider";
import { DataSourceProvider } from "../../../data/datasource/context";
import { createMemoryDataSource, createSessionFixture } from "../../../data/datasource/memory-datasource";
import type { DataSource } from "../../../data/datasource/types";
import type { ReadResult } from "../../../data/http/types";
import { createAppQueryClient } from "../../../data/query/query-client";
import { PlatformProvider } from "../../../platform/PlatformContext";
import { LabelTemplateEditor } from "./LabelTemplateEditor";

beforeEach(() => {
  document.body.innerHTML = '<div class="app"></div>';
});

afterEach(() => {
  cleanup();
  document.body.innerHTML = "";
});

function readResult<T>(data: T): ReadResult<T> {
  return { data, etag: null, notModified: false };
}

function templateFixture(kind: "item" | "container"): LabelTemplateView {
  const spec: LabelTemplateSpec = {
    format: 1,
    dpi: 203,
    kind,
    layout: "standard",
    size: { widthDots: 320, heightDots: 240 },
    media: {
      presetId: "media-40x30-gap",
      paper: "gap",
      material: "thermal",
      print: { widthMm: 40, heightMm: 30, widthCorrectionPermille: 0, heightCorrectionPermille: 0 },
      offsetDots: { x: 0, y: 0 },
      calibratedAt: null,
      note: "",
    },
    fields: {
      name: { enabled: true, sizePt: 7, maxLines: 4, align: "left" },
      location: { enabled: true, sizePt: 6, maxLines: 2, align: "left" },
      meta: { enabled: kind === "container", sizePt: 5.5 },
      footer: { enabled: false, text: "", sizePt: 5.5 },
      separator: false,
    },
  };
  const now = "2026-11-28T02:00:00.000Z";
  return {
    id: `tpl-${kind}`,
    familyId: "fam_fixture",
    kind,
    name: kind === "container" ? "收纳盒模板" : "物品模板",
    spec,
    isDefault: false,
    system: true,
    createdAt: now,
    updatedAt: now,
  };
}

function previewFixture(): LabelPreviewResponse {
  return {
    previewDataUrl: "data:image/png;base64,AAA",
    warnings: [],
    widthDots: 320,
    heightDots: 240,
    qrBoxDots: 135,
    previewKey: "preview-key",
  };
}

function renderInApp(ui: React.ReactElement, dataSource: DataSource) {
  const client: QueryClient = createAppQueryClient({
    persistence: false,
    overrides: { defaultOptions: { queries: { retry: false }, mutations: { retry: false } } },
  });
  return render(
    <MemoryRouter initialEntries={["/"]}>
      <QueryClientProvider client={client}>
        <DataSourceProvider dataSource={dataSource}>
          <SessionProvider source={{ load: async () => createSessionFixture("editor") }}>
            <PlatformProvider kind="iphone">
              <ToastProvider>{ui}</ToastProvider>
            </PlatformProvider>
          </SessionProvider>
        </DataSourceProvider>
      </QueryClientProvider>
    </MemoryRouter>,
  );
}

describe("模板编辑器字段", () => {
  it("container 显示颜色，item 显示家庭名；名称行数可选 1–4", async () => {
    for (const [kind, label, forbidden] of [
      ["container", "颜色", "件数"],
      ["item", "家庭名", "颜色"],
    ] as const) {
      const template = templateFixture(kind);
      const dataSource = createMemoryDataSource({
        labelTemplates: {
          list: vi.fn(async () => readResult<LabelTemplateListResponse>({ items: [template] })),
          preview: vi.fn(async () => readResult(previewFixture())),
        },
      });
      renderInApp(<LabelTemplateEditor templateId={template.id} />, dataSource);
      await screen.findByTestId("template-editor-form");
      const nameLines = screen.getByLabelText("名称行数") as HTMLSelectElement;
      expect(Array.from(nameLines.options).map((option) => option.value)).toEqual(["1", "2", "3", "4"]);
      expect(screen.getByText(label)).toBeTruthy();
      expect(screen.queryByText(forbidden)).toBeNull();
      cleanup();
    }
  });
});

describe("模板编辑器：位置打印选项", () => {
  it("示例预览不接入位置选项，预览请求不携带位置模式", async () => {
    const template = { ...templateFixture("item"), name: "我的物品模板", system: false };
    const preview = vi.fn(async () => readResult(previewFixture()));
    const dataSource = createMemoryDataSource({
      labelTemplates: {
        list: vi.fn(async () => readResult<LabelTemplateListResponse>({ items: [template] })),
        preview,
      },
    });

    renderInApp(<LabelTemplateEditor templateId={template.id} />, dataSource);
    await screen.findByTestId("template-editor-form");
    expect(screen.queryByRole("group", { name: "位置打印方式" })).toBeNull();
    await waitFor(() => expect(preview).toHaveBeenCalled(), { timeout: 3000 });
    const request = vi.mocked(dataSource.labelTemplates.preview).mock.calls[0]![0] as {
      locationPrint?: unknown;
    };
    expect(request.locationPrint).toBeUndefined();
  });
});

describe("模板编辑器：共享数值控件与单位", () => {
  it("宽/高修正使用共享 NumberStepper 保留草稿/提交/范围，自定义尺寸单位仍在框内", async () => {
    const template = { ...templateFixture("item"), name: "我的物品模板", system: false };
    const dataSource = createMemoryDataSource({
      labelTemplates: {
        list: vi.fn(async () => readResult<LabelTemplateListResponse>({ items: [template] })),
        preview: vi.fn(async () => readResult(previewFixture())),
      },
    });

    renderInApp(<LabelTemplateEditor templateId={template.id} />, dataSource);
    await screen.findByTestId("template-editor-form");

    const widthCorrection = screen.getByRole("spinbutton", {
      name: "宽度修正千分比",
    }) as HTMLInputElement;
    const heightCorrection = screen.getByRole("spinbutton", {
      name: "高度修正千分比",
    }) as HTMLInputElement;
    for (const input of [widthCorrection, heightCorrection]) {
      const root = input.closest('[data-appearance="field"]');
      expect(root).toBeTruthy();
      const suffix = root?.querySelector(".field-affix__suffix");
      expect(suffix?.textContent).toBe("‰");
      expect(suffix?.getAttribute("aria-hidden")).toBe("true");
      expect(input.getAttribute("aria-valuemin")).toBe("-100");
      expect(input.getAttribute("aria-valuemax")).toBe("100");
      expect(input.getAttribute("aria-valuetext")).toContain("‰");
    }
    const describedBy = widthCorrection.getAttribute("aria-describedby");
    expect(describedBy).toBeTruthy();
    expect(document.getElementById(describedBy ?? "")?.textContent).toContain(
      "在汉码 App 里输入宽 40、高 30",
    );
    expect(screen.getByText("宽修正")).toBeTruthy();
    expect(screen.getByText("高修正")).toBeTruthy();
    expect(screen.queryByText("宽修正（‰）")).toBeNull();
    expect(screen.queryByText("高修正（‰）")).toBeNull();
    expect(screen.getAllByText("‰")).toHaveLength(2);
    expect(screen.getByText("打印宽/高（毫米）")).toBeTruthy();
    const printSize = screen.getByTestId("template-print-size");
    expect(printSize.textContent).toContain("宽 40、高 30");

    fireEvent.focus(widthCorrection);
    fireEvent.change(widthCorrection, { target: { value: "-" } });
    expect(widthCorrection.value).toBe("-");
    fireEvent.change(widthCorrection, { target: { value: "-50" } });
    expect(widthCorrection.value).toBe("-50");
    expect(widthCorrection.getAttribute("aria-valuenow")).toBe("-50");
    expect(printSize.textContent).toContain("宽 38、高 30");
    fireEvent.blur(widthCorrection);
    expect(widthCorrection.value).toBe("-50");
    fireEvent.focus(widthCorrection);
    fireEvent.change(widthCorrection, { target: { value: "" } });
    expect(widthCorrection.value).toBe("");
    fireEvent.blur(widthCorrection);
    expect(widthCorrection.value).toBe("-50");

    fireEvent.focus(widthCorrection);
    fireEvent.change(widthCorrection, { target: { value: "150" } });
    expect(widthCorrection.value).toBe("150");
    fireEvent.keyDown(widthCorrection, { key: "Enter" });
    expect(widthCorrection.value).toBe("100");
    expect(widthCorrection.getAttribute("aria-valuenow")).toBe("100");
    expect(printSize.textContent).toContain("宽 44、高 30");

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
