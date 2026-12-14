// @vitest-environment jsdom
/**
 * 工作台表格列测试：模型名列只表达作用域 + 名称，不再出现分类副行；
 * 操作列只有唯一主操作（整行点击负责打开详情）。
 *
 * 覆盖「分类属于目录卡/详情/筛选，不是工作台名称副行」的展示契约；服务端 DTO、
 * 权限与动作语义不在本层证明。
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, renderHook, screen } from "@testing-library/react";

import { useWorkbenchColumns } from "./workbench-columns";
import { makeWorkbenchRow } from "../../../features/model-library/test-fixtures";

afterEach(cleanup);

/** 渲染 hook 并返回列定义。 */
function columns(options: { runStages?: ReadonlyMap<string, string> } = {}) {
  const { result } = renderHook(() =>
    useWorkbenchColumns({ onRowAction: vi.fn(), ...options }),
  );
  return result.current;
}

/** 生成目标列的外层文本（Badge 与阶段在同一 span 内，需按整体文本匹配）。 */
function cellText(text: string) {
  return screen.getByText(
    (_, element) => element?.classList.contains("adm-cell__sub") === true && element.textContent === text,
  );
}

/** 渲染单列的单元格内容。 */
function renderCell(
  columnId: string,
  row = makeWorkbenchRow(),
  options: { runStages?: ReadonlyMap<string, string> } = {},
) {
  const column = columns(options).find((entry) => entry.id === columnId);
  expect(column).toBeTruthy();
  render(<>{column?.render(row)}</>);
}

describe("工作台模型列", () => {
  it("只展示作用域 Badge 与模型名，不渲染分类副行", () => {
    renderCell("name", makeWorkbenchRow({ name: "藤篮", category: "收纳", scope: "family" }));

    expect(screen.getByText("藤篮")).toBeTruthy();
    expect(screen.getByText("家庭")).toBeTruthy();
    expect(screen.queryByText("收纳")).toBeNull();
    expect(screen.queryByText("未分类")).toBeNull();
  });

  it("分类为空的模型也不出现「未分类」副行", () => {
    renderCell("name", makeWorkbenchRow({ category: null }));

    expect(screen.queryByText("未分类")).toBeNull();
    expect(screen.getByText("藤篮")).toBeTruthy();
  });
});

describe("工作台分类列", () => {
  it("分类用只读 Tag 渲染，属于独立列而不是名称副行", () => {
    renderCell("category", makeWorkbenchRow({ category: "收纳" }));

    const tag = screen.getByText("收纳");
    expect(tag.tagName).toBe("SPAN");
    expect(tag.getAttribute("data-readonly")).toBe("true");
    expect(tag.getAttribute("title")).toBe("收纳");
  });

  it("没有分类时显示 muted「未分类」而不是空 Tag", () => {
    renderCell("category", makeWorkbenchRow({ category: null }));

    expect(screen.getByText("未分类")).toBeTruthy();
    expect(screen.queryByText("收纳")).toBeNull();
  });
});

describe("工作台生成列", () => {
  it("活跃生成在生成目标状态后追加阶段中文名", () => {
    renderCell(
      "production",
      makeWorkbenchRow({
        activeRun: { id: "run-1", status: "running", cancelRequested: false },
        latestTarget: {
          id: "target-1",
          status: "running",
          updatedAt: "2026-01-01T00:00:00Z",
        },
      }),
      { runStages: new Map([["run-1", "compiling"]]) },
    );

    expect(cellText("生成中 · 编译")).toBeTruthy();
  });

  it("无阶段显示生成中；取消请求优先显示取消中", () => {
    renderCell("production", makeWorkbenchRow({
      activeRun: { id: "run-2", status: "running", cancelRequested: false },
    }));
    expect(cellText("无生成目标 · 生成中")).toBeTruthy();
    cleanup();

    renderCell(
      "production",
      makeWorkbenchRow({
        activeRun: { id: "run-3", status: "running", cancelRequested: true },
      }),
      { runStages: new Map([["run-3", "rendering"]]) },
    );
    expect(cellText("无生成目标 · 取消中")).toBeTruthy();
  });
});

describe("工作台操作列", () => {
  it("只保留唯一主操作，不再重复与整行点击等价的「详情」", () => {
    renderCell("actions");

    expect(screen.getAllByRole("button")).toHaveLength(1);
    expect(screen.queryByText("详情")).toBeNull();
  });
});
