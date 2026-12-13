import type { Item, StockAction, StockLog } from "../data/model";

/**
 * 库存变更的纯处理器：三端（手机 / 平板 / PC 管理台）与任何未来入口
 * 都通过这组函数产生新的 Item，而不是各自复制扣减/补货逻辑。
 *
 * 约定：
 * - 返回 null 表示没有可执行的变更（无库存语义、数量为 0、已到边界）；
 * - 不修改入参，返回新的 Item 与一条待落库的流水；
 * - quantity 始终与 inventory.remaining 同步，3D/集合视图无需额外分支。
 */
export interface StockChange {
  item: Item;
  log: StockLog;
  /** 实际发生变化的数量（取用/补货为正，盘点为差值） */
  amount: number;
}

function makeLog(
  action: StockAction,
  amount: number,
  meta: { at: string; by?: string; note?: string },
): StockLog {
  return {
    id: `log-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
    at: meta.at,
    action,
    amount,
    note: meta.note,
    by: meta.by,
  };
}

export function nowStamp(): string {
  return new Date().toISOString().slice(0, 16).replace("T", " ");
}

export function takeFromStock(
  item: Item,
  requested: number,
  meta: { at?: string; by?: string; note?: string } = {},
): StockChange | null {
  if (!item.inventory) return null;
  const take = Math.min(item.inventory.remaining, Math.max(0, Math.floor(requested)));
  if (take <= 0) return null;
  const remaining = item.inventory.remaining - take;
  const at = meta.at ?? nowStamp();
  return {
    item: {
      ...item,
      quantity: remaining,
      lastUsed: "刚刚",
      inventory: { ...item.inventory, remaining },
      logs: [makeLog("out", take, { ...meta, at }), ...(item.logs ?? [])],
    },
    log: makeLog("out", take, { ...meta, at }),
    amount: take,
  };
}

export function restockStock(
  item: Item,
  requested: number,
  meta: { at?: string; by?: string; note?: string } = {},
): StockChange | null {
  if (!item.inventory) return null;
  const add = Math.max(0, Math.floor(requested));
  if (add <= 0) return null;
  const remaining = item.inventory.remaining + add;
  const total = Math.max(item.inventory.total + add, remaining);
  const at = meta.at ?? nowStamp();
  return {
    item: {
      ...item,
      quantity: remaining,
      inventory: { ...item.inventory, total, remaining },
      logs: [makeLog("in", add, { ...meta, at }), ...(item.logs ?? [])],
    },
    log: makeLog("in", add, { ...meta, at }),
    amount: add,
  };
}

export function adjustStockTo(
  item: Item,
  remainingValue: number,
  meta: { at?: string; by?: string; note?: string } = {},
): StockChange | null {
  if (!item.inventory) return null;
  const remaining = Math.max(0, Math.floor(remainingValue));
  const delta = remaining - item.inventory.remaining;
  if (delta === 0) return null;
  const total = Math.max(item.inventory.total, remaining);
  const at = meta.at ?? nowStamp();
  return {
    item: {
      ...item,
      quantity: remaining,
      inventory: { ...item.inventory, total, remaining },
      logs: [makeLog("adjust", delta, { ...meta, at }), ...(item.logs ?? [])],
    },
    log: makeLog("adjust", delta, { ...meta, at }),
    amount: delta,
  };
}
