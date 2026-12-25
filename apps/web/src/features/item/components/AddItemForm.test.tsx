// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import type { LotDTO } from "@guiwei/shared";

import {
  createAddItemDraft,
  previewItemFromDraft,
  type AddItemDraft,
} from "../add-model";
import { AddItemForm } from "./AddItemForm";
import { TaxonomyTestProviders } from "../../taxonomy/test-support";

vi.mock("../../../components/ItemPreview", () => ({
  ItemPreview: () => <span data-testid="item-preview">3D 预览</span>,
}));

/** 批次夹具：一条服务端批次（编辑只读展示）。 */
const serverLots: LotDTO[] = [
  {
    id: "lot-1",
    batchNo: "2026-11-A",
    expiresAt: "2026-12-01",
    quantity: 2,
    note: null,
    version: 1,
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:00:00Z",
  },
];

/** 渲染表单：状态由测试提供，动作回调不参与本文件断言。 */
function renderForm(options: {
  draft?: AddItemDraft;
  isEdit?: boolean;
  canWrite?: boolean;
  online?: boolean;
  unit?: string;
} = {}) {
  const draft = options.draft ?? createAddItemDraft({ name: "咖啡豆", quantity: 2 });
  return renderToStaticMarkup(
    <TaxonomyTestProviders>
    <AddItemForm
      draft={draft}
      preview={previewItemFromDraft(draft, undefined)}
      badgeText="手动填写"
      badgeTone="manual"
      aiNotice={null}
      locationText="待归位"
      fieldErrors={{}}
      isEdit={options.isEdit}
      locationLocked={options.isEdit}
      canWrite={options.canWrite ?? true}
      online={options.online ?? true}
      editLots={serverLots}
      unit={options.unit}
      onChange={() => undefined}
      onOpenLocation={() => undefined}
    />
    </TaxonomyTestProviders>,
  );
}

describe("添加表单的批次区", () => {
  it("新建模式渲染批次编辑区与默认批次行", () => {
    const html = renderForm();

    expect(html).toContain('data-testid="add-lots"');
    expect(html).toContain('data-testid="add-lot-0"');
    expect(html).toContain('data-testid="add-lots-track-inventory"');
    expect(html).toContain("批次号 / 来源");
    expect(html).toContain("到期日");
  });

  it("批次数量单位来自物品单位并显示在输入框内", () => {
    const html = renderForm({ unit: "袋" });
    const doc = new DOMParser().parseFromString(html, "text/html");
    const input = doc.querySelector('[data-testid="add-lot-quantity-0"]');
    const shell = input?.closest(".field-affix");

    expect(shell).not.toBeNull();
    expect(input?.getAttribute("class")).toBe("field-affix__input");
    expect(shell?.querySelector(".field-affix__suffix")?.textContent).toBe("袋");
    expect(input?.getAttribute("aria-describedby")).toBe("add-lot-quantity-0-unit");
    expect(doc.getElementById("add-lot-quantity-0-unit")?.textContent).toBe("袋");
  });

  it("viewer 不渲染批次区", () => {
    const html = renderForm({ canWrite: false });

    expect(html).not.toContain('data-testid="add-lots"');
    expect(html).not.toContain("批次号 / 来源");
  });

  it("editor 离线时批次输入禁用并说明", () => {
    const html = renderForm({ online: false });

    expect(html).toContain('data-testid="add-lots-offline"');
    expect(html).toContain("当前离线");
    expect(html).toMatch(/disabled=""[^>]*data-testid="add-lot-batch-no-0"/u);
  });

  it("编辑模式只读展示已有批次并提示详情页调整", () => {
    const html = renderForm({
      isEdit: true,
      draft: createAddItemDraft({ name: "咖啡豆", quantity: 2 }),
    });

    expect(html).toContain('data-testid="add-lots-readonly"');
    expect(html).toContain("2026-11-A");
    expect(html).toContain("批次在详情页库存卡调整");
    expect(html).not.toContain('data-testid="add-lot-0"');
    expect(html).not.toContain('data-testid="add-lots-add"');
    expect(html).not.toContain('data-testid="add-lots-track-inventory"');
  });

  it("数量步进器直接渲染：不得用 tap-target 外壳覆盖子按钮的点击区", () => {
    const html = renderForm();

    expect(html).toContain('data-testid="add-quantity-stepper"');
    expect(html).not.toContain('class="tap-target"');
  });
});

describe("添加表单的手动扩展字段", () => {
  it("新建模式始终渲染核心信息与属性区（不依赖 AI）", () => {
    const html = renderForm();

    expect(html).toContain('data-testid="item-info-core"');
    expect(html).toContain('data-testid="add-brand"');
    expect(html).toContain('data-testid="add-manufacturer"');
    expect(html).toContain('data-testid="add-model-name"');
    expect(html).toContain('data-testid="add-price"');
    expect(html).toContain('data-testid="add-barcode"');
    expect(html).toContain('data-testid="item-info-appearance"');
    expect(html).toContain('data-testid="item-info-dimensions"');
    expect(html).toContain('data-testid="item-info-specs"');
    expect(html).toContain('data-testid="item-info-packaging"');
    // 大纲四个新分组与渲染顺序一致；旧合并分组 id 不再出现。
    expect(html).toContain('data-outline-id="item-info-appearance"');
    expect(html).toContain('data-outline-id="item-info-dimensions"');
    expect(html).toContain('data-outline-id="item-info-specs"');
    expect(html).toContain('data-outline-id="item-info-packaging"');
    expect(html).not.toContain('data-outline-id="item-info-attributes"');
    expect(html).toContain('data-testid="add-size-0"');
    expect(html).toContain('data-testid="add-spec-add"');
  });

  it("编辑模式回填厂家/型号/价格与尺寸", () => {
    const html = renderForm({
      isEdit: true,
      draft: createAddItemDraft({
        name: "咖啡豆",
        quantity: 2,
        info: { brand: "山姆", manufacturer: "山姆会员店", modelName: "1kg", priceYuan: "89.90" },
        sizeCm: [20, 10, 5],
      }),
    });

    expect(html).toContain('value="山姆会员店"');
    expect(html).toContain('value="1kg"');
    expect(html).toContain('value="89.90"');
    expect(html).toContain('value="20"');
  });
});
