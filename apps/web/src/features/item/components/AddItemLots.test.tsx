// @vitest-environment jsdom
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { CreateItemRequest } from "@guiwei/shared";

import {
  createAddItemDraft,
  createLotDraft,
  toCreateItemRequest,
  validateAddItemDraft,
  type AddItemFieldErrors,
  type AddItemLotDraft,
} from "../add-model";
import { AddItemLots, EditItemLots } from "./AddItemLots";

afterEach(() => {
  cleanup();
});

/** 测试批次夹具：默认空白批次行。 */
function lotDraft(overrides: Partial<AddItemLotDraft> = {}): AddItemLotDraft {
  return { ...createLotDraft(1), ...overrides };
}

/**
 * 受控批次区 + 保存动作：模拟屏幕层持有草稿并在保存时校验、组装请求，
 * 覆盖增删、行内校验与提交 payload 的完整链路。
 */
function LotsHarness({
  initialQuantity = 1,
  initialLots,
  initialTrackInventory = true,
  unit,
  disabled = false,
  onPayload,
}: {
  initialQuantity?: number;
  initialLots?: AddItemLotDraft[];
  initialTrackInventory?: boolean;
  unit?: string;
  disabled?: boolean;
  onPayload?: (request: CreateItemRequest) => void;
}) {
  const [draft, setDraft] = useState(() =>
    createAddItemDraft({
      name: "咖啡豆",
      quantity: initialQuantity,
      trackInventory: initialTrackInventory,
      ...(initialLots ? { lots: initialLots } : {}),
    }),
  );
  const [errors, setErrors] = useState<AddItemFieldErrors>({});

  return (
    <div>
      <AddItemLots
        lots={draft.lots}
        quantity={draft.quantity}
        unit={unit}
        fieldErrors={errors}
        trackInventory={draft.trackInventory}
        disabled={disabled}
        onChange={(lots) => {
          setErrors({});
          setDraft((current) => ({ ...current, lots }));
        }}
        onTrackInventoryChange={(trackInventory) =>
          setDraft((current) => ({ ...current, trackInventory }))
        }
      />
      <button
        type="button"
        data-testid="harness-save"
        onClick={() => {
          const validation = validateAddItemDraft(draft);
          setErrors(validation);
          if (Object.keys(validation).length === 0) onPayload?.(toCreateItemRequest(draft));
        }}
      >
        保存
      </button>
    </div>
  );
}

describe("新建批次区", () => {
  it("默认一条批次行，最后一行不可删除，可继续添加与删除", () => {
    render(<LotsHarness initialQuantity={3} />);

    expect(screen.getByTestId("add-lots")).toBeTruthy();
    expect(screen.getByTestId("add-lots-total").textContent).toContain("批次合计 3 / 物品数量 3");
    expect(screen.getByTestId("add-lot-0")).toBeTruthy();
    expect((screen.getByTestId("add-lot-remove-0") as HTMLButtonElement).disabled).toBe(true);
    const quantity = screen.getByTestId("add-lot-quantity-0");
    const shell = quantity.closest(".field-affix");
    expect(shell?.querySelector(".field-affix__suffix")?.textContent).toBe("件");

    fireEvent.click(screen.getByTestId("add-lots-add"));
    expect(screen.getByTestId("add-lot-1")).toBeTruthy();
    expect((screen.getByTestId("add-lot-remove-0") as HTMLButtonElement).disabled).toBe(false);

    fireEvent.click(screen.getByTestId("add-lot-remove-1"));
    expect(screen.queryByTestId("add-lot-1")).toBeNull();
  });

  it("离线时禁用输入并说明原因", () => {
    render(<LotsHarness initialQuantity={2} disabled />);

    expect(screen.getByTestId("add-lots-offline").textContent).toContain("当前离线");
    expect((screen.getByTestId("add-lot-batch-no-0") as HTMLInputElement).disabled).toBe(true);
    expect((screen.getByTestId("add-lot-quantity-0") as HTMLInputElement).disabled).toBe(true);
    expect((screen.getByTestId("add-lot-expires-at-0") as HTMLInputElement).disabled).toBe(true);
    expect((screen.getByTestId("add-lots-add") as HTMLButtonElement).disabled).toBe(true);
  });

  it("数量单位放在输入框内，testid 保持在真实输入上且单位可被读屏关联", () => {
    render(<LotsHarness initialQuantity={2} unit="袋" />);

    const input = screen.getByTestId("add-lot-quantity-0") as HTMLInputElement;
    const shell = input.closest(".field-affix");

    expect(shell).not.toBeNull();
    expect(input.className).toBe("field-affix__input");
    expect(shell?.querySelectorAll(".field-affix__suffix")).toHaveLength(1);
    expect(shell?.querySelector(".field-affix__suffix")?.textContent).toBe("袋");
    expect(input.getAttribute("aria-describedby")).toBe("add-lot-quantity-0-unit");
    expect(document.getElementById("add-lot-quantity-0-unit")?.textContent).toBe("袋");
  });

  it("批次合计不等于物品数量时内联报错，修正后按契约提交批次与初始库存", () => {
    const onPayload = vi.fn();
    render(
      <LotsHarness
        initialQuantity={3}
        initialLots={[lotDraft({ batchNo: "2026-11-A", quantity: "1" })]}
        onPayload={onPayload}
      />,
    );

    fireEvent.click(screen.getByTestId("harness-save"));
    expect(onPayload).not.toHaveBeenCalled();
    expect(screen.getByTestId("add-lots-error").textContent).toContain(
      "批次合计 1，与物品数量 3 不一致",
    );

    fireEvent.change(screen.getByTestId("add-lot-quantity-0"), { target: { value: "3" } });
    fireEvent.click(screen.getByTestId("harness-save"));

    expect(onPayload).toHaveBeenCalledTimes(1);
    const request = onPayload.mock.calls[0]?.[0] as CreateItemRequest;
    expect(request.lots).toEqual([
      { batchNo: "2026-11-A", expiresAt: null, quantity: 3, note: null },
    ]);
    expect(request.inventory).toEqual({ total: 3, unit: "件" });
  });

  it("可关闭库存记录：批次仍提交，但不生成库存", () => {
    const onPayload = vi.fn();
    render(
      <LotsHarness
        initialQuantity={2}
        initialLots={[lotDraft({ batchNo: "A", quantity: "2" })]}
        onPayload={onPayload}
      />,
    );

    fireEvent.click(screen.getByTestId("harness-save"));
    const requests = onPayload.mock.calls.map((call) => call[0] as CreateItemRequest);
    expect(requests[0]?.inventory).toEqual({
      total: 2,
      unit: "件",
    });

    fireEvent.click(screen.getByTestId("add-lots-track-inventory"));
    expect(screen.getByTestId("add-lots-hint").textContent).toContain("只作信息记录");

    fireEvent.click(screen.getByTestId("harness-save"));
    const secondRequest = onPayload.mock.calls[1]?.[0] as CreateItemRequest | undefined;
    expect(secondRequest?.lots).toHaveLength(1);
    expect(secondRequest?.inventory).toBeUndefined();
  });

  it("重复批次号与非法到期日按行内联提示", () => {
    render(
      <LotsHarness
        initialQuantity={2}
        initialLots={[
          lotDraft({ key: "lot-1", batchNo: "A", expiresAt: "2026-02-30", quantity: "1" }),
          lotDraft({ key: "lot-2", batchNo: "a", expiresAt: "2026/01/01", quantity: "1" }),
        ]}
      />,
    );

    fireEvent.click(screen.getByTestId("harness-save"));

    expect(screen.getByTestId("add-lot-error-expires-at-0").textContent).toContain("有效日期");
    expect(screen.getByTestId("add-lot-error-expires-at-1").textContent).toContain("YYYY-MM-DD");
    expect(screen.getByTestId("add-lot-error-batch-no-1").textContent).toContain("重复");
  });

  it("未登记批次时不提交批次与库存", () => {
    const onPayload = vi.fn();
    render(<LotsHarness initialQuantity={2} onPayload={onPayload} />);

    fireEvent.click(screen.getByTestId("harness-save"));

    expect(onPayload).toHaveBeenCalledTimes(1);
    const request = onPayload.mock.calls[0]?.[0] as CreateItemRequest;
    expect(request.lots).toEqual([]);
    expect(request.inventory).toBeUndefined();
  });
});

describe("编辑批次只读区", () => {
  it("展示已有批次与「详情页调整」提示，不提供编辑输入", () => {
    const { container } = render(
      <EditItemLots
        unit="袋"
        lots={[
          {
            id: "lot-1",
            batchNo: "2026-11-A",
            expiresAt: "2026-12-01",
            quantity: 2,
            note: "临期先用",
            version: 1,
            createdAt: "2026-01-01T00:00:00Z",
            updatedAt: "2026-01-01T00:00:00Z",
          },
        ]}
      />,
    );

    expect(screen.getByTestId("add-lots-readonly")).toBeTruthy();
    expect(screen.getByTestId("add-lots-readonly-row-0").textContent).toContain("2026-11-A");
    expect(screen.getByTestId("add-lots-readonly").textContent).toContain("合计 2 袋");
    expect(screen.getByTestId("add-lots-readonly-hint").textContent).toContain(
      "批次在详情页库存卡调整",
    );
    expect(container.querySelector("input")).toBeNull();
  });
});
