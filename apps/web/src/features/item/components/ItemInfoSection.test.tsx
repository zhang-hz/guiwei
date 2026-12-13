import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import type { ReactNode } from "react";

import { makeItemDTO } from "../test-fixtures";
import { ItemInfoSection } from "./ItemInfoSection";

/** 渲染信息区并返回 HTML。 */
function renderSection(
  item = makeItemDTO(),
  options: {
    locationText?: string | null;
    history?: ReactNode;
    showLots?: boolean;
  } = {},
): string {
  return renderToStaticMarkup(
    <ItemInfoSection
      item={item}
      locationText={options.locationText}
      history={options.history}
      showLots={options.showLots}
    />,
  );
}

describe("物品详情信息区", () => {
  it("分组展示核心信息/属性/批次/位置/历史，记录组默认折叠", () => {
    const item = makeItemDTO({
      brand: "清风",
      manufacturer: "清风纸业",
      modelName: "3 层 100 抽",
      barcode: "6901234567890",
      purchasePriceCents: 2990,
      currency: "CNY",
      lots: [
        {
          id: "lot-1",
          batchNo: "2026-11-A",
          expiresAt: "2026-12-01",
          quantity: 2,
          note: "山姆",
          version: 1,
          createdAt: "2026-01-01T00:00:00Z",
          updatedAt: "2026-01-01T00:00:00Z",
        },
      ],
    });
    const html = renderSection(item, {
      locationText: "书房 / 抽屉柜 / 第 1 层",
      history: <span data-testid="history-slot">历史内容</span>,
    });

    // 核心信息（默认展开）：全部字段行由 itemDetailInfoGroups 统一产出。
    expect(html).toContain('data-testid="item-core-info"');
    expect(html).toContain("厂家");
    expect(html).toContain("清风纸业");
    expect(html).toContain("型号");
    expect(html).toContain("3 层 100 抽");
    expect(html).toContain("¥29.90");
    expect(html).toContain("6901234567890");

    // 属性（默认展开）：颜色/材质/尺寸/包装 + 按用户标签展开的规格行 + 标签组。
    expect(html).toContain('data-testid="item-attributes"');
    expect(html).toContain("颜色");
    expect(html).toContain("尺寸");
    expect(html).toContain("容量");
    expect(html).toContain("500ml");
    expect(html).toContain("包装");
    expect(html).toContain('data-testid="item-info-tags"');
    expect(html).toContain("常备");

    // 记录组默认折叠：标题与摘要可达，正文不挂载（避免低频信息占首屏）。
    expect(html).toContain('data-testid="item-record-info"');
    expect(html).toContain('data-collapsible="1"');
    expect(html).toContain('data-open="0"');
    expect(html).not.toContain("最近更新");

    expect(html).toContain('data-testid="item-lots-info"');
    expect(html).toContain("2026-11-A");
    expect(html).toContain("剩余 2 件");
    expect(html).toContain("到期 2026-12-01");
    expect(html).toContain("山姆");

    expect(html).toContain('data-testid="item-location-info"');
    expect(html).toContain("书房 / 抽屉柜 / 第 1 层");

    expect(html).toContain('data-testid="item-info-history"');
    expect(html).toContain("历史内容");
  });

  it("缺失字段渲染「—」而不是隐藏行，也不出现「未填写」占位", () => {
    const empty = makeItemDTO({
      categoryPath: null,
      brand: null,
      manufacturer: null,
      modelName: null,
      barcode: null,
      color: null,
      material: null,
      dimensionsCm: null,
      specs: [],
      tags: [],
      lots: [],
      purchaseDate: null,
      purchasePriceCents: null,
      currency: null,
      warrantyUntil: null,
      expiresAt: null,
      attributes: {},
    });
    const html = renderSection(empty);

    // 信息完整性：分组与行固定，缺失值统一「—」，用户能区分「没填」与「没有这个字段」。
    expect(html).toContain('data-testid="item-core-info"');
    expect(html).toContain('data-testid="item-attributes"');
    expect(html).toContain("—");
    // 无规格时仍保留「规格」汇总行并显示「—」，空态不隐藏行。
    expect(html).toContain("规格");
    expect(html).not.toContain("未填写");

    // 无批次/位置/历史时不渲染空分组。
    expect(html).not.toContain('data-testid="item-lots-info"');
    expect(html).not.toContain('data-testid="item-location-info"');
    expect(html).not.toContain('data-testid="item-info-history"');
  });

  it("旧响应缺少 manufacturer/modelName 时按缺失值处理，不出现 undefined/null", () => {
    const legacy = makeItemDTO({ brand: null, manufacturer: undefined, modelName: undefined });
    const html = renderSection(legacy);

    // 行仍然存在（信息完整性），值降级为「—」；不把接口缺字段泄漏成实现语言。
    expect(html).toContain("厂家");
    expect(html).toContain("型号");
    expect(html).toContain("—");
    expect(html).not.toContain("undefined");
    expect(html).not.toContain("null");
  });
});
