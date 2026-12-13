import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { CatalogProduct } from "@guiwei/shared";

import { FamilyCatalogSheetView } from "./FamilyCatalogSheet";
import { familyCatalogDraft } from "../catalog-form";

const PRODUCT = CatalogProduct.parse({
  id: "product-system-lamp",
  scope: "system",
  name: "山力士露营头灯",
  brand: "山力士",
  category: "户外 / 照明",
  specs: [{ label: "亮度", value: "400lm" }],
  packaging: null,
  color: "#C9805C",
  sizeCm: [6, 5, 3],
  suggestedStock: 2,
  suggestedPlace: "次卧衣柜 · 第 1 层",
  tags: ["户外"],
  barcodes: ["6901028089296"],
  status: "active",
  mergedIntoId: null,
  version: 1,
});

/** 渲染表单视图；默认 editor、在线、无错误。 */
function renderSheet(overrides: Partial<Parameters<typeof FamilyCatalogSheetView>[0]> = {}) {
  const draft = overrides.draft ?? familyCatalogDraft(PRODUCT, "6901028089296");
  return renderToStaticMarkup(
    <FamilyCatalogSheetView
      mode="add"
      draft={draft}
      errors={[]}
      busy={false}
      canWrite
      online
      onChange={vi.fn()}
      onSubmit={vi.fn()}
      onClose={vi.fn()}
      {...overrides}
    />,
  );
}

describe("扫码目录表单", () => {
  it("加入态预填名称/品牌/分类/规格/条码/建议值，并说明只保存建议信息", () => {
    const html = renderSheet();
    expect(html).toContain('data-testid="family-catalog-sheet"');
    expect(html).toContain('data-mode="add"');
    expect(html).toContain('value="山力士露营头灯"');
    expect(html).toContain('value="山力士"');
    expect(html).toContain('value="户外 / 照明"');
    expect(html).toContain('value="6901028089296"');
    expect(html).toContain('data-testid="family-catalog-spec-label-0"');
    expect(html).toContain('value="400lm"');
    expect(html).toContain('value="2"');
    expect(html).toContain("只保存商品建议信息，不写入库存或位置");
    expect(html).toContain("加入我的商品目录");
  });

  it("编辑态条码只读，提交按钮为保存商品", () => {
    const family = { ...PRODUCT, scope: "family" as const, version: 2 };
    const html = renderSheet({
      mode: "edit",
      draft: familyCatalogDraft(family, "6901028089296"),
    });
    expect(html).toContain('data-mode="edit"');
    expect(html).toContain("条码（不可修改）");
    const barcodeInput = html.match(/<input[^>]*data-testid="family-catalog-barcode"[^>]*>/)?.[0] ?? "";
    expect(barcodeInput).toContain("readOnly");
    expect(html).toContain("保存商品");
  });

  it("权限不足时禁用提交并展示可读原因", () => {
    const html = renderSheet({ canWrite: false });
    expect(html).toContain('data-testid="family-catalog-permission"');
    expect(html).toContain("只读成员");
    expect(html).toContain('data-readonly="1"');
    const submit = html.match(/<button[^>]*data-testid="family-catalog-submit"[^>]*>/)?.[0] ?? "";
    expect(submit).toContain("disabled");
    const nameInput = html.match(/<input[^>]*data-testid="family-catalog-name"[^>]*>/)?.[0] ?? "";
    expect(nameInput).toContain("disabled");
  });

  it("离线时说明写入需要联网，提交禁用", () => {
    const html = renderSheet({ online: false });
    expect(html).toContain('data-testid="family-catalog-permission"');
    expect(html).toContain("联网");
    const submit = html.match(/<button[^>]*data-testid="family-catalog-submit"[^>]*>/)?.[0] ?? "";
    expect(submit).toContain("disabled");
  });

  it("校验/服务端错误以列表展示，并保留取消出口", () => {
    const html = renderSheet({ errors: ["请填写商品名称", "条码已被占用"] });
    expect(html).toContain('data-testid="family-catalog-error"');
    expect(html).toContain("请填写商品名称");
    expect(html).toContain("条码已被占用");
    expect(html).toContain('data-testid="family-catalog-cancel"');
  });
});
