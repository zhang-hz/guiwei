// @vitest-environment jsdom
/**
 * Run 面板的阶段进度、已用时长与活跃提示契约。
 *
 * 职责：验证阶段标签映射（已知/未知/空）、步骤条当前步与已完成/待处理状态、
 * 已用时长格式，以及活跃时「关闭后继续生成」提示。
 *
 * 边界：不覆盖 Run 动作提交、轮询与内容链语义；只渲染受控 Run 投影。
 *
 * 依赖方向：`RunPanel` + `features/model-library/view-model`；不触网、不使用数据层。
 *
 * 关键不变量：未知阶段不渲染步骤条；终态不显示「继续生成」提示。
 */
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import type { ModelRunView } from "@guiwei/shared";

import { RunPanel } from "./RunPanel";
import { RUN_STAGE_LABELS, RUN_STAGE_ORDER, runStageLabel } from "../view-model";

afterEach(cleanup);

/** 活跃 Run 夹具。 */
const ACTIVE_RUN: ModelRunView = {
  id: "run-1",
  targetId: "target-1",
  modelId: "model-1",
  status: "running",
  cancelRequested: false,
  createdAt: "2026-01-01T00:00:00Z",
  startedAt: "2026-01-01T00:00:00Z",
  finishedAt: null,
};

/** 终态 Run 夹具：1 分 05 秒。 */
const FINISHED_RUN: ModelRunView = {
  ...ACTIVE_RUN,
  status: "succeeded",
  finishedAt: "2026-01-01T00:01:05Z",
};

/** 渲染 Run 面板。 */
function renderPanel(run: ModelRunView, stage?: string) {
  render(
    <RunPanel
      run={run}
      stage={stage}
      onCancel={() => undefined}
      onContinue={() => undefined}
      onCheck={() => undefined}
      pending={false}
      actionError={null}
    />,
  );
}

describe("Run 阶段标签", () => {
  it("已知阶段返回中文，未知阶段原样返回，空返回 null", () => {
    expect(RUN_STAGE_ORDER).toHaveLength(6);
    expect(RUN_STAGE_LABELS.compiling).toBe("编译");
    expect(runStageLabel("authoring")).toBe("创作内容");
    expect(runStageLabel("future-stage")).toBe("future-stage");
    expect(runStageLabel("")).toBeNull();
    expect(runStageLabel()).toBeNull();
    expect(runStageLabel(null)).toBeNull();
  });
});

describe("Run 阶段步骤条", () => {
  it("已知阶段渲染 6 步：当前步高亮、之前完成、之后待处理", () => {
    renderPanel(ACTIVE_RUN, "compiling");

    const steps = screen.getByTestId("run-stage-steps");
    const items = [...steps.querySelectorAll("li")];
    expect(items).toHaveLength(6);
    expect(items[2]?.getAttribute("data-state")).toBe("current");
    expect(items[2]?.getAttribute("aria-current")).toBe("step");
    expect(items[2]?.textContent).toBe("编译");
    expect(items[0]?.getAttribute("data-state")).toBe("done");
    expect(items[1]?.getAttribute("data-state")).toBe("done");
    expect(items[3]?.getAttribute("data-state")).toBe("pending");
    expect(items[5]?.getAttribute("data-state")).toBe("pending");
  });

  it("未知阶段不渲染步骤条，保留原字符串说明", () => {
    renderPanel(ACTIVE_RUN, "future-stage");

    expect(screen.queryByTestId("run-stage-steps")).toBeNull();
    expect(screen.getByText("阶段 future-stage")).toBeTruthy();
  });

  it("阶段缺失时不渲染步骤条也不显示阶段说明", () => {
    renderPanel(ACTIVE_RUN);

    expect(screen.queryByTestId("run-stage-steps")).toBeNull();
    expect(screen.queryByText(/^阶段 /u)).toBeNull();
  });
});

describe("Run 已用时长与活跃提示", () => {
  it("终态已用时长停在 finishedAt（m:ss）且不显示继续生成提示", () => {
    renderPanel(FINISHED_RUN, "drafting");

    expect(screen.getByTestId("run-elapsed").textContent).toBe("已用 1:05");
    expect(screen.queryByTestId("run-active-hint")).toBeNull();
  });

  it("活跃时显示「关闭后仍会继续生成」提示", () => {
    renderPanel(ACTIVE_RUN, "rendering");

    expect(screen.getByTestId("run-active-hint").textContent).toContain(
      "关闭后仍会继续生成；可在工作台查看进展。",
    );
    // 活跃时已用时长按秒刷新，初值为合法 m:ss。
    expect(screen.getByTestId("run-elapsed").textContent).toMatch(/^已用 \d+(?::\d{2}){1,2}$/u);
  });
});
