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

  it("价格单位留在输入框外壳内且读屏可读，标签不带单位", () => {
    render(<ItemInfoCoreFields draft={draft()} fieldErrors={{}} onChange={() => undefined} />);

    const priceInput = screen.getByTestId("add-price");
    const priceShell = priceInput.closest(".field-affix");
    const priceSuffix = priceShell?.querySelector(".field-affix__suffix");
    expect(priceShell).not.toBeNull();
    expect(priceShell?.querySelector(".field-affix__prefix")?.textContent).toBe("¥");
    expect(priceSuffix?.textContent).toBe("元");
    expect(priceSuffix?.getAttribute("aria-hidden")).toBeNull();
    const describedByIds = (priceInput.getAttribute("aria-describedby") ?? "").split(/\s+/u);
    expect(describedByIds).toContain(priceSuffix?.id);
    expect(document.getElementById(priceSuffix?.id ?? "")?.textContent).toBe("元");
    expect(
      describedByIds.map((id) => document.getElementById(id)?.textContent ?? ""),
    ).toContain("最多两位小数");
    expect(priceShell?.querySelector(".field-affix__prefix")?.getAttribute("aria-hidden")).toBe(
      "true",
    );
    expect(
      screen.getByText("价格", { selector: "label.form-field__label" }).textContent,
    ).toBe("价格");

    const unitNodes = screen.getAllByText(/^[¥元]$/u);
    expect(unitNodes).toHaveLength(2);
    for (const unit of unitNodes) {
      expect(unit.closest(".field-affix")).toBe(priceShell);
    }
  });

  it("同页多个实例的价格输入与单位后缀 id 唯一且各自关联", () => {
    const { container } = render(
      <>
        <ItemInfoCoreFields draft={draft()} fieldErrors={{}} onChange={() => undefined} />
        <ItemInfoCoreFields draft={draft()} fieldErrors={{}} onChange={() => undefined} />
      </>,
    );
    const inputs = Array.from(
      container.querySelectorAll<HTMLInputElement>('[data-testid="add-price"]'),
    );
    const unitIds = inputs.map(
      (input) => input.closest(".field-affix")?.querySelector(".field-affix__suffix")?.id,
    );
    expect(inputs).toHaveLength(2);
    expect(new Set(inputs.map((input) => input.id)).size).toBe(2);
    expect(new Set(unitIds).size).toBe(2);
    for (const input of inputs) {
      const unitId = input.closest(".field-affix")?.querySelector(".field-affix__suffix")?.id;
      expect(unitId).toBeTruthy();
      expect(unitId ? document.getElementById(unitId)?.textContent : null).toBe("元");
      expect(input.getAttribute("aria-describedby")?.split(/\s+/u)).toContain(unitId);
    }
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
    const priceInput = screen.getByTestId("add-price");
    const priceError = screen.getByText("价格需为不小于 0 的数字");
    expect(priceInput.getAttribute("aria-describedby")?.split(/\s+/u)).toContain(priceError.id);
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

  it("尺寸标签不带单位，三边 cm 各自在输入框内且无行尾单位", () => {
    render(<ItemInfoAttributeFields draft={draft()} fieldErrors={{}} onChange={() => undefined} />);

    expect(screen.getByText("尺寸", { selector: "label.form-field__label" }).textContent).toBe(
      "尺寸",
    );
    expect(screen.queryByText("尺寸（cm）")).toBeNull();

    const unitNodes = screen.getAllByText("cm");
    expect(unitNodes).toHaveLength(3);
    for (const unit of unitNodes) {
      expect(unit.className).toContain("field-affix__suffix");
      const shell = unit.closest(".field-affix");
      expect(shell).not.toBeNull();
      expect(shell?.querySelectorAll("input")).toHaveLength(1);
      expect(shell?.querySelector("input")?.getAttribute("data-testid")).toMatch(
        /^add-size-[0-2]$/u,
      );
    }
    for (const index of [0, 1, 2]) {
      const input = screen.getByTestId(`add-size-${index}`);
      const shell = input.closest(".field-affix");
      expect(shell).not.toBeNull();
      expect(shell?.querySelector(".field-affix__suffix")?.textContent).toBe("cm");
    }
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
