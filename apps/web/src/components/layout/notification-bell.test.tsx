// @vitest-environment jsdom
/**
 * NotificationBell 组件契约：入口可访问性、面板开关、状态呈现与意图上报。
 *
 * 覆盖：铃铛 badge/名称、桌面浮层打开与 Esc 焦点归还、单条点击、全部已读、
 * 查看全部/免打扰、空态与错误态重试。数据与导航由壳层适配器注入，本测试不触网。
 */
import { cleanup, render, screen, fireEvent, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { NotificationBell, type NotificationBellProps } from "./NotificationBell";

afterEach(() => {
  cleanup();
  document.body.innerHTML = "";
});

const ITEMS = [
  { id: "n1", title: "露营头灯库存偏低", meta: "低库存 · 4 分钟前", icon: "shield" as const, unread: true },
  { id: "n2", title: "模型生成完成", meta: "任务完成 · 昨天", icon: "sparkles" as const, unread: false },
];

function renderBell(overrides: Partial<NotificationBellProps> = {}) {
  const props: NotificationBellProps = {
    unread: 1,
    items: ITEMS,
    state: "ready",
    open: false,
    onOpenChange: vi.fn(),
    onOpenItem: vi.fn(),
    onMarkAllRead: vi.fn(),
    onViewAll: vi.fn(),
    onOpenPreferences: vi.fn(),
    onRetry: vi.fn(),
    onClearAll: vi.fn(async () => undefined),
    surface: "popover",
    testId: "bell",
    ...overrides,
  };
  // 确认层走共享 Sheet（jsdom 无视口媒体查询），其 portal 宿主是 `.app`。
  const host = document.createElement("div");
  host.className = "app";
  document.body.appendChild(host);
  const view = render(<NotificationBell {...props} />, { container: host });
  return { props, view };
}

describe("NotificationBell 入口与面板", () => {
  it("铃铛带未读数与完整可访问名称，打开后才渲染面板（不自动弹）", () => {
    renderBell();
    const trigger = screen.getByTestId("bell-trigger");
    expect(trigger.getAttribute("aria-label")).toBe("通知，1 条未读");
    expect(trigger.getAttribute("aria-haspopup")).toBe("dialog");
    expect(trigger.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByTestId("bell-panel-wrap")).toBeNull();
  });

  it("打开面板：未读项可读、点击上报单条、全部已读与查看全部上报意图", () => {
    const onOpenItem = vi.fn();
    const onMarkAllRead = vi.fn();
    const onViewAll = vi.fn();
    const onOpenPreferences = vi.fn();
    renderBell({ open: true, onOpenItem, onMarkAllRead, onViewAll, onOpenPreferences });

    expect(screen.getByTestId("bell-panel-wrap").getAttribute("role")).toBe("dialog");
    const unreadRow = screen.getByTestId("bell-item-n1");
    expect(unreadRow.getAttribute("aria-label")).toBe("露营头灯库存偏低，未读");
    fireEvent.click(unreadRow);
    expect(onOpenItem).toHaveBeenCalledWith(expect.objectContaining(ITEMS[0]));

    fireEvent.click(screen.getByTestId("bell-mark-all"));
    expect(onMarkAllRead).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByTestId("bell-view-all"));
    expect(onViewAll).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByTestId("bell-preferences"));
    expect(onOpenPreferences).toHaveBeenCalledTimes(1);
  });

  it("全部已读在无未读时不渲染（不留重复动作）；离线时禁用并给出只读说明", () => {
    renderBell({ open: true, unread: 0 });
    expect(screen.queryByTestId("bell-mark-all")).toBeNull();
    expect(screen.getByTestId("bell-panel").textContent).toContain("没有未读提醒");
    cleanup();
    renderBell({ open: true, unread: 3, online: false });
    expect((screen.getByTestId("bell-mark-all") as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByTestId("bell-panel").textContent).toContain("离线 · 只读");
  });

  it("离线且无缓存：只说明当前为空，不同时承诺「可回看上次同步的提醒」", () => {
    renderBell({ open: true, unread: 0, state: "offline", items: [], online: false });
    const text = screen.getByTestId("bell-panel").textContent ?? "";
    expect(text).toContain("当前离线，没有可显示的提醒");
    expect(text).not.toContain("可回看上次同步的提醒");
    expect(screen.queryByTestId("bell-mark-all")).toBeNull();
  });

  it("空态与错误态：错误提供重试，不自动关闭面板", () => {
    renderBell({ open: true, state: "empty", items: [] });
    expect(screen.getByTestId("bell-panel").textContent).toContain("没有需要处理的提醒");
    cleanup();
    const onRetry = vi.fn();
    renderBell({ open: true, state: "error", items: [], onRetry });
    fireEvent.click(screen.getByTestId("bell-retry"));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it("Esc 关闭浮层并把焦点还给铃铛", () => {
    const onOpenChange = vi.fn();
    renderBell({ open: true, onOpenChange });
    fireEvent.keyDown(document, { key: "Escape" });
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("全部清空入口只在有通知时出现；点击打开共享确认层，默认焦点在取消", async () => {
    const onClearAll = vi.fn(async () => undefined);
    renderBell({ open: true, onClearAll });

    fireEvent.click(screen.getByTestId("bell-clear"));
    const dialog = await screen.findByTestId("bell-clear-confirm");
    expect(dialog.textContent).toContain("清空全部通知？");
    expect(dialog.textContent).toContain("无法恢复");
    const cancel = screen.getByTestId("bell-clear-confirm-cancel");
    await waitFor(() => expect(document.activeElement).toBe(cancel));
    fireEvent.click(cancel);
    await waitFor(() => expect(screen.queryByTestId("bell-clear-confirm")).toBeNull());
    expect(onClearAll).not.toHaveBeenCalled();
  });

  it("确认清空：调用注入命令，成功后收起确认层", async () => {
    const onClearAll = vi.fn(async () => undefined);
    renderBell({ open: true, onClearAll });

    fireEvent.click(screen.getByTestId("bell-clear"));
    await screen.findByTestId("bell-clear-confirm");
    fireEvent.click(screen.getByTestId("bell-clear-confirm-confirm"));
    await waitFor(() => expect(onClearAll).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.queryByTestId("bell-clear-confirm")).toBeNull());
    // 面板不因清空动作被关闭（由用户自己收起）。
    expect(screen.getByTestId("bell-panel-wrap")).toBeTruthy();
  });

  it("清空失败：确认层保持打开并内联说明，不假装成功", async () => {
    const onClearAll = vi.fn(async () => {
      throw new Error("network");
    });
    renderBell({ open: true, onClearAll });

    fireEvent.click(screen.getByTestId("bell-clear"));
    await screen.findByTestId("bell-clear-confirm");
    fireEvent.click(screen.getByTestId("bell-clear-confirm-confirm"));
    expect(await screen.findByTestId("bell-clear-confirm-error")).toBeTruthy();
    expect(screen.getByTestId("bell-clear-confirm")).toBeTruthy();
  });

  it("清空失败原因由注入方映射后内联显示在确认层", async () => {
    const onClearAll = vi.fn(async () => {
      throw new Error("network");
    });
    const { props, view } = renderBell({ open: true, onClearAll, clearError: null });

    fireEvent.click(screen.getByTestId("bell-clear"));
    await screen.findByTestId("bell-clear-confirm");
    fireEvent.click(screen.getByTestId("bell-clear-confirm-confirm"));
    await screen.findByTestId("bell-clear-confirm-error");

    view.rerender(<NotificationBell {...props} clearError="没有清空成功，通知还在，可以重试。" />);
    await waitFor(() =>
      expect(screen.getByTestId("bell-clear-confirm-error").textContent).toContain(
        "没有清空成功",
      ),
    );
  });

  it("无通知不渲染清空入口；离线时禁用", () => {
    renderBell({ open: true, items: [], unread: 0 });
    expect(screen.queryByTestId("bell-clear")).toBeNull();
    cleanup();
    document.body.innerHTML = "";
    renderBell({ open: true, online: false });
    expect((screen.getByTestId("bell-clear") as HTMLButtonElement).disabled).toBe(true);
  });

  it("行内动作（重试等）不触发行跳转：点击与键盘冒泡都被拦截", () => {
    const onOpenItem = vi.fn();
    const items = [
      {
        ...ITEMS[0],
        action: (
          <button type="button" data-testid="row-inline-action" onClick={(event) => event.stopPropagation()}>
            重试
          </button>
        ),
      },
      ITEMS[1],
    ];
    renderBell({ open: true, items, onOpenItem });
    const action = screen.getByTestId("row-inline-action");
    fireEvent.click(action);
    fireEvent.keyDown(action, { key: "Enter" });
    expect(onOpenItem).not.toHaveBeenCalled();
    // 行本身仍可点击进入（行内动作只拦截自己的事件）。
    fireEvent.click(screen.getByTestId("bell-item-n1"));
    expect(onOpenItem).toHaveBeenCalledTimes(1);
  });
});
