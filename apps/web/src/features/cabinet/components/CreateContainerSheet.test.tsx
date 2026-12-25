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
  it("多格位先选格位，再进入同一套表单；提交携带格位与叠放坐标", async () => {
    const createContainer = vi.fn(async () => ({
      data: {
        container: { id: "con-new", name: "药品盒", cellKey: "cell-2" },
        cell: { key: "cell-2" },
      },
      etag: null,
    })) as unknown as CreateContainerMock;
    const onCreated = vi.fn() as unknown as Mock<(response: CreateContainerResponse) => void>;
    render(<Harness createContainer={createContainer} onCreated={onCreated} />);

    expect(screen.getByTestId("create-container-cell-picker")).toBeTruthy();
    expect(screen.queryByTestId("new-container-name")).toBeNull();
    fireEvent.click(screen.getByTestId("create-container-cell-cell-2"));
    expect(screen.queryByTestId("create-container-cell-picker")).toBeNull();
    expect(screen.getByTestId("create-container-picked-cell").textContent).toContain("第 1 层 · 右");
    const capacityInput = screen.getByTestId("new-container-capacity");
    expect(
      capacityInput.closest(".field-affix")?.querySelector(".field-affix__suffix")?.textContent,
    ).toBe("件位");
    expect(capacityInput.getAttribute("aria-label")).toBe("收纳盒容量件位");
    expect(screen.queryByText("容量（件位，可选）")).toBeNull();

    fireEvent.change(screen.getByTestId("new-container-name"), {
      target: { value: "药品盒" },
    });
    fireEvent.click(screen.getByTestId("new-container-kind-basket"));
    fireEvent.change(screen.getByTestId("new-container-capacity"), {
      target: { value: "12" },
    });
    fireEvent.click(screen.getByTestId("new-container-stack-plus"));
    fireEvent.click(screen.getByTestId("create-container-submit"));

    await waitFor(() => expect(createContainer).toHaveBeenCalledTimes(1));
    const [cellKey, input] = createContainer.mock.calls[0] as [string, Record<string, unknown>];
    expect(cellKey).toBe("cell-2");
    expect(input).toMatchObject({
      kind: "basket",
      name: "药品盒",
      capacityPoints: 12,
      placement: { layer: 1, column: 2, units: 1 },
    });
    await waitFor(() => expect(onCreated).toHaveBeenCalledTimes(1));
  });

  it("从柜体选中格位进入时直接显示表单，不再要求选格位", () => {
    render(<Harness initialCellKey="cell-1" />);
    expect(screen.queryByTestId("create-container-cell-picker")).toBeNull();
    expect(screen.getByTestId("create-container-picked-cell").textContent).toContain("第 1 层 · 左");
    expect(screen.getByTestId("new-container-name")).toBeTruthy();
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

  it("格位为空/加载中/读取失败都有可读状态", () => {
    const { rerender } = render(<Harness cells={[]} />);
    expect(screen.getByTestId("create-container-cells-empty").textContent).toContain("还没有可用的格位");

    rerender(<Harness cells={[]} cellsLoading />);
    expect(screen.getByTestId("create-container-cells-loading").textContent).toContain("正在读取格位");

    rerender(<Harness cells={[]} cellsError="格位没有加载出来" />);
    expect(screen.getByTestId("create-container-cells-error").textContent).toContain("格位没有加载出来");
  });
});
