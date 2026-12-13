/**
 * 物品状态切换的视图模型与边界。
 *
 * 权威依据：`domain-model.md` 物品状态机、`ui-contract-matrix.md` 物品状态行、
 * 共享 `ITEM_TRANSITIONS`。服务端 `PATCH /items/:id {status}` 只接受
 * stored/lost/discarded/donated/wishlist；`lent` 只能由借还流程写入。
 *
 * 约束：
 * - 只提供迁移表允许的边，且过滤掉 `lent`（首版不渲染借还入口，避免绕过借出记录）；
 * - 丢弃/捐出是终态，不做「撤销」入口；丢失保留位置，找回后可回到已归位；
 * - 危险迁移（遗失/丢弃/捐出）必须二次确认，文案说明后果；
 * - 本模块纯函数，页面/组件只消费结果，便于在无浏览器环境验证迁移边界。
 */
import type { ItemDTO, ItemStatus } from "@guiwei/shared";
import { ITEM_TRANSITIONS, nextStates } from "@guiwei/shared";

import { isAppError } from "../../data/http/app-error";
import { ITEM_STATUS_LABELS } from "./model";

/** 可通过物品 PATCH 写入的状态（`lent` 由借还接口独占）。 */
export const WRITABLE_ITEM_STATUSES = ["stored", "lost", "discarded", "donated", "wishlist"] as const;

/** 可写物品状态。 */
export type WritableItemStatus = (typeof WRITABLE_ITEM_STATUSES)[number];

/** 状态说明：用于选项副文案。 */
const STATUS_CAPTIONS: Readonly<Record<ItemStatus, string>> = {
  stored: "恢复正常使用状态；具体位置仍由归位/移动操作决定",
  lent: "借出中；首版不提供借还入口",
  lost: "暂时找不到；位置记录保留，找回后可改回在库",
  discarded: "已丢弃是终态，记录与照片仍保留",
  donated: "已捐出是终态，记录与照片仍保留",
  wishlist: "想买的东西；购入后可改为在库",
};

/** 是否可写状态。 */
export function isWritableItemStatus(status: ItemStatus): status is WritableItemStatus {
  return (WRITABLE_ITEM_STATUSES as readonly string[]).includes(status);
}

/** 状态中文名；未知值原样返回。 */
export function itemStatusLabel(status: ItemStatus | string): string {
  return ITEM_STATUS_LABELS[status] ?? String(status);
}

/** 状态说明。 */
export function itemStatusCaption(status: ItemStatus): string {
  return STATUS_CAPTIONS[status];
}

/**
 * 当前状态允许的下一步（只含 PATCH 可写状态）。
 *
 * `lent` 返回空：借出/归还由借还流程管理，物品 PATCH 不应被当作归还入口。
 * `discarded`/`donated` 在共享迁移表中是终态，自然返回空。
 */
export function itemStatusOptions(current: ItemStatus): WritableItemStatus[] {
  if (current === "lent") return [];
  return nextStates(ITEM_TRANSITIONS, current).filter(isWritableItemStatus);
}

/** 危险迁移需要二次确认（与 UI 契约矩阵一致：lost/discarded；donated 同为终态也确认）。 */
export function statusChangeNeedsConfirm(target: WritableItemStatus): boolean {
  return target === "lost" || target === "discarded" || target === "donated";
}

/** 危险迁移的确认文案。 */
export function statusConfirmText(target: WritableItemStatus): string {
  switch (target) {
    case "lost":
      return "标记为遗失后位置记录仍保留；找回后可再改回「在库」。确认标记为遗失？";
    case "discarded":
      return "「已丢弃」是终态，之后不能再改状态；记录、照片与历史仍会保留。确认丢弃？";
    case "donated":
      return "「已捐出」是终态，之后不能再改状态；记录、照片与历史仍会保留。确认捐出？";
    default:
      return "确认更改状态？";
  }
}

/**
 * 状态入口不可用的原因；可用时返回 null。
 *
 * 入口始终可见，只禁用并解释（权限/离线/回收站/借出/终态都不隐藏）。
 */
export function itemStatusReason(
  item: Pick<ItemDTO, "status" | "deletedAt">,
  canWrite: boolean,
  online: boolean,
): string | null {
  if (item.deletedAt) return "物品在回收站，先恢复后再改状态";
  if (!online) return "当前离线，状态变更需要联网；恢复网络后再试";
  if (!canWrite) return "你是只读成员，不能更改物品状态";
  if (item.status === "lent") return "借出中：借还入口首版不提供，状态暂不可改";
  if (itemStatusOptions(item.status).length === 0) {
    return `「${itemStatusLabel(item.status)}」是终态，不能再更改状态`;
  }
  return null;
}

/** 状态写失败的可读文案；409 明确说明已重新加载。 */
export function describeItemStatusError(error: unknown): string {
  if (!isAppError(error)) return "状态没有更新，请重试。";
  if (error.status === 403) return "当前成员没有更改物品状态的权限。";
  if (error.status === 404) return "这件物品已经不存在，请回到列表刷新后再试。";
  if (error.status === 409) return "家人刚修改过这件物品，已重新加载最新状态；请确认后再改。";
  if (error.status === 428) return "页面版本过旧，请刷新后再改状态。";
  if (error.status === 422) return error.fieldErrors?.[0]?.message ?? "这个状态变更没有通过校验，请重试。";
  if (error.status === 429) return "操作太频繁，请稍等片刻再试。";
  if (error.isNetworkError) return "网络连接失败，状态没有更新；恢复网络后再试。";
  return error.title || "状态没有更新，请重试。";
}
