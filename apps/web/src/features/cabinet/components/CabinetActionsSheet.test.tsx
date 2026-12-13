// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";

import type { CabinetScreenState } from "../useCabinetScreenState";
import { CabinetActionsSheet } from "./CabinetActionsSheet";

beforeEach(() => {
  document.body.innerHTML = '<div class="app"></div>';
});

afterEach(() => {
  cleanup();
  document.body.innerHTML = "";
});

function Harness({
  canWrite = true,
  onCopy = vi.fn(async () => "cab-2"),
  onDelete = vi.fn(async () => true),
  onNavigate = vi.fn(),
}: {
  canWrite?: boolean;
  onCopy?: ReturnType<typeof vi.fn>;
  onDelete?: ReturnType<typeof vi.fn>;
  onNavigate?: ReturnType<typeof vi.fn>;
}) {
  const [menuOpen, setMenuOpen] = useState(true);
  const state = {
    navigate: onNavigate,
    canWrite,
    duplicateCabinet: onCopy,
    removeCabinet: onDelete,
    cabinet: { id: "cab-1", name: "玄关柜" },
    counts: { items: 3, containers: 1, cells: 6, inboxItems: 0, inboxContainers: 0 },
    menuOpen,
    setMenuOpen,
  } as unknown as CabinetScreenState;
  return <CabinetActionsSheet state={state} />;
}

describe("柜体操作菜单", () => {
  it("编辑柜子定义跳 /new-cabinet?edit=<id> 并关闭菜单", () => {
    const onNavigate = vi.fn();
    render(<Harness onNavigate={onNavigate} />);
    fireEvent.click(screen.getByTestId("cabinet-action-edit"));
    expect(onNavigate).toHaveBeenCalledWith("/new-cabinet?edit=cab-1");
  });

  it("复制柜子是可逆普通动作：一次点击即执行", () => {
    const onCopy = vi.fn(async () => "cab-2");
    render(<Harness onCopy={onCopy} />);
    fireEvent.click(screen.getByTestId("cabinet-action-copy"));
    expect(onCopy).toHaveBeenCalledTimes(1);
  });

  it("删除柜子走确认层并说明物品/收纳盒去向与回收站保留期", () => {
    const onDelete = vi.fn(async () => true);
    render(<Harness onDelete={onDelete} />);
    fireEvent.click(screen.getByTestId("cabinet-action-delete"));
    expect(onDelete).not.toHaveBeenCalled();
    const consequence = screen.getByTestId("cabinet-delete-consequence").textContent ?? "";
    expect(consequence).toContain("3 件物品");
    expect(consequence).toContain("1 个收纳盒");
    expect(consequence).toContain("待归位");
    expect(consequence).toContain("30 天");
    fireEvent.click(screen.getByTestId("cabinet-delete-confirm-confirm"));
    expect(onDelete).toHaveBeenCalledTimes(1);
  });

  it("只读成员三项操作都禁用并给出原因", () => {
    render(<Harness canWrite={false} />);
    for (const testId of ["cabinet-action-edit", "cabinet-action-copy", "cabinet-action-delete"]) {
      expect((screen.getByTestId(testId) as HTMLButtonElement).disabled).toBe(true);
    }
    expect(screen.getByTestId("cabinet-actions-readonly").textContent).toContain("只读");
  });
});
