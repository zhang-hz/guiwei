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
  parentId = null,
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

describe("新建收纳盒", () => {
  it("名称/类型/容量可编辑，创建按钮调用 feature 层创建命令", () => {
    const onCreate = vi.fn(async () => null);
    render(<Harness onCreate={onCreate} />);
    fireEvent.change(screen.getByTestId("new-container-name"), {
      target: { value: "药品盒" },
    });
    fireEvent.click(screen.getByTestId("new-container-kind-basket"));
    fireEvent.change(screen.getByTestId("new-container-capacity"), {
      target: { value: "12" },
    });
    fireEvent.click(screen.getByLabelText("#C08479"));
    expect(screen.getByLabelText("#C08479").getAttribute("aria-pressed")).toBe("true");
    expect((screen.getByTestId("new-container-name") as HTMLInputElement).value).toBe("药品盒");
    expect(screen.getByTestId("new-container-kind-basket").getAttribute("aria-pressed")).toBe(
      "true",
    );
    expect((screen.getByTestId("new-container-capacity") as HTMLInputElement).value).toBe("12");
    fireEvent.click(screen.getByTestId("new-container-create"));
    expect(onCreate).toHaveBeenCalledTimes(1);
  });

  it("留空容量与叠放层可调；创建命令仍只调用一次", () => {
    const onCreate = vi.fn(async () => null);
    render(<Harness onCreate={onCreate} />);
    fireEvent.click(screen.getByTestId("new-container-stack-plus"));
    expect(screen.getByText("第 2 层")).toBeTruthy();
    fireEvent.click(screen.getByTestId("new-container-create"));
    expect(onCreate).toHaveBeenCalledTimes(1);
  });

  it("新建小盒（父容器）不渲染叠放层；只读成员禁用创建", () => {
    render(<Harness parentId="box-1" />);
    expect(screen.queryByText("叠放层")).toBeNull();
    expect(screen.getByText("新建小盒")).toBeTruthy();
    cleanup();
    render(<Harness canWrite={false} />);
    expect((screen.getByTestId("new-container-create") as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText("只读成员不能创建收纳盒。")).toBeTruthy();
  });
});
