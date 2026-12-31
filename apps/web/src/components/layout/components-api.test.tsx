// @vitest-environment jsdom
/**
 * 状态面板与细条的行为契约。
 *
 * 覆盖：StatePanel 六态角色/静默骨架、Banner 语义与动作、Badge tone 映射、
 * SectionHeader 标题+单个动作。七态文案来源由 PageState 测试覆盖，这里只锁结构。
 */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { Badge } from "./Badge";
import { Banner } from "./Banner";
import { SectionHeader } from "./SectionHeader";
import { StatePanel } from "./StatePanel";

afterEach(cleanup);

describe("StatePanel", () => {
  it("empty 态渲染标题/说明与主行动，角色为 alert", () => {
    const onAction = vi.fn();
    render(
      <StatePanel
        kind="empty"
        icon="box"
        title="还没有收纳盒"
        description="创建一个收纳盒后，散件就有位置了。"
        actionLabel="新建收纳盒"
        onAction={onAction}
        testId="panel"
      />,
    );
    expect(screen.getByTestId("panel").getAttribute("data-state")).toBe("empty");
    expect(screen.getByRole("alert")).toBeTruthy();
    expect(screen.getByText("还没有收纳盒")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "新建收纳盒" }));
    expect(onAction).toHaveBeenCalledTimes(1);
  });

  it("loading 态用 status + aria-busy，并渲染骨架", () => {
    const { container } = render(
      <StatePanel kind="loading" icon="clock" title="正在加载" testId="panel" />,
    );
    const panel = screen.getByTestId("panel");
    expect(panel.getAttribute("role")).toBe("status");
    expect(panel.getAttribute("aria-busy")).toBe("true");
    expect(container.querySelectorAll("[aria-hidden='true']").length).toBeGreaterThan(0);
  });

  it("静默 loading 不渲染标题，只有读屏播报与骨架", () => {
    render(<StatePanel kind="loading" icon="clock" title="正在加载" silent testId="panel" />);
    const panel = screen.getByTestId("panel");
    expect(panel.getAttribute("data-silent")).toBe("1");
    expect(panel.querySelector(".sr-only")?.textContent).toBe("正在加载");
    expect(screen.queryByText("正在加载", { selector: ".t-title-3" })).toBeNull();
  });

  it("conflict 态提供两个动作", () => {
    const reload = vi.fn();
    const redo = vi.fn();
    render(
      <StatePanel
        kind="conflict"
        icon="history"
        title="家人刚修改过"
        actionLabel="重新加载"
        onAction={reload}
        secondaryActionLabel="保留并重做"
        onSecondaryAction={redo}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "重新加载" }));
    fireEvent.click(screen.getByRole("button", { name: "保留并重做" }));
    expect(reload).toHaveBeenCalledTimes(1);
    expect(redo).toHaveBeenCalledTimes(1);
  });

  it("density 默认 regular、compact 输出 data-density 且保留状态语义与动作", () => {
    const { rerender } = render(
      <StatePanel kind="empty" icon="box" title="还没有收纳盒" testId="panel" />,
    );
    expect(screen.getByTestId("panel").getAttribute("data-density")).toBe("regular");

    const onAction = vi.fn();
    rerender(
      <StatePanel
        kind="empty"
        icon="box"
        title="这个收纳盒还是空的"
        density="compact"
        actionLabel="放入物品"
        onAction={onAction}
        testId="panel"
      />,
    );
    const panel = screen.getByTestId("panel");
    expect(panel.getAttribute("data-density")).toBe("compact");
    expect(panel.getAttribute("data-state")).toBe("empty");
    expect(panel.getAttribute("role")).toBe("alert");
    fireEvent.click(screen.getByRole("button", { name: "放入物品" }));
    expect(onAction).toHaveBeenCalledTimes(1);
  });

  it("compact 静默 loading 仍只有读屏播报与骨架", () => {
    render(
      <StatePanel
        kind="loading"
        icon="clock"
        title="正在加载"
        silent
        density="compact"
        testId="panel"
      />,
    );
    const panel = screen.getByTestId("panel");
    expect(panel.getAttribute("data-density")).toBe("compact");
    expect(panel.getAttribute("data-silent")).toBe("1");
    expect(panel.querySelector(".sr-only")?.textContent).toBe("正在加载");
    expect(screen.queryByText("正在加载", { selector: ".t-title-3" })).toBeNull();
  });
});

describe("Banner", () => {
  it("渲染标题/说明/单个动作，role 由调用方决定", () => {
    const onRetry = vi.fn();
    render(
      <Banner
        title="离线 · 只读"
        caption="联网后才能修改。"
        icon="globe"
        actionLabel="重试联网"
        onAction={onRetry}
        role="status"
        testId="banner"
      />,
    );
    const banner = screen.getByTestId("banner");
    expect(banner.getAttribute("role")).toBe("status");
    expect(screen.getByText("离线 · 只读")).toBeTruthy();
    const action = screen.getByRole("button", { name: "重试联网" });
    expect(action.className).toContain("btn--link");
    fireEvent.click(action);
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it("没有动作时不渲染按钮", () => {
    render(<Banner title="上传能力边界" caption="仅支持小体积文件。" role="note" />);
    expect(screen.queryByRole("button")).toBeNull();
  });
});

describe("Badge", () => {
  it("tone 映射到共享视觉类并输出 data-tone", () => {
    const { container } = render(
      <>
        <Badge>待归位</Badge>
        <Badge tone="danger">补货</Badge>
        <Badge tone="success">在库</Badge>
        <Badge tone="muted">已停用</Badge>
      </>,
    );
    const badges = [...container.querySelectorAll("span")];
    expect(badges[0]?.className).toBe("badge");
    expect(badges[0]?.getAttribute("data-tone")).toBe("neutral");
    expect(badges[1]?.className).toContain("badge--danger");
    expect(badges[2]?.className).toContain("badge--green");
    expect(badges[3]?.className).toContain("badge--muted");
  });
});

describe("SectionHeader", () => {
  it("标题固定 h2；动作只有一个", () => {
    const onAction = vi.fn();
    render(<SectionHeader title="最近归位" action="全部物品" onAction={onAction} />);
    expect(screen.getByRole("heading", { level: 2 }).textContent).toBe("最近归位");
    fireEvent.click(screen.getByRole("button", { name: /全部物品/u }));
    expect(onAction).toHaveBeenCalledTimes(1);
  });

  it("没有动作时只渲染标题", () => {
    render(<SectionHeader title="总览" />);
    expect(screen.queryByRole("button")).toBeNull();
  });
});
