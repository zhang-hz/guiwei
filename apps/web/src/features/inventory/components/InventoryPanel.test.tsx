// @vitest-environment jsdom
/// <reference types="node" />
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { QueryClientProvider } from "@tanstack/react-query";
import { ItemDTO } from "@guiwei/shared";
import type { ItemDTO as ItemDTOType } from "@guiwei/shared";

import { createMemoryDataSource } from "../../../data/datasource/memory-datasource";
import { DataSourceProvider } from "../../../data/datasource/context";
import { createAppQueryClient } from "../../../data/query/query-client";
import { QK } from "../../../data/query/query-keys";
import { InventoryPanel } from "./InventoryPanel";

const INVENTORY_CSS = readFileSync(resolve(import.meta.dirname, "../inventory.css"), "utf8");
const INVENTORY_MODULE_CSS = readFileSync(
  resolve(import.meta.dirname, "../../../components/screens/InventoryPanel.module.css"),
  "utf8",
);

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

function panelTree(options: { canWrite?: boolean; online?: boolean; item?: ItemDTOType } = {}) {
  const item = options.item ?? makeItem();
  const client = createAppQueryClient({ persistence: false });
  if (item.inventory) {
    client.setQueryData(QK.items.inventory(item.id), { inventory: item.inventory });
  }
  client.setQueryData(QK.items.lots(item.id), { lots: item.lots });
  const dataSource = createMemoryDataSource({
    inventory: {
      get: async () => ({ data: { inventory: item.inventory! }, etag: null, notModified: false }),
      listLogs: async () => ({
        data: { items: [], nextCursor: null, hasMore: false },
        etag: null,
        notModified: false,
      }),
    },
    lots: {
      list: async () => ({ data: { lots: item.lots }, etag: null, notModified: false }),
      fefoSuggestion: async () => ({
        data: { suggestions: [] },
        etag: null,
        notModified: false,
      }),
    },
  });
  return (
    <QueryClientProvider client={client}>
      <DataSourceProvider dataSource={dataSource}>
        <InventoryPanel item={item} canWrite={options.canWrite ?? true} online={options.online ?? true} />
      </DataSourceProvider>
    </QueryClientProvider>
  );
}

function renderPanel(options: { canWrite?: boolean; online?: boolean; item?: ItemDTOType } = {}) {
  return renderToStaticMarkup(panelTree(options));
}

function mountPanel(options: { canWrite?: boolean; online?: boolean; item?: ItemDTOType } = {}) {
  return render(panelTree(options));
}

beforeEach(() => {
  document.body.innerHTML = '<div class="app"></div>';
});

afterEach(() => {
  cleanup();
  document.body.innerHTML = "";
});

/** 断言字段使用共享 FormField 结构、位于 Stack 节奏内，且不存在手写字段行。 */
function expectSheetForm(control: HTMLElement, submitTestId: string) {
  const field = control.closest(".form-field");
  const label = field?.querySelector(".form-field__label");
  const form = field?.parentElement;

  expect(field).not.toBeNull();
  expect(label?.tagName).toBe("LABEL");
  expect(label?.getAttribute("for")).toBe(control.id);
  expect(field?.querySelector(".form-field__control")?.contains(control)).toBe(true);
  expect(form?.getAttribute("data-gap")).toBe("group");
  expect(document.querySelector(`[data-testid="${submitTestId}"]`)).not.toBeNull();
  expect(document.querySelector(".inv-sheet-form")).toBeNull();
  expect(document.querySelector(".form-row")).toBeNull();
}

/** 断言原生输入的单位后缀在 `.field-affix` 框内、经 `aria-describedby` 关联。 */
function expectInBoxUnit(input: HTMLElement, unit: string, suffixId: string) {
  const shell = input.closest(".field-affix");

  expect(shell).not.toBeNull();
  expect(input.className).toBe("field-affix__input");
  expect(shell?.querySelectorAll("input")).toHaveLength(1);
  expect(shell?.querySelector(".field-affix__suffix")?.textContent).toBe(unit);
  expect(shell?.querySelector(".field-affix__suffix")?.id).toBe(suffixId);
  expect(input.getAttribute("aria-describedby")).toBe(suffixId);
  expect(document.getElementById(suffixId)?.textContent).toBe(unit);
}

describe("库存操作面板渲染", () => {
  it("展示剩余、阈值、低库存提示与批次状态", () => {
    const html = renderPanel();
    expect(html).toContain('data-testid="inventory-panel"');
    expect(html).toContain('data-testid="inventory-overview"');
    expect(html).toContain("该补货了");
    expect(html).toContain("低于 4 袋");
    expect(html).toContain("2026-11-A");
    expect(html).toContain("未标注批次");
    expect(html).toContain("无到期日");
    expect(html).toContain("2 个批次");
    expect(html).toContain('data-testid="inventory-action-take"');
    expect(html).toContain('data-testid="inventory-action-restock"');
    expect(html).not.toContain('data-testid="inventory-action-adjust"');
    expect(html).not.toContain('data-testid="inventory-action-threshold"');
    expect(html).not.toContain('data-testid="inventory-feedback"');
  });

  it("低库存卡只保留可行动徽标，不重复通用存量档位", () => {
    const html = renderPanel();
    expect(html).toContain('data-low="1"');
    expect(html).toContain("is-low");
    expect(html).toContain("该补货了");
    expect(html).not.toContain("低库存");
    expect(html).not.toContain("inv-level");
    expect(html).not.toContain("库存充足");
    expect(html).not.toContain("已用完");
  });

  it("非低库存卡不挂低库存状态，不显示该补货了", () => {
    const base = makeItem();
    const html = renderPanel({
      item: makeItem({ inventory: { ...base.inventory!, low: false } }),
    });
    expect(html).toContain('data-low="0"');
    expect(html).not.toContain("is-low");
    expect(html).not.toContain("该补货了");
  });

  it("卡片只保留取用/补货两个常规动作，走共享 Button sm", () => {
    mountPanel();
    const expected = [
      ["inventory-action-take", "primary", "取用"],
      ["inventory-action-restock", "tint", "补货"],
    ] as const;
    for (const [testId, variant, label] of expected) {
      const button = screen.getByRole("button", { name: label });
      expect(button.getAttribute("data-testid")).toBe(testId);
      expect(button.getAttribute("data-variant")).toBe(variant);
      expect(button.getAttribute("data-size")).toBe("sm");
      expect(button.className).toContain("btn");
    }
    expect(screen.getAllByTestId(/^inventory-action-/)).toHaveLength(2);
    expect(screen.queryByTestId("inventory-action-adjust")).toBeNull();
    expect(screen.queryByTestId("inventory-action-threshold")).toBeNull();
    expect(screen.queryByRole("button", { name: "盘点" })).toBeNull();
    expect(screen.queryByRole("button", { name: "阈值" })).toBeNull();
  });

  it("viewer 禁用操作并解释", () => {
    mountPanel({ canWrite: false });
    expect(screen.getByTestId("inventory-permission-notice").textContent).toContain("只读成员");
    for (const testId of ["inventory-action-take", "inventory-action-restock"]) {
      expect((screen.getByTestId(testId) as HTMLButtonElement).disabled).toBe(true);
    }
  });

  it("离线禁用操作并解释", () => {
    mountPanel({ online: false });
    expect(screen.getByTestId("inventory-offline-notice").textContent).toContain("需要联网");
    for (const testId of ["inventory-action-take", "inventory-action-restock"]) {
      expect((screen.getByTestId(testId) as HTMLButtonElement).disabled).toBe(true);
    }
  });

  it("非库存型物品不渲染库存面板", () => {
    const html = renderPanel({ item: makeItem({ inventory: null, lots: [] }) });
    expect(html).toBe("");
  });
});

describe("库存操作面板单位槽位", () => {
  it("取用数量单位在输入框内，范围约束保持不变", async () => {
    mountPanel();
    fireEvent.click(screen.getByTestId("inventory-action-take"));
    const input = (await screen.findByTestId("inventory-take-amount")) as HTMLInputElement;

    expectInBoxUnit(input, "袋", "inventory-take-amount-unit");
    expectSheetForm(input, "inventory-take-submit");
    expect(input.min).toBe("1");
    expect(input.max).toBe("3");
    const note = screen.getByLabelText("备注（可选）") as HTMLInputElement;
    expect(note.id).toBe("inventory-take-note");
    expect(note.maxLength).toBe(500);
  });

  it("补货数量单位在输入框内", async () => {
    mountPanel();
    fireEvent.click(screen.getByTestId("inventory-action-restock"));
    const input = await screen.findByTestId("inventory-restock-amount");

    expectInBoxUnit(input, "袋", "inventory-restock-amount-unit");
    expectSheetForm(input, "inventory-restock-submit");
    const note = screen.getByLabelText("备注（可选）") as HTMLInputElement;
    expect(note.id).toBe("inventory-restock-note");
    expect(note.maxLength).toBe(500);
  });
});

describe("库存 Sheet 表单布局契约", () => {
  it("不再声明 96px 标签列或 --field-inline-w 字段宽度", () => {
    expect(INVENTORY_CSS).not.toContain("96px");
    expect(INVENTORY_CSS).not.toContain("--field-inline-w");
    expect(INVENTORY_CSS).not.toContain(".inv-sheet-form");
    expect(INVENTORY_CSS).not.toContain(".form-row");
    expect(INVENTORY_MODULE_CSS).not.toContain("96px");
    expect(INVENTORY_MODULE_CSS).not.toContain(".inv-sheet-form");
  });
});
