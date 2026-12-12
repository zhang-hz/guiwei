import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClientProvider } from "@tanstack/react-query";
import { ItemDTO } from "@guiwei/shared";
import type { ItemDTO as ItemDTOType } from "@guiwei/shared";

import { createMemoryDataSource } from "../../../data/datasource/memory-datasource";
import { DataSourceProvider } from "../../../data/datasource/context";
import { createAppQueryClient } from "../../../data/query/query-client";
import { QK } from "../../../data/query/query-keys";
import { InventoryPanel } from "./InventoryPanel";

/** 物品夹具：带两个批次，覆盖到期/无批次。 */
function makeItem(overrides: Partial<ItemDTOType> = {}): ItemDTOType {
  return ItemDTO.parse({
    id: "item-1",
    cabinetId: null,
    roomId: null,
    cellKey: null,
    containerId: null,
    name: "咖啡豆",
    description: null,
    categoryId: null,
    categoryPath: null,
    tags: [],
    quantity: 3,
    unit: "袋",
    status: "stored",
    brand: null,
    barcode: null,
    color: null,
    material: null,
    dimensionsCm: null,
    attributes: {},
    packaging: null,
    specs: [],
    purchaseDate: null,
    purchasePriceCents: null,
    currency: null,
    warrantyUntil: null,
    expiresAt: null,
    model: null,
    photos: [],
    isFavorite: false,
    inventory: {
      itemId: "item-1",
      total: 10,
      remaining: 3,
      unit: "袋",
      lowThreshold: null,
      effectiveThreshold: 4,
      low: true,
      version: 7,
      updatedAt: "2026-01-01T00:00:00Z",
    },
    lots: [
      {
        id: "lot-1",
        batchNo: "2026-11-A",
        expiresAt: "2026-11-12",
        quantity: 2,
        note: null,
        version: 1,
        createdAt: "2026-01-01T00:00:00Z",
        updatedAt: "2026-01-01T00:00:00Z",
      },
      {
        id: "lot-2",
        batchNo: null,
        expiresAt: null,
        quantity: 1,
        note: null,
        version: 1,
        createdAt: "2026-01-01T00:00:00Z",
        updatedAt: "2026-01-01T00:00:00Z",
      },
    ],
    lastUsedAt: null,
    lastMovedAt: null,
    splitFromItemId: null,
    deletedAt: null,
    purgeAt: null,
    deletedBy: null,
    version: 4,
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:00:00Z",
    ...overrides,
  });
}

function renderPanel(options: { canWrite?: boolean; online?: boolean; item?: ItemDTOType } = {}) {
  const item = options.item ?? makeItem();
  const client = createAppQueryClient({ persistence: false });
  if (item.inventory) {
    client.setQueryData(QK.items.inventory(item.id), { inventory: item.inventory });
  }
  client.setQueryData(QK.items.lots(item.id), { lots: item.lots });
  const dataSource = createMemoryDataSource({});
  return renderToStaticMarkup(
    <QueryClientProvider client={client}>
      <DataSourceProvider dataSource={dataSource}>
        <InventoryPanel item={item} canWrite={options.canWrite ?? true} online={options.online ?? true} />
      </DataSourceProvider>
    </QueryClientProvider>,
  );
}

describe("库存操作面板渲染", () => {
  it("展示剩余、阈值、低库存提示与批次状态", () => {
    const html = renderPanel();
    expect(html).toContain('data-testid="inventory-panel"');
    expect(html).toContain('data-testid="inventory-overview"');
    expect(html).toContain("低库存");
    expect(html).toContain("低于 4 袋");
    expect(html).toContain("2026-11-A");
    expect(html).toContain("未标注批次");
    expect(html).toContain("无到期日");
    expect(html).toContain("2 个批次");
    expect(html).toContain('data-testid="inventory-action-take"');
    expect(html).toContain('data-testid="inventory-action-restock"');
    expect(html).toContain('data-testid="inventory-action-adjust"');
    expect(html).toContain('data-testid="inventory-action-threshold"');
    expect(html).not.toContain('data-testid="inventory-feedback"');
  });

  it("viewer 禁用操作并解释", () => {
    const html = renderPanel({ canWrite: false });
    expect(html).toContain('data-testid="inventory-permission-notice"');
    expect(html).toContain("只读成员");
    expect(html).toMatch(/inventory-btn[^>]*disabled=""[^>]*data-testid="inventory-action-take"/);
  });

  it("离线禁用操作并解释", () => {
    const html = renderPanel({ online: false });
    expect(html).toContain('data-testid="inventory-offline-notice"');
    expect(html).toContain("需要联网");
    expect(html).toMatch(/inventory-btn[^>]*disabled=""[^>]*data-testid="inventory-action-restock"/);
  });

  it("非库存型物品不渲染库存面板", () => {
    const html = renderPanel({ item: makeItem({ inventory: null, lots: [] }) });
    expect(html).toBe("");
  });
});
