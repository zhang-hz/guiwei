// @vitest-environment jsdom
/**
 * 管理台壳层交互（挂载态）：运行时注册、键盘分发、命令面板、帮助、密度与导出。
 *
 * 静态渲染测试只能验证结构；这里挂载真实组件树，验证：
 * - 视图注册行控制器/命令/状态后，壳层 J/K/Space/Enter/E 与头部导出生效；
 * - G 序列切视图、⌘K 命令面板、? 帮助、Esc 分层、/ 聚焦搜索；
 * - 密度三档写入 localStorage `guiwei-admin` 并同步 html dataset。
 */
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";

vi.mock("../../features/admin/queries", () => ({
  useAdminStatsQuery: () => ({
    data: { counts: { lowStock: 2 } },
    isFetching: false,
    dataUpdatedAt: 0,
  }),
}));

import { SessionProvider } from "../../app/providers/SessionProvider";
import { PlatformProvider } from "../../platform/PlatformContext";
import { DesktopDialog } from "../../components/desktop/Dialog";
import {
  useAdminStatus,
  useRegisterAdminCommands,
  useRegisterAdminRows,
} from "./admin-runtime";
import { ADMIN_PREFERENCES_KEY, DEFAULT_ADMIN_PREFERENCES, updateAdminPreferences } from "./admin-preferences";
import { AdminConsole } from "./AdminConsole";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

afterEach(() => {
  cleanup();
});

beforeEach(() => {
  window.localStorage.clear();
  updateAdminPreferences(DEFAULT_ADMIN_PREFERENCES);
  window.localStorage.clear();
  delete document.documentElement.dataset.adminDensity;
});

/** 模拟视图：注册行控制器/命令/状态，并渲染搜索框 + 一个可打开的桌面对话框。 */
function AdminProbe({ onOpen, onExport, onEdit, onDialogConfirm }: {
  onOpen: () => void;
  onExport: () => void;
  onEdit: () => void;
  onDialogConfirm?: () => void;
}) {
  const location = useLocation();
  const [activeIndex, setActiveIndex] = useState(0);
  const [selectedCount, setSelectedCount] = useState(0);
  const [dialogOpen, setDialogOpen] = useState(false);

  useRegisterAdminRows({
    rowCount: 3,
    activeIndex,
    selectedCount,
    setActiveIndex,
    toggleSelection: () => setSelectedCount((count) => (count > 0 ? 0 : 1)),
    openActive: onOpen,
    clearSelection: () => setSelectedCount(0),
  });
  useRegisterAdminCommands([
    { id: "export", label: "导出数据包", group: "操作", run: onExport },
    { id: "edit", label: "编辑当前物品", group: "当前对象", run: onEdit },
  ]);
  useAdminStatus({ count: "已加载 3 / 共 3", selectedCount });

  return (
    <div data-testid="probe" data-path={location.pathname} data-active={activeIndex}>
      <input data-admin-search-input aria-label="搜索物品" />
      <button type="button" onClick={() => setDialogOpen(true)} data-testid="probe-open-dialog">
        打开对话框
      </button>
      <DesktopDialog
        open={dialogOpen}
        title="确认操作"
        size="sm"
        onClose={() => setDialogOpen(false)}
        footer={
          <>
            <button
              type="button"
              className="btn btn--ghost btn--sm"
              onClick={() => setDialogOpen(false)}
              data-testid="admin-dialog-cancel"
            >
              取消
            </button>
            <button
              type="button"
              className="btn btn--primary btn--sm"
              onClick={() => {
                onDialogConfirm?.();
                setDialogOpen(false);
              }}
              data-testid="admin-dialog-submit"
            >
              确认
            </button>
          </>
        }
      >
        <p>对话框内容</p>
      </DesktopDialog>
    </div>
  );
}

function renderConsole(spies: {
  onOpen: () => void;
  onExport: () => void;
  onEdit: () => void;
  onDialogConfirm?: () => void;
}) {
  return render(
    <MemoryRouter initialEntries={["/admin/items"]}>
      <PlatformProvider kind="desktop">
        <SessionProvider>
          <Routes>
            <Route path="/admin" element={<AdminConsole />}>
              <Route index element={<div data-testid="overview-probe" />} />
              <Route path="items" element={<AdminProbe {...spies} />} />
            </Route>
          </Routes>
        </SessionProvider>
      </PlatformProvider>
    </MemoryRouter>,
  );
}

describe("管理台壳层交互", () => {
  it("键盘分发：J/K/Space/Enter/E、/ 聚焦、G 序列与 Esc 分层", async () => {
    const user = userEvent.setup();
    const onOpen = vi.fn();
    const onExport = vi.fn();
    const onEdit = vi.fn();
    const { container } = renderConsole({ onOpen, onExport, onEdit });

    const probe = await screen.findByTestId("probe");
    await waitFor(() => expect(document.title).toBe("管理台 · 物品 · 归位"));
    // 行控制器注册后头部导出可用（export 命令来自视图）。
    await waitFor(() =>
      expect(
        container.querySelector<HTMLButtonElement>('[data-testid="admin-export"]')?.disabled,
      ).toBe(false),
    );

    // J 下一行、K 上一行。
    await user.keyboard("j");
    await waitFor(() => expect(probe.getAttribute("data-active")).toBe("1"));
    await user.keyboard("k");
    await waitFor(() => expect(probe.getAttribute("data-active")).toBe("0"));

    // Space 勾选后状态栏出现「已选 1」；再按 Esc 清空选择。
    await user.keyboard(" ");
    await waitFor(() =>
      expect(screen.getByTestId("admin-status-count").textContent).toContain("已选 1"),
    );
    await user.keyboard("{Escape}");
    await waitFor(() =>
      expect(screen.getByTestId("admin-status-count").textContent).not.toContain("已选"),
    );

    // Enter 打开当前行、E 编辑当前对象。
    await user.keyboard("{Enter}");
    expect(onOpen).toHaveBeenCalledTimes(1);
    await user.keyboard("e");
    expect(onEdit).toHaveBeenCalledTimes(1);

    // "/" 聚焦视图搜索框（输入框内 G 序列不劫持，先失焦再测 G）。
    await user.keyboard("/");
    expect(document.activeElement).toBe(screen.getByLabelText("搜索物品"));
    (document.activeElement as HTMLElement | null)?.blur();

    // G 序列切视图：先 G 出现等待态，再 O 进入总览。
    await user.keyboard("g");
    await waitFor(() => expect(screen.getByTestId("admin-sequence-hint")).toBeTruthy());
    await user.keyboard("o");
    await waitFor(() => expect(screen.getByTestId("overview-probe")).toBeTruthy());
    expect(screen.getByTestId("admin-console").getAttribute("data-view")).toBe("overview");
    await waitFor(() => expect(document.title).toBe("管理台 · 总览 · 归位"));
  });

  it("⌘K 命令面板、? 帮助、⌘E 导出与密度切换", async () => {
    const user = userEvent.setup();
    const onExport = vi.fn();
    const { container } = renderConsole({ onOpen: vi.fn(), onExport, onEdit: vi.fn() });
    await screen.findByTestId("probe");
    await waitFor(() =>
      expect(
        container.querySelector<HTMLButtonElement>('[data-testid="admin-export"]')?.disabled,
      ).toBe(false),
    );

    // ⌘K 打开命令面板，输入过滤后 Esc 关闭。
    await user.keyboard("{Control>}k{/Control}");
    const palette = await screen.findByTestId("admin-command-palette");
    expect(palette).toBeTruthy();
    const input = screen.getByTestId("admin-command-input");
    await user.type(input, "导出");
    await waitFor(() => {
      const items = screen.getAllByTestId("admin-command-item");
      expect(items.some((item) => item.textContent?.includes("导出数据包"))).toBe(true);
    });
    await user.keyboard("{Escape}");
    await waitFor(() =>
      expect(screen.queryByTestId("admin-command-palette")).toBeNull(),
    );

    // ? 打开快捷键帮助，Esc 关闭。
    await user.keyboard("?");
    await screen.findByTestId("admin-help");
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByTestId("admin-help")).toBeNull());

    // ⌘E 触发视图注册的导出命令。
    await user.keyboard("{Control>}e{/Control}");
    expect(onExport).toHaveBeenCalledTimes(1);

    // 密度三档：点击「舒适」→ localStorage 与 html dataset 同步。
    await user.click(screen.getByRole("tab", { name: "舒适" }));
    await waitFor(() => {
      const stored = JSON.parse(
        window.localStorage.getItem(ADMIN_PREFERENCES_KEY) ?? "{}",
      ) as { density?: string };
      expect(stored.density).toBe("comfortable");
      expect(document.documentElement.dataset.adminDensity).toBe("comfortable");
    });
  });

  it("对话框纳入浮层栈：J/Space 不劫持底层、按钮 Space 原生激活、Esc 关闭", async () => {
    const user = userEvent.setup();
    const onDialogConfirm = vi.fn();
    const { container } = renderConsole({
      onOpen: vi.fn(),
      onExport: vi.fn(),
      onEdit: vi.fn(),
      onDialogConfirm,
    });
    const probe = await screen.findByTestId("probe");
    await waitFor(() =>
      expect(
        container.querySelector<HTMLButtonElement>('[data-testid="admin-export"]')?.disabled,
      ).toBe(false),
    );

    // 打开对话框：初始焦点进入对话框（关闭按钮），浮层栈生效。
    await user.click(screen.getByTestId("probe-open-dialog"));
    const dialog = await screen.findByTestId("admin-dialog");
    // 初始聚焦由 rAF 延迟到下一帧。先等焦点真正进入对话框，再做键盘操作；
    // 否则后续 blur 与 rAF 竞争，rAF 可能把焦点送回关闭按钮，Space 就会关闭对话框。
    await waitFor(() => expect(dialog.contains(document.activeElement)).toBe(true));

    // 对话框打开时：J 不移动底层行；Space 在非交互焦点（面板本身）上也不勾选底层行。
    dialog.focus();
    expect(document.activeElement).toBe(dialog);
    await user.keyboard("j");
    await user.keyboard(" ");
    expect(probe.getAttribute("data-active")).toBe("0");
    expect(screen.getByTestId("admin-status-count").textContent).not.toContain("已选");

    // 焦点在对话框按钮上时 Space 保留原生激活（行快捷键不得 preventDefault）。
    screen.getByTestId("admin-dialog-submit").focus();
    await user.keyboard(" ");
    await waitFor(() => expect(onDialogConfirm).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.queryByTestId("admin-dialog")).toBeNull());

    // 再开一次，Esc 由对话框捕获关闭；关闭后焦点归还触发按钮（交互元素），
    // 行快捷键在按钮焦点上不劫持，失焦后恢复正常行导航。
    await user.click(screen.getByTestId("probe-open-dialog"));
    const secondDialog = await screen.findByTestId("admin-dialog");
    await waitFor(() => expect(secondDialog.contains(document.activeElement)).toBe(true));
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByTestId("admin-dialog")).toBeNull());
    (document.activeElement as HTMLElement | null)?.blur();
    await user.keyboard("j");
    await waitFor(() => expect(probe.getAttribute("data-active")).toBe("1"));
  });
});
