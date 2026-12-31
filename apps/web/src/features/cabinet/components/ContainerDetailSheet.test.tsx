// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useState } from "react";
import { QueryClientProvider } from "@tanstack/react-query";

import { ToastProvider } from "../../../app/providers/ToastProvider";
import { createAppQueryClient } from "../../../data/query/query-client";
import { createMemoryDataSource } from "../../../data/datasource/memory-datasource";
import { DataSourceProvider } from "../../../data/datasource/context";

import type { SceneContainer } from "../scene/adapter";
import type { CabinetScreenState } from "../useCabinetScreenState";
import { ContainerDetailSheet } from "./ContainerDetailSheet";

beforeEach(() => {
  document.body.innerHTML = '<div class="app"></div>';
});

afterEach(() => {
  cleanup();
  document.body.innerHTML = "";
});

function container(overrides: Partial<SceneContainer> = {}): SceneContainer {
  return {
    id: "box-1",
    cabinetId: "cab-1",
    cellKey: "cab-1-s0:r0:c0",
    kind: "box",
    name: "证件盒",
    color: "#C9B6A0",
    parentContainerId: undefined,
    placement: { layer: 0, column: 0, units: 1 },
    compartments: undefined,
    capacity: 8,
    itemCount: 2,
    childCount: 1,
    displayCapacity: { usedPoints: 9, capacityPoints: 8, over: 1, displayOnly: true },
    cellLabel: "第 1 层",
    version: 3,
    ...overrides,
  } as SceneContainer;
}

function Harness({
  canWrite = true,
  active = container(),
  onDelete = vi.fn(async () => ({ movedItems: 2, movedContainers: 1 })),
  onSaveCapacity = vi.fn(async () => true),
  onMoveStack = vi.fn(async () => undefined),
  onToggle = vi.fn(),
  onNavigate = vi.fn(),
  onMoveTarget = vi.fn(),
  onOpenLayout = vi.fn(),
  onOpenEditor = vi.fn(),
  showToast = vi.fn(),
  items = [],
  childrenList = [],
  onClose = vi.fn(),
}: {
  canWrite?: boolean;
  active?: SceneContainer;
  onDelete?: ReturnType<typeof vi.fn>;
  onSaveCapacity?: ReturnType<typeof vi.fn>;
  onMoveStack?: ReturnType<typeof vi.fn>;
  onToggle?: ReturnType<typeof vi.fn>;
  onNavigate?: ReturnType<typeof vi.fn>;
  onMoveTarget?: ReturnType<typeof vi.fn>;
  onOpenLayout?: ReturnType<typeof vi.fn>;
  onOpenEditor?: ReturnType<typeof vi.fn>;
  showToast?: ReturnType<typeof vi.fn>;
  items?: {
    id: string;
    name: string;
    quantity: number;
    category: string;
    unit: string;
    thumbUrl?: string | null;
  }[];
  childrenList?: SceneContainer[];
  onClose?: (next: string | null) => void;
}) {
  const [containerSheetId, setContainerSheetId] = useState<string | null>("box-1");
  const state = {
    navigate: onNavigate,
    canWrite,
    cabinet: { id: "cab-1", name: "玄关柜" },
    openContainerIds: ["box-1"],
    containerSheetId,
    setContainerSheetId: (next: string | null) => {
      setContainerSheetId(next);
      onClose(next);
    },
    setMoveContainerId: onMoveTarget,
    toggleContainer: onToggle,
    activeContainer: active,
    containerIsOpen: true,
    containerItems: items,
    childrenContainers: childrenList,
    containerPathText: "玄关 · 玄关柜 · 第 1 层 · 证件盒",
    openContainerEditor: onOpenEditor,
    openContainerLayout: onOpenLayout,
    siblingContainers: [active, container({ id: "box-2", name: "杂物盒" })],
    activePlacement: { layer: 0, column: 0, units: 1 },
    moveContainerStack: onMoveStack,
    deleteActiveContainer: onDelete,
    saveContainerCapacity: onSaveCapacity,
    showToast,
  } as unknown as CabinetScreenState;
  // 标签行（LabelStatusRow）消费 Toast 与标签查询：测试壳需提供与生产一致的 Provider 栈。
  return (
    <QueryClientProvider client={createAppQueryClient()}>
      <DataSourceProvider dataSource={createMemoryDataSource()}>
        <ToastProvider>
          <ContainerDetailSheet state={state} />
        </ToastProvider>
      </DataSourceProvider>
    </QueryClientProvider>
  );
}

describe("收纳盒详情与容量", () => {
  it("展示容量与超出提示，容量编辑收进独立 Sheet", async () => {
    render(<Harness />);
    const sheet = screen.getByTestId("container-detail-sheet");
    expect(sheet.textContent).toContain("9 / 8 件位");
    expect(sheet.textContent).toContain("超出 1 件位");
    // 概览使用共享列表分组承载只读信息，不再绘制私有容量条或内联宽度。
    const overview = screen.getByTestId("container-overview");
    expect(overview.querySelector(".list-group")).not.toBeNull();
    expect(overview.querySelector('[style*="width"]')).toBeNull();
    expect(screen.getByTestId("container-path-row").querySelector(".u-wrap")).not.toBeNull();
    expect(screen.getByTestId("container-items-empty").getAttribute("data-state")).toBe("empty");
    // Sheet 内嵌空态使用紧凑密度，不再由页面级空态的最小高度占去近半屏。
    expect(screen.getByTestId("container-items-empty").getAttribute("data-density")).toBe(
      "compact",
    );
    // 概览只保留只读摘要与「调整」入口；输入框在容量 Sheet 内。
    fireEvent.click(screen.getByTestId("container-capacity-open"));
    const capacityControl = await screen.findByTestId("container-capacity-input");
    const capacityInput = within(capacityControl).getByRole("spinbutton");
    expect(capacityInput).toHaveProperty("value", "8");
    // 单位只出现在输入框内，可见标签不再重复「件位」；读屏仍由 aria-valuetext 获得单位。
    expect(capacityControl.querySelector(".field-affix__suffix")?.textContent).toBe("件位");
    expect(capacityInput.getAttribute("aria-valuetext")).toBe("8 件位");
    const capacitySheet = screen.getByTestId("container-capacity-sheet");
    expect(within(capacitySheet).queryByText("容量（件位）")).toBeNull();
    expect(within(capacitySheet).getByText("容量")).toBeTruthy();
  });

  it("保存容量覆盖与恢复默认都调用 feature 层命令，0 视为恢复默认", async () => {
    const onSaveCapacity = vi.fn(async () => true);
    render(<Harness onSaveCapacity={onSaveCapacity} />);

    fireEvent.click(screen.getByTestId("container-capacity-open"));
    const input = within(await screen.findByTestId("container-capacity-input")).getByRole(
      "spinbutton",
    );
    fireEvent.change(input, { target: { value: "12" } });
    fireEvent.click(screen.getByTestId("container-capacity-save"));
    await waitFor(() => expect(onSaveCapacity).toHaveBeenCalledWith("box-1", 12));

    fireEvent.click(screen.getByTestId("container-capacity-open"));
    const reopened = within(await screen.findByTestId("container-capacity-input")).getByRole(
      "spinbutton",
    );
    fireEvent.change(reopened, { target: { value: "0" } });
    fireEvent.click(screen.getByTestId("container-capacity-save"));
    await waitFor(() => expect(onSaveCapacity).toHaveBeenLastCalledWith("box-1", null));
  });

  it("打开/合上与放入物品：放入携带柜子/格位/收纳盒上下文", () => {
    const onToggle = vi.fn();
    const onNavigate = vi.fn();
    render(<Harness onToggle={onToggle} onNavigate={onNavigate} />);
    fireEvent.click(screen.getByTestId("container-toggle-open"));
    expect(onToggle).toHaveBeenCalledWith("box-1");
    // 已打开且可写时底部唯一主操作是「放入物品」。
    fireEvent.click(screen.getByTestId("container-dock-primary"));
    expect(onNavigate).toHaveBeenCalledWith(
      "/add?cabinet=cab-1&cell=cab-1-s0:r0:c0&container=box-1",
    );
  });

  it("删除需二次确认：选择「放入待归位」后提交对应策略", () => {
    const onDelete = vi.fn(async () => ({ movedItems: 2, movedContainers: 1 }));
    render(<Harness onDelete={onDelete} />);
    expect(screen.queryByTestId("container-delete-confirm")).toBeNull();
    fireEvent.click(screen.getByTestId("container-delete"));
    expect(onDelete).not.toHaveBeenCalled();
    expect(screen.getByTestId("container-delete-confirm")).toBeTruthy();
    // Radio 的 testid 挂在容器上，必须点容器内的原生单选框才会切换受控值。
    fireEvent.click(
      within(screen.getByTestId("container-delete-strategy-inbox")).getByRole("radio"),
    );
    expect(screen.getByTestId("container-delete-confirm-text").textContent).toContain("待归位");
    expect(screen.getByTestId("container-delete-confirm-text").textContent).toContain("30 天");
    fireEvent.click(screen.getByTestId("container-delete-confirm-confirm"));
    expect(onDelete).toHaveBeenCalledWith("inbox");
  });

  it("只读成员不能改容量/放物品/删除，但可本地开合查看", () => {
    const onToggle = vi.fn();
    render(<Harness canWrite={false} onToggle={onToggle} />);
    expect(screen.getByTestId("container-readonly-notice")).toBeTruthy();
    expect((screen.getByTestId("container-capacity-open") as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByTestId("container-delete") as HTMLButtonElement).disabled).toBe(true);
    // 只读时底部主操作退回「合上」而不是「放入物品」。
    const dockPrimary = screen.getByTestId("container-dock-primary") as HTMLButtonElement;
    expect(dockPrimary.textContent).toContain("合上");
    expect(dockPrimary.disabled).toBe(false);
    fireEvent.click(screen.getByTestId("container-toggle-open"));
    expect(onToggle).toHaveBeenCalled();
  });

  it("叠放上/下层、编辑内部分隔、移动位置、新建小盒都有真实入口", () => {
    const onMoveStack = vi.fn(async () => undefined);
    const onOpenLayout = vi.fn();
    const onMoveTarget = vi.fn();
    const onOpenEditor = vi.fn();
    render(
      <Harness
        onMoveStack={onMoveStack}
        onOpenLayout={onOpenLayout}
        onMoveTarget={onMoveTarget}
        onOpenEditor={onOpenEditor}
      />,
    );
    expect((screen.getByText("上一层").closest("button") as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByText("下一层"));
    expect(onMoveStack).toHaveBeenCalledWith(1);

    fireEvent.click(screen.getByText("编辑内部分隔"));
    expect(onOpenLayout).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByText("移动位置"));
    expect(onMoveTarget).toHaveBeenCalledWith("box-1");
    fireEvent.click(screen.getByText("新建小盒"));
    expect(onOpenEditor).toHaveBeenCalledWith("cab-1-s0:r0:c0", "box-1");
  });

  it("子盒 chip 切换显隐；盒内物品进入物品详情", () => {
    const onToggle = vi.fn();
    const onNavigate = vi.fn();
    render(
      <Harness
        onToggle={onToggle}
        onNavigate={onNavigate}
        childrenList={[container({ id: "box-child", name: "电池分隔盒" })]}
        items={[{ id: "item-1", name: "护照", quantity: 1, category: "证件", unit: "件" }]}
      />,
    );
    fireEvent.click(screen.getByTestId("cabinet-child-container-box-child"));
    expect(onToggle).toHaveBeenCalledWith("box-child");
    fireEvent.click(screen.getByText("护照"));
    expect(onNavigate).toHaveBeenCalledWith("/items/item-1");
  });

  it("盒内物品行懒加载服务端主图，无主图时回退共享列表行图标", () => {
    render(
      <Harness
        items={[
          {
            id: "item-photo",
            name: "护照",
            quantity: 1,
            category: "证件",
            unit: "件",
            thumbUrl: "https://media.example.invalid/passport.jpg",
          },
          {
            id: "item-no-photo",
            name: "充电器",
            quantity: 2,
            category: "数码",
            unit: "件",
            thumbUrl: null,
          },
        ]}
      />,
    );
    const photoRow = screen.getByTestId("container-item-item-photo").closest(".list-row");
    const photo = photoRow?.querySelector("img");
    expect(photo).not.toBeNull();
    expect(photo?.getAttribute("src")).toBe("https://media.example.invalid/passport.jpg");
    expect(photo?.getAttribute("loading")).toBe("lazy");
    expect(photo?.getAttribute("decoding")).toBe("async");
    expect(photo?.getAttribute("alt")).toBe("");
    expect(photo?.classList.contains("item-list-row__thumb")).toBe(true);

    const fallbackRow = screen.getByTestId("container-item-item-no-photo").closest(".list-row");
    expect(fallbackRow?.querySelector("img")).toBeNull();
    const fallback = fallbackRow?.querySelector(".item-list-row__thumb--fallback");
    expect(fallback).not.toBeNull();
    expect(fallback?.getAttribute("aria-hidden")).toBe("true");
    expect(fallback?.querySelector("svg")).not.toBeNull();
  });

  it("Escape 关闭收纳盒 Sheet", async () => {
    const onClose = vi.fn();
    render(<Harness onClose={onClose} />);
    fireEvent.keyDown(window, { key: "Escape" });
    await waitFor(() => expect(onClose).toHaveBeenCalledWith(null));
  });
});
