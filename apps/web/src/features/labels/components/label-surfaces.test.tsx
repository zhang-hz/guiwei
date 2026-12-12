// @vitest-environment jsdom
/**
 * 标签基础表面组件测试：纸面预览、校验清单、码胶囊。
 *
 * 只验证结构/语义/文案（不触网）；视觉由共享 token 与 CSS Module 承担。
 * 警告链路同时验证作用域：标签警告只在这类清单内联展示，不得进入全局提示宿主。
 */
import { act } from "react";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { LabelPreviewResponse, LabelWarning } from "@guiwei/shared";

import { publishResponseWarnings } from "../../../data/http/warnings-bus";
import { WarningsToast } from "../../../components/Overlays";
import { CodeChip } from "../../codes/components/CodeChip";
import { LabelPaperPreview } from "./LabelPaperPreview";
import { PrintCheckList } from "./PrintCheckList";

// jsdom 下手动调用 act 需要显式声明；testing-library 的 render 同样依赖这个标记。
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

afterEach(() => {
  cleanup();
});

/** 预览响应夹具（40×30 dots）。 */
const preview: LabelPreviewResponse = {
  previewDataUrl: "data:image/png;base64,AAA",
  warnings: [],
  widthDots: 320,
  heightDots: 240,
  qrBoxDots: 180,
  previewKey: "preview-key",
};

describe("LabelPaperPreview", () => {
  it("有预览时渲染纯纸面图并标注尺寸说明", () => {
    render(<LabelPaperPreview preview={preview} />);
    const img = screen.getByRole("img", { name: /标签纸预览/ });
    expect(img.getAttribute("src")).toBe(preview.previewDataUrl);
    expect(screen.getByText(/40 × 30 毫米/)).toBeTruthy();
  });

  it("加载中给骨架、失败时给内联错误与重试（不发占位图）", async () => {
    const retry = vi.fn();
    render(<LabelPaperPreview preview={null} loading errorText="标签没有生成成功。" onRetry={retry} />);
    expect(screen.getByRole("alert").textContent).toContain("标签没有生成成功");
    expect(screen.queryByRole("img")).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "重试" }));
    expect(retry).toHaveBeenCalledTimes(1);
  });
});

describe("PrintCheckList", () => {
  const warnings: LabelWarning[] = [
    { code: "LABEL_TEXT_TRUNCATED", message: "名称会被截断" },
    { code: "LABEL_TEXT_TRUNCATED", message: "名称会被截断" },
  ];

  it("聚合全部阻断项（不只首条）并列出字段", () => {
    render(
      <PrintCheckList
        errors={[
          { code: "LABEL_FIELD_MISSING", message: "名称不能为空", field: "name" },
          { code: "LABEL_FONT_MISSING_GLYPH", message: "缺少字形：𠮷", field: "name" },
        ]}
      />,
    );
    expect(screen.getByRole("alert").textContent).toContain("有 2 项需要先调整");
    expect(screen.getByText(/名称不能为空/)).toBeTruthy();
    expect(screen.getByText(/缺少字形/)).toBeTruthy();
  });

  it("警告去重且不阻断；无问题显示检查通过", () => {
    render(<PrintCheckList warnings={warnings} />);
    expect(screen.getByText("可以导出，有 1 条提醒")).toBeTruthy();
    expect(screen.getAllByText("名称会被截断")).toHaveLength(1);
  });

  it("无阻断无警告时显示检查通过", () => {
    render(<PrintCheckList warnings={[]} />);
    expect(screen.getByText("检查通过")).toBeTruthy();
  });

  it("预览警告只在标签清单内联展示，不进入全局警告提示", () => {
    render(
      <>
        <PrintCheckList warnings={warnings} />
        <WarningsToast />
      </>,
    );

    act(() => {
      publishResponseWarnings({ warnings }, { requestPath: "/label-templates/preview" });
    });

    expect(screen.getByText("可以导出，有 1 条提醒")).toBeTruthy();
    expect(screen.getAllByText("名称会被截断")).toHaveLength(1);
    expect(screen.queryByTestId("warning-toasts")).toBeNull();
  });
});

describe("CodeChip", () => {
  it("展示 17 位等宽码并可复制到剪贴板（成功后回调）", async () => {
    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    });
    const onCopied = vi.fn();
    render(<CodeChip code="GW-0123-1000123-0" onCopied={onCopied} />);
    expect(screen.getByText("GW-0123-1000123-0")).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "复制标签码" }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith("GW-0123-1000123-0"));
    expect(onCopied).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("button", { name: "标签码已复制" })).toBeTruthy();
  });

  it("剪贴板拒绝时走失败回调，不抛错", async () => {
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText: vi.fn(async () => Promise.reject(new Error("denied"))) },
      configurable: true,
    });
    const onCopyError = vi.fn();
    render(<CodeChip code="GW-0123-1000123-0" onCopyError={onCopyError} />);
    await userEvent.click(screen.getByRole("button", { name: "复制标签码" }));
    await waitFor(() => expect(onCopyError).toHaveBeenCalledTimes(1));
  });
});
