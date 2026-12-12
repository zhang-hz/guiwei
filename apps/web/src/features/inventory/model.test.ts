import { describe, expect, it } from "vitest";
import type { InventoryDTO, LotDTO, StockMutationResponse } from "@guiwei/shared";

import { AppError } from "../../data/http/app-error";
import {
  adjustLotDraft,
  amountError,
  describeStockError,
  fefoLines,
  flattenStockLogs,
  lotsTotal,
  lotStatus,
  lotStatusLabel,
  lotTitle,
  remainingError,
  stockActionLabel,
  stockLevel,
  stockLevelLabel,
  stockLogAmountText,
  stockLogMetaText,
  stockLogTimeText,
  stockLogTitle,
  stockPercent,
  stockSuccessText,
  thresholdDraftError,
  thresholdDraftValue,
  thresholdSourceText,
} from "./model";

const inventory: InventoryDTO = {
  itemId: "item-1",
  total: 10,
  remaining: 3,
  unit: "袋",
  lowThreshold: null,
  effectiveThreshold: 4,
  low: true,
  version: 7,
  updatedAt: "2026-01-01T00:00:00Z",
};

const lots: LotDTO[] = [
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
    expiresAt: "2026-11-20",
    quantity: 1,
    note: "开封",
    version: 1,
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:00:00Z",
  },
];

describe("库存概览", () => {
  it("零库存、低库存与充足三档", () => {
    expect(stockLevel({ remaining: 0, low: true })).toBe("out");
    expect(stockLevel({ remaining: 3, low: true })).toBe("low");
    expect(stockLevel({ remaining: 8, low: false })).toBe("ok");
    expect(stockLevelLabel({ remaining: 0, low: false })).toBe("已用完");
    expect(stockLevelLabel(inventory)).toBe("低库存");
  });

  it("百分比与阈值来源", () => {
    expect(stockPercent(inventory)).toBe(30);
    expect(stockPercent({ remaining: 1, total: 0 })).toBe(0);
    expect(thresholdSourceText(inventory)).toContain("家庭默认");
    expect(thresholdSourceText({ lowThreshold: 2, effectiveThreshold: 2 })).toContain("物品自定义");
  });
});

describe("数量校验", () => {
  it("取用/补货数量为整数且不超过上限", () => {
    expect(amountError("", { label: "取用数量" })).toContain("请填写");
    expect(amountError("0", { label: "取用数量" })).toContain("至少为 1");
    expect(amountError("1.5", { label: "取用数量" })).toContain("整数");
    expect(amountError("5", { label: "取用数量", max: 3 })).toContain("不能超过 3");
    expect(amountError("3", { label: "取用数量", max: 3 })).toBeNull();
  });

  it("盘点剩余量允许 0", () => {
    expect(remainingError("0")).toBeNull();
    expect(remainingError("abc")).toContain("整数");
    expect(remainingError("1000000")).toContain("不能超过");
  });
});

describe("批次状态", () => {
  it("按自然日区分过期、7 天内到期与正常", () => {
    const today = "2026-11-09";
    expect(lotStatus({ expiresAt: "2026-11-08" }, today)).toBe("expired");
    expect(lotStatus({ expiresAt: "2026-11-09" }, today)).toBe("expiring");
    expect(lotStatus({ expiresAt: "2026-11-12" }, today)).toBe("expiring");
    expect(lotStatus({ expiresAt: "2026-11-20" }, today)).toBe("ok");
    expect(lotStatus({ expiresAt: null }, today)).toBe("undated");
    expect(lotStatusLabel("expired")).toBe("已过期");
    expect(lotStatusLabel("expiring")).toContain("7 天");
  });

  it("批次合计与可读标题", () => {
    expect(lotsTotal(lots)).toBe(3);
    expect(lotTitle(lots[0]!)).toBe("2026-11-A");
    expect(lotTitle(lots[1]!)).toBe("未标注批次");
  });
});

describe("盘点批次明细", () => {
  it("按批次输入汇总为 remaining 并生成 lotCounts", () => {
    const draft = adjustLotDraft(lots, { "lot-1": "1", "lot-2": "0" });
    expect(draft.error).toBeNull();
    expect(draft.remaining).toBe(1);
    expect(draft.lotCounts).toEqual([
      { lotId: "lot-1", quantity: 1 },
      { lotId: "lot-2", quantity: 0 },
    ]);
  });

  it("非法批次数量返回可读错误", () => {
    expect(adjustLotDraft(lots, { "lot-1": "-1" }).error).toContain("不能为负");
    expect(adjustLotDraft(lots, { "lot-1": "x" }).error).toContain("整数");
  });

  it("阈值空串表示恢复派生值", () => {
    expect(thresholdDraftError("")).toBeNull();
    expect(thresholdDraftValue("")).toBeNull();
    expect(thresholdDraftError("2.5")).toContain("整数");
    expect(thresholdDraftValue("6")).toBe(6);
  });
});

describe("FEFO 建议文案", () => {
  it("只展示服务端建议，不补造批次", () => {
    const lines = fefoLines(
      {
        suggestions: [
          {
            lotId: "lot-1",
            batchNo: "2026-11-A",
            expiresAt: "2026-11-12",
            quantity: 2,
            amount: 2,
          },
        ],
      },
      "袋",
    );
    expect(lines[0]?.title).toBe("2026-11-A");
    expect(lines[0]?.text).toContain("到期 2026-11-12");
    expect(lines[0]?.text).toContain("取 2 袋");
    expect(fefoLines(undefined, "袋")).toEqual([]);
  });
});

describe("库存错误文案", () => {
  it("409 STOCK_INSUFFICIENT 带剩余与请求量，且提示未扣减", () => {
    const error = new AppError({
      code: "STOCK_INSUFFICIENT",
      status: 409,
      title: "库存不足",
      remaining: 2,
      requested: 5,
    });
    const feedback = describeStockError(error, "袋");
    expect(feedback.tone).toBe("error");
    expect(feedback.text).toContain("只剩 2 袋");
    expect(feedback.text).toContain("需要 5 袋");
    expect(feedback.text).toContain("数量没有变化");
    expect(feedback.conflict).toBe(true);
  });

  it("409 STOCK_CONFLICT 提示重新加载", () => {
    const error = new AppError({
      code: "STOCK_CONFLICT",
      status: 409,
      title: "库存版本已变化",
      currentVersion: 8,
    });
    const feedback = describeStockError(error);
    expect(feedback.tone).toBe("notice");
    expect(feedback.text).toContain("重新加载");
    expect(feedback.conflict).toBe(true);
  });

  it("403/422/断网给出可读原因", () => {
    expect(describeStockError(new AppError({ code: "FORBIDDEN", status: 403, title: "无权限" })).text).toContain("权限");
    const validation = new AppError({
      code: "VALIDATION_FAILED",
      status: 422,
      title: "校验失败",
      fieldErrors: [{ path: "note", message: "盘点原因不能为空" }],
    });
    expect(describeStockError(validation).text).toBe("盘点原因不能为空");
    const offline = new AppError({ code: "INTERNAL", status: 0, title: "网络连接失败" });
    expect(describeStockError(offline).text).toContain("网络不可用");
  });
});

describe("库存成功反馈", () => {
  const response = {
    inventory,
    lowStock: true,
    log: {
      id: "log-1",
      action: "out" as const,
      amount: -2,
      note: null,
      requestId: "req-1",
      byMember: null,
      at: "2026-01-01T00:00:00Z",
    },
  } satisfies Pick<StockMutationResponse, "inventory" | "lowStock" | "log">;

  it("取用/补货/盘点文案含数量与服务端口径", () => {
    expect(stockSuccessText("take", response, "袋")).toContain("已取用 2 袋");
    expect(stockSuccessText("take", response, "袋")).toContain("低于阈值 4 袋");
    expect(
      stockSuccessText(
        "restock",
        { ...response, log: { ...response.log, action: "in", amount: 5 } },
        "袋",
      ),
    ).toContain("已补货 5 袋");
    expect(stockSuccessText("adjust", response, "袋")).toContain("盘点完成");
  });
});

describe("库存流水展示", () => {
  it("动作名与带符号数量只按服务端流水展示", () => {
    expect(stockActionLabel("in")).toBe("补货入库");
    expect(stockActionLabel("out")).toBe("取用出库");
    expect(stockActionLabel("adjust")).toBe("盘点调整");
    expect(stockActionLabel("move")).toBe("move");
    expect(stockLogAmountText({ amount: -2 }, "件")).toBe("-2 件");
    expect(stockLogAmountText({ amount: 5 }, "件")).toBe("+5 件");
    expect(stockLogTitle({ action: "out", amount: -2 }, "件")).toBe("取用出库 · -2 件");
  });

  it("成员/备注可空，多页扁平化保持服务端顺序", () => {
    const entry = {
      id: "log-1",
      action: "out" as const,
      amount: -1,
      note: "取用",
      requestId: "req-1",
      byMember: { id: "m1", displayName: "林先生" },
      at: "2026-01-01T00:00:00Z",
    };
    expect(stockLogMetaText(entry)).toBe("林先生 · 取用");
    expect(stockLogMetaText({ ...entry, byMember: null, note: null })).toBe("");
    expect(flattenStockLogs([{ items: [entry] }, { items: [{ ...entry, id: "log-2" }] }]).map((log) => log.id)).toEqual([
      "log-1",
      "log-2",
    ]);
    // 统一时间契约：非法时间显示「时间未知」，不再回显原始字符串。
    expect(stockLogTimeText("不是时间")).toBe("时间未知");
  });
});
