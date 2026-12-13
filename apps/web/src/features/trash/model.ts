/**
 * 回收站视图模型（纯函数）。
 *
 * 职责：保留期/剩余天数、到期隐藏、原位置文案、tab 空态与写失败文案。
 * 权威依据：`05-system-flows.md` §6、`frontend.md` §11.3。
 *
 * 降级说明：物品 DTO 带 `purgeAt`（服务端计划清理时间）；柜子/收纳盒 DTO 只有
 * `deletedAt`，按同一 30 天保留期在前端推导到期时刻。服务端（task-107）过滤到期项后，
 * 前端的到期隐藏自然收敛为防御性处理，不改变展示口径。
 */
import type {
  CabinetDTO,
  ContainerDTO,
  ItemSummaryDTO,
  LocationTreeResponse,
} from "@guiwei/shared";

import { isAppError } from "../../data/http/app-error";
import { formatDay } from "../item/model";

/** 回收站保留期（天）：与共享/后端策略一致，用于补齐缺失的 `purgeAt`。 */
export const TRASH_RETENTION_DAYS = 30;

const DAY_MS = 24 * 60 * 60 * 1000;

/** 回收站页签。 */
export type TrashTab = "items" | "cabinets" | "containers";

/** 页签定义（顺序即页面展示顺序）。 */
export const TRASH_TABS: readonly { id: TrashTab; label: string }[] = [
  { id: "items", label: "物品" },
  { id: "cabinets", label: "柜子" },
  { id: "containers", label: "收纳盒" },
];

/** 解析 URL 中的 tab；未知值回退到物品页签。 */
export function parseTrashTab(value: string | null): TrashTab {
  return value === "cabinets" || value === "containers" ? value : "items";
}

/** 回收站时间信息。 */
export interface TrashRetention {
  /** 到期时刻（ISO）；无法计算为 null。 */
  deadline: string | null;
  /** 剩余天数；无法计算为 null，已到期为 0。 */
  daysLeft: number | null;
  /** 是否已到期（不可恢复，等待服务端清理）。 */
  expired: boolean;
  /** 剩余 ≤7 天（行内文案转警示色）。 */
  warning: boolean;
}

/** 计算回收站保留期；`purgeAt` 优先，缺失时按 `deletedAt + 30 天` 推导。 */
export function trashRetention(
  deletedAt: string | null | undefined,
  purgeAt: string | null | undefined,
  now: Date,
): TrashRetention {
  const deadline = resolveDeadline(deletedAt, purgeAt);
  if (!deadline) return { deadline: null, daysLeft: null, expired: false, warning: false };
  const remainingMs = deadline.getTime() - now.getTime();
  const daysLeft = Math.max(0, Math.ceil(remainingMs / DAY_MS));
  const expired = remainingMs <= 0;
  return {
    deadline: deadline.toISOString(),
    daysLeft,
    expired,
    warning: !expired && daysLeft <= 7,
  };
}

/** 解析到期时刻：优先服务端 `purgeAt`，否则 `deletedAt + 保留期`。 */
function resolveDeadline(
  deletedAt: string | null | undefined,
  purgeAt: string | null | undefined,
): Date | null {
  const explicit = purgeAt ? new Date(purgeAt) : null;
  if (explicit && !Number.isNaN(explicit.getTime())) return explicit;
  if (!deletedAt) return null;
  const deleted = new Date(deletedAt);
  if (Number.isNaN(deleted.getTime())) return null;
  return new Date(deleted.getTime() + TRASH_RETENTION_DAYS * DAY_MS);
}

/** 行内剩余天数文案；已到期返回「已到期」。 */
export function trashDaysText(retention: TrashRetention): string | null {
  if (retention.daysLeft === null) return null;
  if (retention.expired) return "已到期";
  return `剩余 ${retention.daysLeft} 天`;
}

/** 到期策略说明（与剩余天数分开呈现，避免把「到期后自动清理」误读为剩余时间）。 */
export function trashExpiryText(retention: TrashRetention): string {
  if (retention.expired) return "已不可恢复，等待自动清理";
  return "到期后自动清理";
}

/** 删除时间 + 到期说明的可读一行；删除时间不可用时不伪造。 */
export function trashTimingText(retention: TrashRetention, deletedAt: string | null): string {
  const deleted = deletedAt ? `删除于 ${formatDay(deletedAt)}` : "删除时间未知";
  return `${deleted} · ${trashExpiryText(retention)}`;
}

/** 到期项从列表隐藏；`purgeAt` 缺失的柜子/收纳盒按删除时间推导。 */
export interface TrashTiming {
  deletedAt: string | null;
  purgeAt?: string | null;
}

/** 拆分可见项与已到期项（到期项不可恢复，列表不再显示）。 */
export function partitionExpired<T extends TrashTiming>(
  entries: readonly T[],
  now: Date,
): { visible: T[]; expired: T[] } {
  const visible: T[] = [];
  const expired: T[] = [];
  for (const entry of entries) {
    const retention = trashRetention(entry.deletedAt, entry.purgeAt, now);
    (retention.expired ? expired : visible).push(entry);
  }
  return { visible, expired };
}

/** 物品原位置文案：按位置树解析格位/收纳盒；原位置已删除时明确说明。 */
export function itemOriginalLocation(
  item: Pick<ItemSummaryDTO, "cellKey" | "containerId">,
  tree: LocationTreeResponse | undefined,
): string {
  if (!tree) return "原位置解析中…";
  if (item.containerId) {
    for (const room of tree.rooms) {
      for (const cabinet of room.cabinets) {
        for (const cell of cabinet.cells) {
          if (cell.containers.some((container) => container.id === item.containerId)) {
            return `${room.name} / ${cabinet.name} / ${cell.label}`;
          }
        }
      }
    }
    return "原位置已不存在";
  }
  if (item.cellKey) {
    for (const room of tree.rooms) {
      for (const cabinet of room.cabinets) {
        const cell = cabinet.cells.find((entry) => entry.key === item.cellKey);
        if (cell) return `${room.name} / ${cabinet.name} / ${cell.label}`;
      }
    }
    return "原位置已不存在";
  }
  return "原位置已不存在";
}

/** 柜子原位置（房间名）；房间已删除时明确说明。 */
export function cabinetOriginalLocation(
  cabinet: Pick<CabinetDTO, "roomId">,
  roomNames: ReadonlyMap<string, string>,
): string {
  const room = roomNames.get(cabinet.roomId);
  return room ? `${room} / 柜子` : "原房间已不存在";
}

/** 收纳盒原位置（服务端聚合字段优先）。 */
export function containerOriginalLocation(
  container: Pick<ContainerDTO, "cabinetName" | "cellLabel">,
): string {
  if (container.cabinetName && container.cellLabel) {
    return `${container.cabinetName} / ${container.cellLabel}`;
  }
  if (container.cabinetName) return `${container.cabinetName} / 位置未知`;
  return "原位置已不存在";
}

/** 页签空态文案（每个 tab 独立）。 */
export function trashTabEmptyCopy(tab: TrashTab): { title: string; description: string } {
  if (tab === "cabinets") {
    return {
      title: "回收站里没有柜子",
      description: "删除柜子后，里面的物品会进入待归位；柜子在这里保留 30 天。",
    };
  }
  if (tab === "containers") {
    return {
      title: "回收站里没有收纳盒",
      description: "删除收纳盒后，内容物会进入待归位；收纳盒在这里保留 30 天。",
    };
  }
  return {
    title: "回收站是空的",
    description: "删除的物品会先进入这里，30 天内可以恢复。",
  };
}

/** 彻底删除的确认词：单件输入名称，批量固定「删除」。 */
export function purgeConfirmWord(name: string, batch: boolean): string {
  return batch ? "删除" : name;
}

/** 确认词是否匹配（忽略首尾空白）。 */
export function matchesConfirmWord(input: string, word: string): boolean {
  return input.trim() === word;
}

/** 单件物品恢复后是否落进待归位（原位置已不可用）。 */
export function itemRestoredToInbox(item: Pick<ItemSummaryDTO, "cellKey" | "containerId">): boolean {
  return item.cellKey === null && item.containerId === null;
}

/** 收纳盒恢复后是否落进待归位。 */
export function containerRestoredToInbox(container: Pick<ContainerDTO, "cellKey">): boolean {
  return container.cellKey === null;
}

/** 回收站写失败的可读原因；409 在恢复与彻底删除下语义不同。 */
export function describeTrashError(error: unknown, action: "restore" | "purge"): string {
  if (isAppError(error)) {
    if (error.status === 403) {
      return action === "purge"
        ? "只有家庭管理员可以彻底删除。"
        : "只有家庭管理员可以恢复回收站内容。";
    }
    if (error.status === 404) return "该记录已经不在回收站，刷新后重试。";
    if (error.status === 409) {
      return action === "purge"
        ? "还有内容物引用，先移出内容物再彻底删除。"
        : "原位置或记录版本冲突，已刷新最新状态，请再试一次。";
    }
    if (error.status === 500 || error.status === 503 || error.isNetworkError) {
      return action === "purge"
        ? "清理未完成，稍后会自动重试。"
        : "恢复未完成，请稍后重试。";
    }
    return error.title || "操作失败，请稍后重试。";
  }
  if (error instanceof Error && error.message) return error.message;
  return action === "purge" ? "彻底删除失败，请稍后重试。" : "恢复失败，请稍后重试。";
}
