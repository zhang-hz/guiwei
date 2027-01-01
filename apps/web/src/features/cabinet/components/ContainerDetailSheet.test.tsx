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
  readOnlyReason = undefined,
  active = container(),
  onDelete = vi.fn(async () => ({ movedItems: 2, movedContainers: 1 })),
  onUpdateContainer = vi.fn(async () => ({ ok: true, error: null })),
  onMoveStack = vi.fn(async () => undefined),
  onToggle = vi.fn(),
  onNavigate = vi.fn(),
  onMoveTarget = vi.fn(),
  onOpenEditor = vi.fn(),
  showToast = vi.fn(),
  items = [],
  childrenList = [],
  siblingList,
  onClose = vi.fn(),
}: {
  canWrite?: boolean;
  readOnlyReason?: string;
  active?: SceneContainer;
  onDelete?: ReturnType<typeof vi.fn>;
  onUpdateContainer?: ReturnType<typeof vi.fn>;
  onMoveStack?: ReturnType<typeof vi.fn>;
  onToggle?: ReturnType<typeof vi.fn>;
  onNavigate?: ReturnType<typeof vi.fn>;
  onMoveTarget?: ReturnType<typeof vi.fn>;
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
  siblingList?: SceneContainer[];
  onClose?: (next: string | null) => void;
}) {
  const [containerSheetId, setContainerSheetId] = useState<string | null>("box-1");
  const state = {
    navigate: onNavigate,
    canWrite,
    readOnlyReason,
    offline: readOnlyReason === "离线时只能查看，联网后才能修改",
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
    siblingContainers: siblingList ?? [active, container({ id: "box-2", name: "杂物盒" })],
    activePlacement: { layer: 0, column: 0, units: 1 },
    moveContainerStack: onMoveStack,
    deleteActiveContainer: onDelete,
    updateContainer: onUpdateContainer,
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
  it("展示容量与超出提示；容量/隔板收进单一「编辑收纳盒」，旧的局部入口不再出现", async () => {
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
    // 旧的容量 Sheet 与内部分隔入口被完整编辑器取代，设置入口只有一个。
    expect(screen.queryByTestId("container-capacity-open")).toBeNull();
    expect(screen.queryByTestId("container-capacity-sheet")).toBeNull();
    expect(screen.queryByTestId("container-edit-layout")).toBeNull();
    expect(screen.queryByText("编辑内部分隔")).toBeNull();

    fireEvent.click(screen.getByTestId("container-edit"));
    const editSheet = await screen.findByTestId("container-edit-sheet");
    const nameInput = within(editSheet).getByTestId("edit-container-name") as HTMLInputElement;
    expect(nameInput.value).toBe("证件盒");
    expect(
      within(editSheet).getByTestId("edit-container-kind-box").getAttribute("aria-pressed"),
    ).toBe("true");
    expect(within(editSheet).getByTestId("edit-container-color").getAttribute("data-value")).toBe(
      "#C9B6A0",
    );
    const capacityInput = within(editSheet).getByTestId(
      "edit-container-capacity",
    ) as HTMLInputElement;
    expect(capacityInput.value).toBe("8");
    // 单位只出现在输入框内，可见标签不带单位。
    expect(capacityInput.closest(".field-affix")?.querySelector(".field-affix__suffix")?.textContent).toBe(
      "件位",
    );
    expect(within(editSheet).getByText("容量（可选）")).toBeTruthy();
    // 编辑表单不包含位置/叠放层字段。
    expect(within(editSheet).queryByText("叠放层")).toBeNull();
  });

  it("编辑顶层盒：提交名称/类型/颜色/隔板变更，清空容量恢复类型默认", async () => {
    const onUpdateContainer = vi.fn(async () => ({ ok: true, error: null }));
    render(<Harness onUpdateContainer={onUpdateContainer} />);

    fireEvent.click(screen.getByTestId("container-edit"));
    const editSheet = await screen.findByTestId("container-edit-sheet");
    fireEvent.change(within(editSheet).getByTestId("edit-container-name"), {
      target: { value: "新证件盒" },
    });
    fireEvent.click(within(editSheet).getByTestId("edit-container-kind-basket"));
    fireEvent.click(within(editSheet).getByTestId("edit-container-color-more"));
    fireEvent.click(within(editSheet).getByTestId("edit-container-color-option-c08479"));
    fireEvent.change(within(editSheet).getByTestId("edit-container-capacity"), {
      target: { value: "" },
    });
    fireEvent.click(within(editSheet).getByRole("button", { name: "加一列" }));
    fireEvent.click(screen.getByTestId("container-edit-save"));

    await waitFor(() => expect(onUpdateContainer).toHaveBeenCalledTimes(1));
    const [containerId, patch] = onUpdateContainer.mock.calls[0] as unknown as [
      string,
      Record<string, unknown>,
    ];
    expect(containerId).toBe("box-1");
    expect(patch).toMatchObject({
      name: "新证件盒",
      kind: "basket",
      color: "#C08479",
      capacityPoints: null,
    });
    expect((patch.compartments as { columns: unknown[] }).columns).toHaveLength(2);
    await waitFor(() => expect(screen.queryByTestId("container-edit-sheet")).toBeNull());
  });

  it("子盒可编辑且只提交变化字段；未配置容量预填为空，不显示新建小盒/叠放", async () => {
    const onUpdateContainer = vi.fn(async () => ({ ok: true, error: null }));
    const child = container({
      id: "box-child",
      name: "子盒",
      parentContainerId: "box-1",
      capacity: undefined,
    });
    render(<Harness active={child} onUpdateContainer={onUpdateContainer} />);

    expect(screen.queryByTestId("container-new-child")).toBeNull();
    expect(screen.queryByTestId("container-stack-row")).toBeNull();
    fireEvent.click(screen.getByTestId("container-edit"));
    const editSheet = await screen.findByTestId("container-edit-sheet");
    expect(
      (within(editSheet).getByTestId("edit-container-capacity") as HTMLInputElement).value,
    ).toBe("");
    fireEvent.change(within(editSheet).getByTestId("edit-container-name"), {
      target: { value: "新子盒" },
    });
    fireEvent.click(screen.getByTestId("container-edit-save"));

    await waitFor(() =>
      expect(onUpdateContainer).toHaveBeenCalledWith("box-child", { name: "新子盒" }),
    );
  });

  it("保存失败/冲突时在编辑表单内提示并保留草稿", async () => {
    const onUpdateContainer = vi.fn(async () => ({
      ok: false,
      error: "家人刚修改过这个柜子，已重新加载最新内容",
    }));
    render(<Harness onUpdateContainer={onUpdateContainer} />);

    fireEvent.click(screen.getByTestId("container-edit"));
    const editSheet = await screen.findByTestId("container-edit-sheet");
    fireEvent.change(within(editSheet).getByTestId("edit-container-name"), {
      target: { value: "冲突后保留" },
    });
    fireEvent.click(screen.getByTestId("container-edit-save"));

    expect((await screen.findByTestId("container-edit-error")).textContent).toContain(
      "家人刚修改过这个柜子",
    );
    expect(screen.getByTestId("container-edit-sheet")).toBeTruthy();
    expect(
      (screen.getByTestId("edit-container-name") as HTMLInputElement).value,
    ).toBe("冲突后保留");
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

  it("子盒删除确认说明盒内物品回到父盒", () => {
    const onDelete = vi.fn(async () => ({ movedItems: 1, movedContainers: 0 }));
    render(
      <Harness
        active={container({
          id: "box-child",
          name: "子盒",
          parentContainerId: "box-1",
          itemCount: 1,
          childCount: 0,
        })}
        onDelete={onDelete}
      />,
    );
    fireEvent.click(screen.getByTestId("container-delete"));
    const moveOption = screen.getByTestId("container-delete-strategy-move_to_parent");
    expect(moveOption.textContent).toContain("回到父盒");
    expect(moveOption.textContent).not.toContain("当前格位");
    expect(screen.getByTestId("container-delete-confirm-text").textContent).toContain(
      "盒内物品回到父盒",
    );
    expect(screen.getByTestId("container-delete-confirm-text").textContent).not.toContain(
      "当前格位",
    );
    fireEvent.click(screen.getByTestId("container-delete-confirm-confirm"));
    expect(onDelete).toHaveBeenCalledWith("move_to_parent");
  });

  it("只读成员不能编辑/放物品/删除，但可本地开合查看", () => {
    const onToggle = vi.fn();
    render(<Harness canWrite={false} onToggle={onToggle} />);
    expect(screen.getByTestId("container-readonly-notice")).toBeTruthy();
    expect((screen.getByTestId("container-edit") as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByTestId("container-delete") as HTMLButtonElement).disabled).toBe(true);
    // 只读时底部主操作退回「合上」而不是「放入物品」。
    const dockPrimary = screen.getByTestId("container-dock-primary") as HTMLButtonElement;
    expect(dockPrimary.textContent).toContain("合上");
    expect(dockPrimary.disabled).toBe(false);
    fireEvent.click(screen.getByTestId("container-toggle-open"));
    expect(onToggle).toHaveBeenCalled();
  });

  it("离线时编辑入口禁用并给出原因", () => {
    render(
      <Harness
        canWrite={false}
        readOnlyReason="离线时只能查看，联网后才能修改"
      />,
    );
    expect(screen.getByTestId("container-readonly-notice").textContent).toContain(
      "离线时只能查看",
    );
    expect((screen.getByTestId("container-edit") as HTMLButtonElement).disabled).toBe(true);
    expect(screen.queryByTestId("container-capacity-open")).toBeNull();
  });

  it("叠放上/下层、编辑收纳盒、移动位置、新建小盒都有真实入口", () => {
    const onMoveStack = vi.fn(async () => undefined);
    const onMoveTarget = vi.fn();
    const onOpenEditor = vi.fn();
    render(
      <Harness
        onMoveStack={onMoveStack}
        onMoveTarget={onMoveTarget}
        onOpenEditor={onOpenEditor}
      />,
    );
    expect((screen.getByText("上一层").closest("button") as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByText("下一层"));
    expect(onMoveStack).toHaveBeenCalledWith(1);

    fireEvent.click(screen.getByTestId("container-edit"));
    expect(screen.getByTestId("container-edit-sheet")).toBeTruthy();
    fireEvent.click(screen.getByText("移动位置"));
    expect(onMoveTarget).toHaveBeenCalledWith("box-1");
    expect(screen.getByTestId("container-new-child")).toBeTruthy();
    fireEvent.click(screen.getByText("新建小盒"));
    expect(onOpenEditor).toHaveBeenCalledWith("cab-1-s0:r0:c0", "box-1");
  });

  it("子盒详情不显示新建小盒入口，顶层详情保留该入口", () => {
    const { unmount } = render(
      <Harness active={container({ id: "box-child", name: "子盒", parentContainerId: "box-1" })} />,
    );
    expect(screen.queryByTestId("container-new-child")).toBeNull();
    expect(screen.queryByText("新建小盒")).toBeNull();
    unmount();

    render(<Harness />);
    expect(screen.getByTestId("container-new-child")).toBeTruthy();
  });

  it("叠放层只属于顶层盒：同格位有多个顶层兄弟盒时，子盒详情不显示叠放层操作", () => {
    const topLevelBoxes = [
      container({ id: "box-1", name: "顶层盒" }),
      container({ id: "box-2", name: "兄弟盒一" }),
      container({ id: "box-3", name: "兄弟盒二" }),
    ];
    const { unmount } = render(
      <Harness
        active={container({ id: "box-child", name: "子盒", parentContainerId: "box-1" })}
        siblingList={topLevelBoxes}
      />,
    );
    expect(screen.queryByTestId("container-stack-row")).toBeNull();
    expect(screen.queryByText("叠放层")).toBeNull();
    expect(screen.queryByText("上一层")).toBeNull();
    expect(screen.queryByText("下一层")).toBeNull();
    unmount();

    render(<Harness active={topLevelBoxes[0]} siblingList={topLevelBoxes} />);
    expect(screen.getByTestId("container-stack-row")).toBeTruthy();
    expect(screen.getByText("叠放层")).toBeTruthy();
    expect(screen.getByText("上一层")).toBeTruthy();
    expect(screen.getByText("下一层")).toBeTruthy();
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
