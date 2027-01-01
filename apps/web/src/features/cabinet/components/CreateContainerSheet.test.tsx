// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { QueryClientProvider } from "@tanstack/react-query";
import type { CreateContainerResponse } from "@guiwei/shared";

import { createAppQueryClient } from "../../../data/query/query-client";
import { createMemoryDataSource } from "../../../data/datasource/memory-datasource";
import { DataSourceProvider } from "../../../data/datasource/context";
import type { CellsApi } from "../../../data/datasource/types";
import { CreateContainerSheet, type ContainerCellChoice } from "./CreateContainerSheet";

beforeEach(() => {
  document.body.innerHTML = '<div class="app"></div>';
});

afterEach(() => {
  cleanup();
  document.body.innerHTML = "";
});

const CELLS: ContainerCellChoice[] = [
  { key: "cell-1", label: "第 1 层 · 左", itemCount: 2, containerCount: 1 },
  { key: "cell-2", label: "第 1 层 · 右", itemCount: 0, containerCount: 2 },
];

type CreateContainerMock = Mock<
  (cellKey: string, input: Record<string, unknown>) => Promise<{ data: unknown; etag: null }>
>;

function Harness({
  cells = CELLS,
  initialCellKey = null,
  canWrite = true,
  online = true,
  cellsLoading = false,
  cellsError = null,
  createContainer = vi.fn(async () => ({
    data: {
      container: { id: "con-new", name: "新收纳盒" },
      cell: { key: "cell-2" },
    },
    etag: null,
  })) as unknown as CreateContainerMock,
  onCreated = vi.fn() as unknown as Mock<(response: CreateContainerResponse) => void>,
}: {
  cells?: ContainerCellChoice[];
  initialCellKey?: string | null;
  canWrite?: boolean;
  online?: boolean;
  cellsLoading?: boolean;
  cellsError?: string | null;
  createContainer?: CreateContainerMock;
  onCreated?: Mock<(response: CreateContainerResponse) => void>;
}) {
  const [open, setOpen] = useState(true);
  const dataSource = createMemoryDataSource({
    cells: { createContainer } as unknown as Partial<CellsApi>,
  });
  return (
    <QueryClientProvider client={createAppQueryClient({ persistence: false })}>
      <DataSourceProvider dataSource={dataSource}>
        <CreateContainerSheet
          open={open}
          cabinetId="cab-1"
          cabinetName="玄关柜"
          cells={cells}
          initialCellKey={initialCellKey}
          canWrite={canWrite}
          online={online}
          cellsLoading={cellsLoading}
          cellsError={cellsError}
          onClose={() => setOpen(false)}
          onCreated={onCreated}
        />
      </DataSourceProvider>
    </QueryClientProvider>
  );
}

describe("新建收纳盒快捷入口", () => {
  it("位置用共享 SelectField 选择，表单字段用共享控件，提交携带所选格位与叠放坐标", async () => {
    const createContainer = vi.fn(async () => ({
      data: {
        container: { id: "con-new", name: "药品盒", cellKey: "cell-2" },
        cell: { key: "cell-2" },
      },
      etag: null,
    })) as unknown as CreateContainerMock;
    const onCreated = vi.fn() as unknown as Mock<(response: CreateContainerResponse) => void>;
    render(<Harness createContainer={createContainer} onCreated={onCreated} />);

    // 未选格位时表单仍可用，但提交主按钮禁用。
    expect((screen.getByTestId("create-container-submit") as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "位置" }));

    const option = screen.getByTestId("create-container-cell-option-cell-2");
    expect(option.textContent).toContain("第 1 层 · 右");
    expect(option.textContent).toContain("0 件物品");
    expect(option.textContent).toContain("2 个收纳盒");
    fireEvent.click(option);
    expect(screen.getByRole("button", { name: "位置" }).textContent).toContain("第 1 层 · 右");
    expect((screen.getByTestId("create-container-submit") as HTMLButtonElement).disabled).toBe(false);

    const capacityInput = screen.getByTestId("new-container-capacity");
    expect(
      capacityInput.closest(".field-affix")?.querySelector(".field-affix__suffix")?.textContent,
    ).toBe("件位");
    expect(screen.getByLabelText("容量（可选）")).toBe(capacityInput);
    expect(screen.queryByText("容量（件位，可选）")).toBeNull();

    fireEvent.change(screen.getByTestId("new-container-name"), {
      target: { value: "药品盒" },
    });
    fireEvent.click(screen.getByTestId("new-container-kind-basket"));
    fireEvent.click(screen.getByTestId("new-container-color-more"));
    fireEvent.click(screen.getByTestId("new-container-color-option-c08479"));
    expect(screen.getByTestId("new-container-color-option-c08479").getAttribute("aria-pressed")).toBe(
      "true",
    );
    fireEvent.change(screen.getByTestId("new-container-capacity"), {
      target: { value: "12" },
    });
    fireEvent.click(screen.getByTestId("new-container-stack-increment"));
    expect(screen.getByRole("spinbutton", { name: "叠放层" })).toHaveProperty("value", "2");
    fireEvent.click(screen.getByTestId("create-container-submit"));

    await waitFor(() => expect(createContainer).toHaveBeenCalledTimes(1));
    const [cellKey, input] = createContainer.mock.calls[0] as [string, Record<string, unknown>];
    expect(cellKey).toBe("cell-2");
    expect(input).toMatchObject({
      kind: "basket",
      name: "药品盒",
      color: "#C08479",
      capacityPoints: 12,
      placement: { layer: 1, column: 2, units: 1 },
    });
    await waitFor(() => expect(onCreated).toHaveBeenCalledTimes(1));
  });

  it("带入的初始格位默认选中，仍可切换到其它格位并真实提交", async () => {
    const createContainer = vi.fn(async () => ({
      data: {
        container: { id: "con-new", name: "证件盒", cellKey: "cell-2" },
        cell: { key: "cell-2" },
      },
      etag: null,
    })) as unknown as CreateContainerMock;
    render(<Harness initialCellKey="cell-1" createContainer={createContainer} />);

    expect(screen.getByRole("button", { name: "位置" }).textContent).toContain("第 1 层 · 左");
    expect(screen.getByTestId("new-container-name")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "位置" }));
    fireEvent.click(screen.getByTestId("create-container-cell-option-cell-2"));
    expect(screen.getByRole("button", { name: "位置" }).textContent).toContain("第 1 层 · 右");

    fireEvent.change(screen.getByTestId("new-container-name"), {
      target: { value: "证件盒" },
    });
    fireEvent.click(screen.getByTestId("create-container-submit"));

    await waitFor(() => expect(createContainer).toHaveBeenCalledTimes(1));
    expect(createContainer.mock.calls[0]?.[0]).toBe("cell-2");
  });

  it("只读/离线时保留入口与表单，但禁用提交并给出原因", () => {
    render(<Harness initialCellKey="cell-1" canWrite={false} />);
    expect((screen.getByTestId("create-container-submit") as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByTestId("create-container-readonly").textContent).toContain(
      "只读成员不能创建收纳盒",
    );
    cleanup();
    render(<Harness initialCellKey="cell-1" online={false} />);
    expect((screen.getByTestId("create-container-submit") as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByTestId("create-container-offline").textContent).toContain("离线时只能查看");
  });

  it("只有唯一格位时自动选中，提交主按钮可直接使用", () => {
    render(<Harness cells={CELLS.slice(0, 1)} />);
    expect(screen.getByRole("button", { name: "位置" }).textContent).toContain("第 1 层 · 左");
    expect((screen.getByTestId("create-container-submit") as HTMLButtonElement).disabled).toBe(false);
  });

  it("格位为空/加载中/读取失败都有共享状态面板", () => {
    const { rerender } = render(<Harness cells={[]} />);
    expect(screen.getByTestId("create-container-cells-empty").textContent).toContain("还没有可用的格位");

    rerender(<Harness cells={[]} cellsLoading />);
    expect(screen.getByTestId("create-container-cells-loading").textContent).toContain("正在读取格位");

    rerender(<Harness cells={[]} cellsError="格位没有加载出来" />);
    expect(screen.getByTestId("create-container-cells-error").textContent).toContain("格位没有加载出来");
  });

  it("容量留空保持类型默认语义；不在输入框上写死旧的范围属性", async () => {
    const createContainer = vi.fn(async () => ({
      data: {
        container: { id: "con-new", name: "新收纳盒", cellKey: "cell-1" },
        cell: { key: "cell-1" },
      },
      etag: null,
    })) as unknown as CreateContainerMock;
    render(<Harness initialCellKey="cell-1" createContainer={createContainer} />);

    const capacityInput = screen.getByTestId("new-container-capacity") as HTMLInputElement;
    expect(capacityInput.value).toBe("");
    expect(capacityInput.getAttribute("type")).toBe("number");
    expect(capacityInput.getAttribute("placeholder")).toBe("留空按类型默认容量");

    fireEvent.click(screen.getByTestId("create-container-submit"));
    await waitFor(() => expect(createContainer).toHaveBeenCalledTimes(1));
    const input = createContainer.mock.calls[0]?.[1] as Record<string, unknown>;
    expect(input.capacityPoints).toBeUndefined();
  });

  it("提交失败时用共享提示条给出可读原因", async () => {
    const createContainer = vi.fn(async () => {
      throw new Error("boom");
    }) as unknown as CreateContainerMock;
    render(<Harness initialCellKey="cell-1" createContainer={createContainer} />);

    fireEvent.click(screen.getByTestId("create-container-submit"));
    const banner = await screen.findByTestId("create-container-error");
    expect(banner.textContent).toContain("操作没有完成，请重试");
  });
});
