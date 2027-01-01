// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import type { ItemDTO } from "@guiwei/shared";

import { itemEditorDraftFromItem } from "../../../features/item/editor-fields";
import { ItemEditorFields } from "./ItemEditorFields";
import { TaxonomyTestProviders } from "../../../features/taxonomy/test-support";

function item(overrides: Partial<ItemDTO> = {}): ItemDTO {
  return {
    id: "item-1",
    name: "保温杯",
    description: "放在上层",
    categoryPath: "厨房 / 饮用",
    tags: [{ id: "tag-1", name: "常备", color: null }],
    quantity: 2,
    unit: "件",
    status: "stored",
    brand: "膳魔师",
    barcode: null,
    manufacturer: null,
    modelName: null,
    color: "#C9805C",
    dimensionsCm: null,
    attributes: { categoryLabel: "厨房 / 饮用", tagLabels: ["常备"] },
    specs: [{ label: "容量", value: "500ml" }],
    purchasePriceCents: null,
    currency: null,
    inventory: null,
    lots: [],
    version: 1,
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:00:00Z",
    ...overrides,
  } as ItemDTO;
}

function renderFields(overrides: Partial<Parameters<typeof ItemEditorFields>[0]> = {}) {
  const base = item();
  return renderToStaticMarkup(
    <TaxonomyTestProviders>
      <ItemEditorFields
        draft={itemEditorDraftFromItem(base)}
        item={base}
        fieldErrors={{}}
        onChange={() => {}}
        {...overrides}
      />
    </TaxonomyTestProviders>,
  );
}

describe("管理台物品编辑字段", () => {
  it("渲染客户端对齐的全部字段（含厂家/型号/价格/条码/颜色/尺寸/规格/标签/数量/备注）", () => {
    const html = renderFields();
    for (const testId of [
      "admin-item-editor-name",
      "admin-item-category",
      "admin-item-editor-brand",
      "admin-item-editor-manufacturer",
      "admin-item-editor-model",
      "admin-item-editor-price",
      "admin-item-editor-barcode",
      "admin-item-editor-color",
      "admin-item-editor-size-0",
      "admin-item-editor-spec-label-0",
      "admin-item-tags",
      "admin-item-editor-status",
      "admin-item-editor-unit",
      "admin-item-editor-purchase-date",
      "admin-item-editor-expires-at",
      "admin-item-editor-description",
    ]) {
      expect(html).toContain(`data-testid="${testId}"`);
    }
    expect(html).toContain("信息与客户端");
  });

  it("使用语义分组、整宽名称、等宽短字段与统一前后缀外壳", () => {
    const html = renderFields();
    const doc = new DOMParser().parseFromString(html, "text/html");
    const priceShell = doc
      .querySelector('[data-testid="admin-item-editor-price"]')
      ?.closest(".field-affix");
    const priceInput = doc.querySelector('[data-testid="admin-item-editor-price"]');
    const priceSuffix = priceShell?.querySelector(".field-affix__suffix");
    const priceDescribedByIds = (priceInput?.getAttribute("aria-describedby") ?? "").split(/\s+/u);
    const priceDescribedTexts = priceDescribedByIds.map(
      (describeId) => doc.getElementById(describeId)?.textContent ?? "",
    );

    expect(html).toContain('class="form-block"');
    expect(html).toContain('class="form-block__title">基本信息');
    expect(html).toContain("名称、价格与识别信息");
    expect(html).toContain('class="adm-form__row adm-form__row--short"');
    expect(priceShell?.querySelector(".field-affix__prefix")?.textContent).toBe("¥");
    expect(priceShell?.querySelector(".field-affix__prefix")?.getAttribute("aria-hidden")).toBe(
      "true",
    );
    expect(priceSuffix?.textContent).toBe("元");
    expect(priceSuffix?.getAttribute("aria-hidden")).toBeNull();
    expect(priceSuffix?.id).toBeTruthy();
    expect(priceDescribedByIds).toContain(priceSuffix?.id);
    expect(priceDescribedTexts).toContain("元");
    expect(priceDescribedTexts).toContain("按元填写，最多两位小数");
    expect(priceShell?.querySelector(".field-affix__input")?.getAttribute("data-testid")).toBe(
      "admin-item-editor-price",
    );
    expect(html).toContain('data-testid="admin-item-editor-color"');
    expect(html).toContain('data-testid="admin-item-editor-color-option-');
    expect(html).toContain('data-testid="admin-item-editor-color-more"');
    expect(html).toContain('data-testid="admin-item-editor-color-option-f5f0e6"');
    expect(html).toContain('data-testid="admin-item-editor-color-option-d9c6a6"');
    expect(html).toContain("陶土");
    expect(html).not.toContain('type="color"');
    expect(html).not.toContain('data-testid="admin-item-editor-color-custom"');
    expect(html).not.toContain('data-testid="admin-item-editor-color-more-panel"');
  });

  it("尺寸三边 cm 各自在输入框内，标签不带单位且无行尾单位", () => {
    const html = renderFields();
    const doc = new DOMParser().parseFromString(html, "text/html");
    const labels = Array.from(
      doc.querySelectorAll(".form-field__label"),
      (label) => label.textContent,
    );

    expect(labels).toContain("尺寸");
    expect(labels).not.toContain("尺寸（cm）");

    const walker = doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT);
    const cmTextNodes: Text[] = [];
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (node.textContent?.trim() === "cm") cmTextNodes.push(node as Text);
    }
    expect(cmTextNodes).toHaveLength(3);
    for (const node of cmTextNodes) {
      const suffix = node.parentElement;
      expect(suffix?.className).toContain("field-affix__suffix");
      const shell = suffix?.closest(".field-affix");
      expect(shell).not.toBeNull();
      expect(shell?.querySelectorAll("input")).toHaveLength(1);
      expect(shell?.querySelector("input")?.getAttribute("data-testid")).toMatch(
        /^admin-item-editor-size-[0-2]$/u,
      );
    }
    for (const index of [0, 1, 2]) {
      const input = doc.querySelector(`[data-testid="admin-item-editor-size-${index}"]`);
      const shell = input?.closest(".field-affix");
      expect(shell).not.toBeNull();
      expect(shell?.querySelector(".field-affix__suffix")?.textContent).toBe("cm");
    }
  });

  it("数量单位由控件在框内显示，标签不带单位且无重复外置单位", () => {
    const html = renderFields();
    const doc = new DOMParser().parseFromString(html, "text/html");
    const labels = Array.from(
      doc.querySelectorAll(".form-field__label"),
      (label) => label.textContent,
    );
    const quantity = doc.querySelector('[data-testid="admin-item-editor-quantity"]');

    expect(labels).toContain("数量");
    expect(labels).not.toContain("数量（件）");
    const unitNodes = Array.from(doc.querySelectorAll("*")).filter(
      (element) => element.children.length === 0 && element.textContent === "件",
    );
    expect(unitNodes).toHaveLength(1);
    expect(unitNodes[0]?.className).toContain("field-affix__suffix");
    expect(quantity?.contains(unitNodes[0] ?? null)).toBe(true);
  });

  it("只读/离线时禁用输入并解释原因", () => {
    const html = renderFields({ disabledReason: "当前离线，写操作需要联网" });
    expect(html).toContain("当前离线，写操作需要联网");
    expect(html).toContain('data-testid="admin-item-editor-disabled"');
    expect(html).toContain("disabled");
  });

  it("提示文案使用用户语言，不把 HTTP/契约术语暴露给用户", () => {
    const html = renderFields();
    for (const term of ["If-Match", "PATCH", "ETag", "409"]) {
      expect(html, `界面不应出现技术术语 ${term}`).not.toContain(term);
    }
    expect(html).toContain("若家人刚改过这件物品，会提示冲突并让你重新加载");
  });

  it("库存型物品的数量只读，借出中状态不可选", () => {
    const lent = item({
      status: "lent",
      inventory: {
        itemId: "item-1",
        total: 3,
        remaining: 2,
        unit: "件",
        lowThreshold: null,
        effectiveThreshold: 1,
        low: false,
        version: 2,
        updatedAt: "2026-01-01T00:00:00Z",
      },
    });
    const html = renderToStaticMarkup(
      <TaxonomyTestProviders>
        <ItemEditorFields
          draft={itemEditorDraftFromItem(lent)}
          item={lent}
          fieldErrors={{}}
          onChange={() => {}}
        />
      </TaxonomyTestProviders>,
    );
    expect(html).toContain('data-testid="admin-item-editor-status-readonly"');
    expect(html).toContain("借出中");
  });

  it("字段错误显示在对应输入下方", () => {
    const html = renderFields({
      fieldErrors: { name: "请填写物品名称", barcode: "条码应为 8、12、13 或 14 位数字" },
    });
    expect(html).toContain("条码应为 8、12、13 或 14 位数字");
    expect(html).toContain('role="alert"');
  });
});
