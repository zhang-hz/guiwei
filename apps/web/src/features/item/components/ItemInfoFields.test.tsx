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

  it("颜色默认值显示中文名，常驻 8 色可见且更多颜色默认收起", () => {
    render(<ItemInfoAttributeFields draft={draft()} fieldErrors={{}} onChange={() => undefined} />);
    const colorRoot = screen.getByTestId("add-item-color");

    expect(screen.getByTestId("add-item-color-current").textContent).toContain("鼠尾草");
    for (const slug of ["f5f0e6", "d9c6a6", "9a958c", "2b2b2b", "7a5233", "b24c43", "4f7090", "5e7a5a"]) {
      expect(screen.getByTestId(`add-item-color-option-${slug}`), slug).toBeTruthy();
    }
    expect(colorRoot.querySelectorAll("input")).toHaveLength(0);
    expect(screen.getByTestId("add-item-color-more").getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByTestId("add-item-color-more-panel")).toBeNull();
    expect(screen.queryByTestId("add-item-color-option-7d8f72")).toBeNull();
    expect(screen.queryByTestId("add-item-color-custom")).toBeNull();
  });

  it("展开更多颜色提供常用色与物品设计色，当前设计色保持选中并回传 hex", () => {
    const onChange = vi.fn();
    render(
      <ItemInfoAttributeFields draft={draft()} fieldErrors={{}} onChange={onChange} />,
    );

    fireEvent.click(screen.getByTestId("add-item-color-more"));
    expect(screen.getByTestId("add-item-color-more-group-common")).toBeTruthy();
    expect(screen.getByTestId("add-item-color-more-group-item-design")).toBeTruthy();
    for (const slug of ["c7712f", "c9a227", "7e6a96", "c98f96", "b08a3e", "b9bec2"]) {
      expect(screen.getByTestId(`add-item-color-option-${slug}`), slug).toBeTruthy();
    }
    for (const slug of ["7d8f72", "c9805c", "d2a24c", "6f8199", "9786a8", "c08479", "efe8da", "5c6068"]) {
      expect(screen.getByTestId(`add-item-color-option-${slug}`), slug).toBeTruthy();
    }
    expect(
      screen
        .getByTestId("add-item-color")
        .querySelectorAll('[data-testid^="add-item-color-option-"]'),
    ).toHaveLength(22);
    expect(screen.queryByTestId("add-item-color-option-c9b6a0")).toBeNull();
    expect(screen.getAllByRole("button", { name: "颜色 米色" })).toHaveLength(1);
    expect(screen.getByTestId("add-item-color-option-7d8f72").getAttribute("aria-pressed")).toBe(
      "true",
    );

    fireEvent.click(screen.getByTestId("add-item-color-option-c9805c"));
    expect(onChange).toHaveBeenLastCalledWith({ color: "#C9805C" });
    fireEvent.click(screen.getByTestId("add-item-color-option-f5f0e6"));
    expect(onChange).toHaveBeenLastCalledWith({ color: "#F5F0E6" });
  });

  it("旧数据色名预填为中文名并标记对应色块", () => {
    render(
      <ItemInfoAttributeFields
        draft={{ ...draft(), color: "黑色" }}
        fieldErrors={{}}
        onChange={() => undefined}
      />,
    );
    expect(screen.getByTestId("add-item-color-current").textContent).toContain("黑色");
    expect(screen.getByTestId("add-item-color-option-2b2b2b").getAttribute("aria-pressed")).toBe(
      "true",
    );
  });

  it("未知旧自定义值显示「自定义颜色」，旧米色显示米色但不误选常驻米色", () => {
    const onChange = vi.fn();
    const { rerender } = render(
      <ItemInfoAttributeFields
        draft={{ ...draft(), color: "#123456" }}
        fieldErrors={{}}
        onChange={onChange}
      />,
    );
    const current = screen.getByTestId("add-item-color-current");
    expect(current.textContent).toContain("自定义颜色");
    expect(current.textContent).not.toContain("#123456");
    expect(screen.getByTestId("add-item-color").getAttribute("data-value")).toBe("#123456");
    expect(screen.queryByRole("button", { name: "自定义颜色" })).toBeNull();

    rerender(
      <ItemInfoAttributeFields
        draft={{ ...draft(), color: "#D8C7A4" }}
        fieldErrors={{}}
        onChange={onChange}
      />,
    );
    const legacyCurrent = screen.getByTestId("add-item-color-current");
    expect(legacyCurrent.textContent).toContain("米色");
    expect(legacyCurrent.textContent).not.toContain("#D8C7A4");
    expect(screen.getByTestId("add-item-color-option-d9c6a6").getAttribute("aria-pressed")).toBe(
      "false",
    );
    expect(screen.getByTestId("add-item-color").getAttribute("data-value")).toBe("#D8C7A4");
  });

  it("无颜色状态保留空值语义", () => {
    const onChange = vi.fn();
    render(
      <ItemInfoAttributeFields
        draft={{ ...draft(), color: "" }}
        fieldErrors={{}}
        onChange={onChange}
      />,
    );
    expect(screen.getByTestId("add-item-color-current").textContent).toContain("无颜色");
    expect(screen.getByTestId("add-item-color-none").getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(screen.getByTestId("add-item-color-none"));
    expect(onChange).toHaveBeenLastCalledWith({ color: "" });
  });
});
