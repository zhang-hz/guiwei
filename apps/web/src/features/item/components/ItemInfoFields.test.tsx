// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

import { createAddItemDraft } from "../add-model";
import { ItemInfoAttributeFields, ItemInfoCoreFields } from "./ItemInfoFields";

afterEach(() => {
  cleanup();
});

/** 草稿夹具：已填手动核心信息与一组尺寸/规格。 */
function draft() {
  return createAddItemDraft({
    name: "抽纸",
    barcode: "6901234567890",
    info: { brand: "清风", manufacturer: "清风纸业", modelName: "3 层 100 抽", priceYuan: "29.90" },
    sizeCm: [20, 10, 5],
    specs: [{ label: "层数", value: "3" }],
  });
}

describe("手动核心信息表单", () => {
  it("渲染品牌/厂家/型号/价格/条码并回填草稿值", () => {
    render(<ItemInfoCoreFields draft={draft()} fieldErrors={{}} onChange={() => undefined} />);

    expect((screen.getByTestId("add-brand") as HTMLInputElement).value).toBe("清风");
    expect((screen.getByTestId("add-manufacturer") as HTMLInputElement).value).toBe("清风纸业");
    expect((screen.getByTestId("add-model-name") as HTMLInputElement).value).toBe("3 层 100 抽");
    expect((screen.getByTestId("add-price") as HTMLInputElement).value).toBe("29.90");
    expect((screen.getByTestId("add-barcode") as HTMLInputElement).value).toBe("6901234567890");
  });

  it("输入品牌/价格/条码只更新对应字段并保留其他手动字段", () => {
    const onChange = vi.fn();
    const current = draft();
    render(<ItemInfoCoreFields draft={current} fieldErrors={{}} onChange={onChange} />);

    fireEvent.change(screen.getByTestId("add-brand"), { target: { value: "维达" } });
    expect(onChange).toHaveBeenLastCalledWith({
      info: { ...current.info, brand: "维达" },
    });

    fireEvent.change(screen.getByTestId("add-price"), { target: { value: "39.9" } });
    expect(onChange).toHaveBeenLastCalledWith({
      info: { ...current.info, priceYuan: "39.9" },
    });

    fireEvent.change(screen.getByTestId("add-barcode"), { target: { value: "" } });
    expect(onChange).toHaveBeenLastCalledWith({ barcode: "" });
  });

  it("分类已迁到分类/标签目录控件，不再以文字 chip 渲染", () => {
    const { container } = render(
      <ItemInfoCoreFields draft={draft()} fieldErrors={{}} onChange={() => undefined} />,
    );
    expect(container.querySelector('[role="group"][aria-label="分类"]')).toBeNull();
  });

  it("展示字段错误，不限制继续输入", () => {
    render(
      <ItemInfoCoreFields
        draft={draft()}
        fieldErrors={{ manufacturer: "厂家最多 80 个字符", purchasePriceCents: "价格需为不小于 0 的数字" }}
        onChange={() => undefined}
      />,
    );

    expect(screen.getByText("厂家最多 80 个字符")).toBeTruthy();
    expect(screen.getByText("价格需为不小于 0 的数字")).toBeTruthy();
    expect((screen.getByTestId("add-manufacturer") as HTMLInputElement).disabled).toBe(false);
  });
});

describe("属性表单", () => {
  it("尺寸三边回填并作为整体草稿上报", () => {
    const onChange = vi.fn();
    render(
      <ItemInfoAttributeFields draft={draft()} fieldErrors={{}} onChange={onChange} />,
    );

    expect((screen.getByTestId("add-size-0") as HTMLInputElement).value).toBe("20");
    expect((screen.getByTestId("add-size-1") as HTMLInputElement).value).toBe("10");
    expect((screen.getByTestId("add-size-2") as HTMLInputElement).value).toBe("5");

    fireEvent.change(screen.getByTestId("add-size-0"), { target: { value: "22" } });
    expect(onChange).toHaveBeenLastCalledWith({ sizeText: ["22", "10", "5"] });
  });

  it("规格可新增、编辑与删除", () => {
    const onChange = vi.fn();
    const current = draft();
    render(<ItemInfoAttributeFields draft={current} fieldErrors={{}} onChange={onChange} />);

    expect(screen.getByTestId("add-spec-0")).toBeTruthy();
    fireEvent.change(screen.getByTestId("add-spec-label-0"), { target: { value: "抽数" } });
    expect(onChange).toHaveBeenLastCalledWith({
      specs: [{ label: "抽数", value: "3" }],
    });

    fireEvent.click(screen.getByTestId("add-spec-add"));
    expect(onChange).toHaveBeenLastCalledWith({
      specs: [
        { label: "层数", value: "3" },
        { label: "", value: "" },
      ],
    });

    fireEvent.click(screen.getByTestId("add-spec-remove-0"));
    expect(onChange).toHaveBeenLastCalledWith({ specs: [] });
  });

  it("展示规格行错误与总行数错误", () => {
    render(
      <ItemInfoAttributeFields
        draft={{ ...draft(), specs: [{ label: "容量", value: "" }] }}
        fieldErrors={{ "specs.0.value": "请填写规格值", specs: "规格最多 20 条（含分类与标签）" }}
        onChange={() => undefined}
      />,
    );

    expect(screen.getByText("请填写规格值")).toBeTruthy();
    expect(screen.getByText("规格最多 20 条（含分类与标签）")).toBeTruthy();
  });
});
