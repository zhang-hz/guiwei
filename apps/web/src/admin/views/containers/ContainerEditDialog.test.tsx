// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, type Mock, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClientProvider } from "@tanstack/react-query";
import { ContainerDTO } from "@guiwei/shared";

import { createAppQueryClient } from "../../../data/query/query-client";
import { createMemoryDataSource } from "../../../data/datasource/memory-datasource";
import { DataSourceProvider } from "../../../data/datasource/context";
import { AppError } from "../../../data/http/app-error";
import type { ContainersApi } from "../../../data/datasource/types";
import { ContainerEditDialog } from "./ContainerEditDialog";

beforeEach(() => {
  document.body.innerHTML = "<div data-admin-console></div>";
});

afterEach(() => {
  cleanup();
  document.body.innerHTML = "";
});

/** 收纳盒 DTO 夹具。 */
function container(overrides: Record<string, unknown> = {}) {
  return ContainerDTO.parse({
    id: "con-1",
    cabinetId: "cab-1",
    cabinetName: "次卧衣柜",
    cellKey: "cab-1-s0:r0:c0",
    cellLabel: "第 1 层 · 左",
    parentContainerId: null,
    kind: "box",
    name: "证件盒",
    color: "#C9B6A0",
    capacity: { usedPoints: 3, capacityPoints: 4, over: 0, displayOnly: true },
    compartments: {},
    placement: { layer: 0, column: 0, units: 1 },
    depth: 0,
    version: 2,
    itemCount: 3,
    childCount: 0,
    deletedAt: null,
    ...overrides,
  });
}

type PatchContainerMock = ReturnType<typeof vi.fn>;

/** 渲染编辑对话框并注入可观察的容器写请求。 */
function renderDialog({
  target = container(),
  online = true,
  patch = vi.fn(async () => ({
    data: { container: { ...target, version: target.version + 1 } },
    etag: null,
  })) as unknown as PatchContainerMock,
  onSaved = vi.fn<(container: ContainerDTO) => void>(),
  onClose = vi.fn<() => void>(),
  onStale = vi.fn<() => void>(),
}: {
  target?: ContainerDTO;
  online?: boolean;
  patch?: PatchContainerMock;
  onSaved?: Mock<(container: ContainerDTO) => void>;
  onClose?: Mock<() => void>;
  onStale?: Mock<() => void>;
} = {}) {
  const dataSource = createMemoryDataSource({
    containers: { patch } as unknown as Partial<ContainersApi>,
  });
  render(
    <QueryClientProvider client={createAppQueryClient({ persistence: false })}>
      <DataSourceProvider dataSource={dataSource}>
        <ContainerEditDialog
          container={target}
          online={online}
          onClose={onClose}
          onSaved={onSaved}
          onStale={onStale}
        />
      </DataSourceProvider>
    </QueryClientProvider>,
  );
  return { patch, onSaved, onClose, onStale };
}

describe("管理台编辑收纳盒对话框", () => {
  it("预填当前字段，提交名称/类型/颜色/容量清空/隔板并携带 If-Match 版本", async () => {
    const { patch, onSaved, onClose } = renderDialog();
    const dialog = await screen.findByTestId("admin-container-edit-dialog");

    expect((within(dialog).getByTestId("admin-edit-container-name") as HTMLInputElement).value).toBe(
      "证件盒",
    );
    expect(
      within(dialog).getByTestId("admin-edit-container-kind-box").getAttribute("aria-pressed"),
    ).toBe("true");
    expect(
      within(dialog).getByTestId("admin-edit-container-color").getAttribute("data-value"),
    ).toBe("#C9B6A0");
    expect(
      (within(dialog).getByTestId("admin-edit-container-capacity") as HTMLInputElement).value,
    ).toBe("4");
    // 编辑表单不出现叠放层/位置字段。
    expect(within(dialog).queryByText("叠放层")).toBeNull();
    expect(within(dialog).getByTestId("admin-edit-container-layout")).toBeTruthy();

    fireEvent.change(within(dialog).getByTestId("admin-edit-container-name"), {
      target: { value: "新证件盒" },
    });
    fireEvent.click(within(dialog).getByTestId("admin-edit-container-kind-basket"));
    fireEvent.click(within(dialog).getByTestId("admin-edit-container-color-more"));
    fireEvent.click(within(dialog).getByTestId("admin-edit-container-color-option-c08479"));
    fireEvent.change(within(dialog).getByTestId("admin-edit-container-capacity"), {
      target: { value: "" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "加一列" }));
    fireEvent.click(screen.getByTestId("admin-dialog-submit"));

    await waitFor(() => expect(patch).toHaveBeenCalledTimes(1));
    const [containerId, body, options] = patch.mock.calls[0] as [
      string,
      Record<string, unknown>,
      { ifMatch?: number },
    ];
    expect(containerId).toBe("con-1");
    expect(body).toMatchObject({
      name: "新证件盒",
      kind: "basket",
      color: "#C08479",
      capacityPoints: null,
    });
    expect((body.compartments as { columns: unknown[] }).columns).toHaveLength(2);
    expect(options).toMatchObject({ ifMatch: 2 });
    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
    expect(onSaved.mock.calls[0]?.[0]).toMatchObject({ id: "con-1", name: "证件盒" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("子盒可编辑：预填默认容量为空，提交 kind/容量且不出现叠放字段", async () => {
    const child = container({
      id: "con-child",
      name: "分隔盒",
      kind: "divider",
      parentContainerId: "con-1",
      depth: 1,
      capacity: null,
      compartments: {},
    });
    const { patch } = renderDialog({ target: child });
    const dialog = await screen.findByTestId("admin-container-edit-dialog");
    expect(
      (within(dialog).getByTestId("admin-edit-container-capacity") as HTMLInputElement).value,
    ).toBe("");
    fireEvent.click(within(dialog).getByTestId("admin-edit-container-kind-stack"));
    fireEvent.change(within(dialog).getByTestId("admin-edit-container-capacity"), {
      target: { value: "7" },
    });
    fireEvent.click(screen.getByTestId("admin-dialog-submit"));

    await waitFor(() => expect(patch).toHaveBeenCalledTimes(1));
    const [containerId, body] = patch.mock.calls[0] as [string, Record<string, unknown>];
    expect(containerId).toBe("con-child");
    expect(body).toEqual({ kind: "stack", capacityPoints: 7 });
    expect(screen.queryByText("叠放层")).toBeNull();
  });

  it("离线时禁用提交并说明原因", async () => {
    const { patch } = renderDialog({ online: false });
    const dialog = await screen.findByTestId("admin-container-edit-dialog");
    expect(within(dialog).getByTestId("admin-edit-container-offline").textContent).toContain(
      "离线",
    );
    expect(
      (screen.getByTestId("admin-dialog-submit") as HTMLButtonElement).disabled,
    ).toBe(true);
    fireEvent.click(screen.getByTestId("admin-dialog-submit"));
    expect(patch).not.toHaveBeenCalled();
  });

  it("版本冲突时保留草稿并给出可重试反馈，刷新最新版本", async () => {
    const patch = vi.fn(async () => {
      throw new AppError({ code: "CONFLICT", status: 409, title: "冲突" });
    }) as unknown as PatchContainerMock;
    const { onStale, onClose } = renderDialog({ patch });
    const dialog = await screen.findByTestId("admin-container-edit-dialog");
    fireEvent.change(within(dialog).getByTestId("admin-edit-container-name"), {
      target: { value: "冲突后的草稿" },
    });
    fireEvent.click(screen.getByTestId("admin-dialog-submit"));

    expect((await within(dialog).findByTestId("admin-edit-container-error")).textContent).toContain(
      "请刷新后重试",
    );
    expect(
      (within(dialog).getByTestId("admin-edit-container-name") as HTMLInputElement).value,
    ).toBe("冲突后的草稿");
    expect(onStale).toHaveBeenCalledTimes(1);
    expect(onClose).not.toHaveBeenCalled();
  });

  it("没有变更时不发请求并提示", async () => {
    const { patch } = renderDialog();
    const dialog = await screen.findByTestId("admin-container-edit-dialog");
    fireEvent.click(screen.getByTestId("admin-dialog-submit"));
    expect(
      (await within(dialog).findByTestId("admin-edit-container-error")).textContent,
    ).toContain("没有需要保存的修改");
    expect(patch).not.toHaveBeenCalled();
  });
});
