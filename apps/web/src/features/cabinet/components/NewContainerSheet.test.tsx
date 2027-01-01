// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";

import type { ContainerCompartmentColumn } from "../../../data/model";
import type { CabinetScreenState } from "../useCabinetScreenState";
import { NewContainerSheet } from "./NewContainerSheet";

beforeEach(() => {
  document.body.innerHTML = '<div class="app"></div>';
});

afterEach(() => {
  cleanup();
  document.body.innerHTML = "";
});

const COLUMNS: ContainerCompartmentColumn[] = [
  { id: "c1", widthRatio: 1, rows: [{ id: "r1", heightRatio: 1 }] },
];

function Harness({
  canWrite = true,
  parentId = "box-1",
  onCreate = vi.fn(async () => null),
}: {
  canWrite?: boolean;
  parentId?: string | null;
  onCreate?: ReturnType<typeof vi.fn>;
}) {
  const [editorOpen, setEditorOpen] = useState(true);
  const [editorName, setEditorName] = useState("证件盒");
  const [editorColor, setEditorColor] = useState("#C9B6A0");
  const [editorKind, setEditorKind] = useState<"box" | "basket" | "divider" | "stack">("box");
  const [editorStack, setEditorStack] = useState(1);
  const [editorCapacity, setEditorCapacity] = useState("");
  const [editorColumns, setEditorColumns] = useState(COLUMNS);
  const state = {
    canWrite,
    editorParentId: parentId,
    editorOpen,
    setEditorOpen,
    editorName,
    setEditorName,
    editorColor,
    setEditorColor,
    editorKind,
    setEditorKind,
    editorStack,
    setEditorStack,
    editorCapacity,
    setEditorCapacity,
    editorColumns,
    setEditorColumns,
    editorCell: { label: "第 1 层" },
    createContainer: onCreate,
  } as unknown as CabinetScreenState;
  return <NewContainerSheet state={state} />;
}

describe("新建小盒", () => {
  it("名称/类型/颜色/容量可编辑，创建按钮调用 feature 层创建命令", () => {
    const onCreate = vi.fn(async () => null);
    render(<Harness onCreate={onCreate} />);
    fireEvent.change(screen.getByTestId("new-container-name"), {
      target: { value: "药品盒" },
    });
    fireEvent.click(screen.getByTestId("new-container-kind-basket"));
    fireEvent.change(screen.getByTestId("new-container-capacity"), {
      target: { value: "12" },
    });
    fireEvent.click(screen.getByTestId("new-container-color-more"));
    fireEvent.click(screen.getByTestId("new-container-color-option-c08479"));
    expect(
      screen.getByTestId("new-container-color-option-c08479").getAttribute("aria-pressed"),
    ).toBe("true");
    expect((screen.getByTestId("new-container-name") as HTMLInputElement).value).toBe("药品盒");
    expect(screen.getByTestId("new-container-kind-basket").getAttribute("aria-pressed")).toBe(
      "true",
    );
    expect((screen.getByTestId("new-container-capacity") as HTMLInputElement).value).toBe("12");
    fireEvent.click(screen.getByTestId("new-container-create"));
    expect(onCreate).toHaveBeenCalledTimes(1);
  });

  it("容量单位收进输入框，标签不带单位，并保留空值语义", () => {
    render(<Harness />);
    const capacityInput = screen.getByTestId("new-container-capacity") as HTMLInputElement;
    const shell = capacityInput.closest(".field-affix");
    const suffix = shell?.querySelector(".field-affix__suffix");

    expect(shell).not.toBeNull();
    expect(suffix?.textContent).toBe("件位");
    expect(suffix?.getAttribute("aria-hidden")).toBeNull();
    expect(capacityInput.getAttribute("aria-describedby")).toBe(suffix?.id);
    expect(capacityInput.className).toBe("field-affix__input");
    expect(capacityInput.getAttribute("type")).toBe("number");
    expect(capacityInput.min).toBe("0");
    expect(capacityInput.max).toBe("999");
    expect(capacityInput.value).toBe("");
    expect(capacityInput.placeholder).toBe("留空按类型默认容量");
    expect(screen.getByLabelText("容量（可选）")).toBe(capacityInput);
    expect(screen.getByText("容量（可选）")).toBeTruthy();
    expect(screen.queryByText("容量（件位，可选）")).toBeNull();
  });

  it("子盒不渲染叠放层；只读成员禁用创建并给出原因", () => {
    render(<Harness parentId="box-1" />);
    expect(screen.getByText("新建小盒")).toBeTruthy();
    expect(screen.queryByText("叠放层")).toBeNull();
    fireEvent.click(screen.getByTestId("new-container-create"));
    cleanup();

    render(<Harness canWrite={false} />);
    expect((screen.getByTestId("new-container-create") as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText("只读成员不能创建收纳盒。")).toBeTruthy();
  });

  it("没有父收纳盒时不允许用子盒表单创建顶层收纳盒", () => {
    render(<Harness parentId={null} />);
    expect((screen.getByTestId("new-container-create") as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText("子盒需要在父收纳盒内创建。")).toBeTruthy();
  });
});
