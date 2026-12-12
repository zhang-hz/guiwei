// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ScreenScaffold } from "./ScreenScaffold";
import { ShellChromeProvider, useShellChromeState } from "./shell-chrome";

afterEach(cleanup);

function SurfaceProbe() {
  const { surface } = useShellChromeState();
  return <span data-testid="surface-tone">{surface}</span>;
}

function ActionsProbe() {
  const { actionsOpen } = useShellChromeState();
  return <span data-testid="actions-open">{actionsOpen ? "1" : "0"}</span>;
}

describe("ScreenScaffold 结构契约", () => {
  it("唯一滚动视口：只有 .screen__body 带 data-scroll-root", () => {
    const { container } = render(
      <ScreenScaffold kind="pushed" title="房间管理">
        <p>内容</p>
      </ScreenScaffold>,
    );
    const roots = container.querySelectorAll("[data-scroll-root]");
    expect(roots).toHaveLength(1);
    expect(roots[0]?.className).toContain("screen__body");
    expect(container.querySelector("[data-scaffold]")?.getAttribute("data-scaffold")).toBe("pushed");
  });

  it("五行结构：安全区 / 导航 / 工具栏 / 滚动 / 安全区；底部动作进浮动坞", () => {
    const { container } = render(
      <ScreenScaffold
        kind="pushed"
        title="提醒中心"
        subtitle="3 条未读"
        onBack={() => undefined}
        toolbar={<span>筛选</span>}
        actionBar={<button type="button">保存</button>}
        measure="form"
      >
        <p>列表</p>
      </ScreenScaffold>,
    );
    const root = container.querySelector(".screen");
    expect(root?.className).toContain("screen--pushed");
    expect(container.querySelector(".screen__safe-top")?.getAttribute("aria-hidden")).toBe("true");
    expect(container.querySelector("[data-scaffold-nav]")).not.toBeNull();
    expect(container.querySelector(".screen__toolbar")).not.toBeNull();
    // 固定操作行已移除：actionBar 渲染在安全区之上的透明浮动坞内，不得再有第二条底栏。
    expect(container.querySelector(".screen__actions")).toBeNull();
    expect(container.querySelector(".screen__dock")).not.toBeNull();
    expect(container.querySelector(".screen__dock")?.textContent).toContain("保存");
    expect(container.querySelector(".screen__safe-bottom")?.getAttribute("aria-hidden")).toBe("true");
    expect(container.querySelector(".page-column")?.className).toContain("page-column--form");
  });

  it("tab 页不渲染导航行；固定页头占用第 2 行", () => {
    const { container } = render(
      <ScreenScaffold kind="tab" header={<header>家庭</header>} measure="page">
        <p>内容</p>
      </ScreenScaffold>,
    );
    expect(container.querySelector("[data-scaffold-nav]")).toBeNull();
    expect(container.querySelector("[data-scaffold-header]")?.textContent).toBe("家庭");
  });

  it("状态页替代 children，并不渲染 actionBar", () => {
    render(
      <ScreenScaffold
        kind="tab"
        state={<div>加载中</div>}
        actionBar={<button type="button">保存</button>}
      >
        <p>真实内容</p>
      </ScreenScaffold>,
    );
    expect(screen.getByText("加载中")).toBeTruthy();
    expect(screen.queryByText("真实内容")).toBeNull();
    expect(screen.queryByRole("button", { name: "保存" })).toBeNull();
  });

  it("滚动超过 2px 时在根节点标记 data-scrolled，供导航/页头滚动玻璃使用", () => {
    const onScrolledChange = vi.fn();
    const { container } = render(
      <ScreenScaffold kind="tab" onScrolledChange={onScrolledChange}>
        <p>内容</p>
      </ScreenScaffold>,
    );
    const body = container.querySelector<HTMLElement>("[data-scroll-root]");
    const root = container.querySelector<HTMLElement>(".screen");
    if (!body) throw new Error("缺少滚动视口");

    Object.defineProperty(body, "scrollTop", { value: 24, configurable: true });
    fireEvent.scroll(body);
    expect(root?.dataset.scrolled).toBe("1");
    expect(onScrolledChange).toHaveBeenCalledWith(true);

    Object.defineProperty(body, "scrollTop", { value: 0, configurable: true });
    fireEvent.scroll(body);
    expect(root?.dataset.scrolled).toBe("0");
    expect(onScrolledChange).toHaveBeenLastCalledWith(false);
  });

  it("滚动引用可直接读写，供页面命令式滚动", () => {
    const scrollRef = { current: null as HTMLDivElement | null };
    const { container } = render(
      <ScreenScaffold kind="tab" scrollRef={scrollRef}>
        <p>内容</p>
      </ScreenScaffold>,
    );
    expect(scrollRef.current).toBe(container.querySelector("[data-scroll-root]"));
  });

  it("底部操作行通过壳层状态发布：全局浮层按它避让，页面无需 :has 反选", () => {
    const view = render(
      <ShellChromeProvider>
        <ScreenScaffold kind="pushed" title="模型库" actionBar={<button type="button">生成模型</button>}>
          <p>内容</p>
        </ScreenScaffold>
        <ActionsProbe />
      </ShellChromeProvider>,
    );
    expect(screen.getByTestId("actions-open").textContent).toBe("1");

    view.rerender(
      <ShellChromeProvider>
        <ScreenScaffold kind="pushed" title="模型库">
          <p>内容</p>
        </ScreenScaffold>
        <ActionsProbe />
      </ShellChromeProvider>,
    );
    expect(screen.getByTestId("actions-open").textContent).toBe("0");
  });

  it("surface 通过壳层状态发布，卸载后回落到纸面基调", () => {
    const view = render(
      <ShellChromeProvider>
        <ScreenScaffold kind="immersive" measure="none" surface="scan">
          <p>取景</p>
        </ScreenScaffold>
        <SurfaceProbe />
      </ShellChromeProvider>,
    );
    expect(screen.getByTestId("surface-tone").textContent).toBe("scan");

    view.rerender(
      <ShellChromeProvider>
        <ScreenScaffold kind="pushed" surface="paper">
          <p>普通页</p>
        </ScreenScaffold>
        <SurfaceProbe />
      </ShellChromeProvider>,
    );
    expect(screen.getByTestId("surface-tone").textContent).toBe("paper");
  });
});
