// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

import type { CabinetScreenState } from "../useCabinetScreenState";
import { ContainerLayoutSheet } from "./ContainerLayoutSheet";

beforeEach(() => {
  document.body.innerHTML = '<div class="app"></div>';
});

afterEach(() => {
  cleanup();
  document.body.innerHTML = "";
});

describe("收纳盒内部隔板 Sheet", () => {
  it("显示当前收纳盒名称与编辑器，保存调用页面命令", () => {
    const save = vi.fn(async () => undefined);
    const setLayoutEditorContainerId = vi.fn();
    const state = {
      canWrite: true,
      allContainers: [{ id: "box-1", name: "证件盒" }],
      layoutEditorContainerId: "box-1",
      setLayoutEditorContainerId,
      layoutColumns: [
        { id: "c1", widthRatio: 1, rows: [{ id: "r1", heightRatio: 1 }] },
      ],
      setLayoutColumns: vi.fn(),
      saveContainerLayout: save,
    } as unknown as CabinetScreenState;
    render(<ContainerLayoutSheet state={state} />);
    expect(screen.getByTestId("container-layout-sheet")).toBeTruthy();
    expect(screen.getByText("证件盒")).toBeTruthy();
    fireEvent.click(screen.getByText("保存内部隔板"));
    expect(save).toHaveBeenCalledTimes(1);
  });

  it("只读成员保存按钮禁用；Escape 关闭编辑器", async () => {
    const setLayoutEditorContainerId = vi.fn();
    const state = {
      canWrite: false,
      allContainers: [{ id: "box-1", name: "证件盒" }],
      layoutEditorContainerId: "box-1",
      setLayoutEditorContainerId,
      layoutColumns: [{ id: "c1", widthRatio: 1, rows: [{ id: "r1", heightRatio: 1 }] }],
      setLayoutColumns: vi.fn(),
      saveContainerLayout: vi.fn(),
    } as unknown as CabinetScreenState;
    render(<ContainerLayoutSheet state={state} />);
    expect((screen.getByText("保存内部隔板").closest("button") as HTMLButtonElement).disabled).toBe(
      true,
    );
    fireEvent.keyDown(window, { key: "Escape" });
    await waitFor(() => expect(setLayoutEditorContainerId).toHaveBeenCalledWith(null));
  });
});
