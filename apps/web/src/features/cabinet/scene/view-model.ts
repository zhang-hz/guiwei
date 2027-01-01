/**
 * 柜体页状态与文案：把查询状态归一为页面七态，并生成容量/权限/失败的可读说明。
 *
 * 约束：本模块不依赖 React、路由与网络；页面只消费结果，便于在无浏览器环境下单测。
 * 容量文案固定说明「只展示、不阻止写入」（ADR-131），任何超出都不得转成禁用状态。
 */
import type { Capacity } from "@guiwei/shared";
import { buildStackPreset } from "@guiwei/shared/pure";
import type { StackContainerInput, StackPlacement } from "@guiwei/shared/pure";
import { isAppError } from "../../../data/http/app-error";
import type { ApiRole } from "@guiwei/shared";
import { roleSatisfiesPermission } from "@guiwei/shared/permissions";

/** 柜体页可见态；`ready` 为可渲染 3D 场景的状态。 */
export type CabinetViewStatus =
  | "loading"
  | "ready"
  | "empty"
  | "error"
  | "offline-readonly"
  | "permission-denied"
  | "conflict";

/** 状态归一结果；标题/描述可覆盖通用七态文案。 */
export interface CabinetViewState {
  status: CabinetViewStatus;
  title?: string;
  description?: string;
}

/** 页面状态输入：只读取查询状态与错误码，不解析服务端 detail 的内部细节。 */
export interface CabinetViewInput {
  cabinetId: string | undefined;
  scenePending: boolean;
  sceneError: unknown;
  hasScene: boolean;
  cellCount: number;
  online: boolean;
}

/** 把查询结果归一为页面七态。 */
export function resolveCabinetViewState(input: CabinetViewInput): CabinetViewState {
  if (!input.cabinetId) {
    return { status: "empty", title: "没有找到这个柜子", description: "链接可能不完整，回到空间页重新选择。" };
  }
  // 离线且没有缓存场景：不能说成「柜子不在了」，也不能把网络失败当服务端错误。
  // 保持 offline-readonly 语义（只读、不提供写入），由页面展示「没有离线缓存」+ 重试。
  if (!input.online && !input.hasScene) {
    return {
      status: "offline-readonly",
      title: "这个柜子还没有离线内容",
      description: "联网后打开一次，之后离线也能查看。",
    };
  }
  const error = input.sceneError;
  if (error) {
    if (isAppError(error)) {
      if (error.status === 404) {
        return { status: "empty", title: "这个柜子不在了", description: "它可能已被家人删除，或链接已经失效。" };
      }
      if (error.status === 401 || error.status === 403) {
        return { status: "permission-denied" };
      }
      if (error.status === 409) {
        return { status: "conflict" };
      }
    }
    return { status: "error" };
  }
  if (input.scenePending && !input.hasScene) return { status: "loading" };
  if (!input.hasScene) {
    return { status: "empty", title: "这个柜子不在了", description: "它可能已被家人删除，或链接已经失效。" };
  }
  if (!input.online) {
    return {
      status: "offline-readonly",
      title: "离线 · 只读",
      description: "已显示上次同步的柜体场景，联网后才能修改。",
    };
  }
  if (input.cellCount === 0) {
    return {
      status: "empty",
      title: "这个柜子还没有结构",
      description: "先编辑柜子定义，添加层板或抽屉后再放物品。",
    };
  }
  return { status: "ready" };
}

/** 是否空柜体（有结构但没有物品与收纳盒）。 */
export function isCabinetEmpty(itemCount: number, containerCount: number): boolean {
  return itemCount === 0 && containerCount === 0;
}

/** 角色是否可写柜体（与端点权限一致：编辑器及以上）。 */
export function canWriteCabinet(role: ApiRole | null): boolean {
  return role !== null && roleSatisfiesPermission(role, "editor");
}

/** 只读原因文案；可写时返回 null。 */
export function cabinetReadOnlyReason(role: ApiRole | null): string | null {
  if (canWriteCabinet(role)) return null;
  return "只读成员 · 可以查看 3D 柜子和物品，不能修改收纳盒或柜体";
}

/** 容量主文案，例如「占用 3.5 / 6 件位」。 */
export function capacityText(capacity: Capacity): string {
  return `占用 ${capacity.usedPoints} / ${capacity.capacityPoints} 件位`;
}

/** 超出容量提示；未超出返回 null。 */
export function capacityOverText(capacity: Capacity): string | null {
  if (capacity.over <= 0) return null;
  return `超出 ${capacity.over} 件位`;
}

/** 移动目标预览：服务端容量叠加待移动容器占位后的超出量（只提示）。 */
export function projectedCapacityText(capacity: Capacity, movingUnits: number): {
  text: string;
  over: number;
} {
  const projected = Math.round((capacity.usedPoints + movingUnits) * 10) / 10;
  const over = Math.round(Math.max(0, projected - capacity.capacityPoints) * 10) / 10;
  return {
    text: `${projected} / ${capacity.capacityPoints} 件位`,
    over,
  };
}

/** 柜位详情里的「叠放方式」动作名。 */
export type StackPresetAction = "row" | "one-two" | "two-one" | "one-four" | "two-two";

/** 页面动作名 → 共享叠放预设；预设的分层/列序/占位只能来自共享函数。 */
const STACK_PRESET_BY_ACTION: Readonly<
  Record<StackPresetAction, Parameters<typeof buildStackPreset>[1]>
> = {
  row: "side_by_side",
  "one-two": "one_over_two",
  "two-one": "two_over_one",
  "one-four": "one_over_four",
  "two-two": "two_by_two",
};

/**
 * 计算一次「叠放方式」点击要提交的 placement 列表。
 *
 * 共享 `buildStackPreset` 负责分层、层内列序与占位；本函数只做动作名映射与落库字段裁剪。
 */
export function stackPresetPlacements(
  containers: readonly StackContainerInput[],
  action: StackPresetAction,
): { id: string; placement: StackPlacement }[] {
  return buildStackPreset(containers, STACK_PRESET_BY_ACTION[action]).placements.map((entry) => ({
    id: entry.containerId,
    placement: {
      layer: entry.placement.layer,
      column: entry.placement.column,
      units: entry.placement.units,
    },
  }));
}

/** 柜体写失败的可读原因；409 统一提示已重新加载。 */
export function describeCabinetWriteError(error: unknown): string {
  if (isAppError(error)) {
    switch (error.code) {
      case "CONFLICT":
        return "家人刚修改过这个柜子，已重新加载最新内容";
      case "STACK_CONFLICT":
        return "收纳盒叠放顺序已被家人调整，已重新加载最新布局";
      case "FORBIDDEN":
        return "只有编辑成员及以上可以修改柜体";
      case "NOT_FOUND":
        return "柜子或收纳盒已经不存在，刷新后再试";
      case "PRECONDITION_REQUIRED":
        return "柜体信息已变化，请重新加载后再操作";
      default:
        break;
    }
    if (error.status === 409) return "家人刚修改过这个柜子，已重新加载最新内容";
    if (error.status === 403) return "只有编辑成员及以上可以修改柜体";
    if (error.isNetworkError) return "网络连接失败，请检查后重试";
    return error.title;
  }
  return "操作没有完成，请重试";
}

/** 空格位文案；区分「首次进入」与「已创建收纳盒但还没物品」。 */
export function cellEmptyHint(hasContainers: boolean): string {
  return hasContainers ? "这个格子还没有直接摆放的物品" : "这个格子还是空的";
}

/** 收纳盒删除策略：内容物上移父级或进入待归位（共享契约只支持这两种）。 */
export type ContainerDeleteStrategy = "move_to_parent" | "inbox";

/** 判断目标是否为嵌套在父盒内的子盒。 */
function isChildContainer(parentContainerId: string | null | undefined): boolean {
  return typeof parentContainerId === "string" && parentContainerId.length > 0;
}

/**
 * 删除策略的界面文案（只决定内容物去向，物品永不级联删除）。
 *
 * @param parentContainerId 被删容器的父盒 id；非空表示子盒，物品回到父盒而不是当前格位。
 */
export function containerDeleteStrategyOptions(parentContainerId?: string | null): readonly {
  value: ContainerDeleteStrategy;
  label: string;
  description: string;
}[] {
  const child = isChildContainer(parentContainerId);
  return [
    {
      value: "move_to_parent",
      label: child ? "回到父盒" : "上移到父级",
      description: child
        ? "盒内物品回到父盒；物品仍在柜子里。"
        : "盒内物品与子盒移到当前格位；物品仍在柜子里。",
    },
    {
      value: "inbox",
      label: "放入待归位",
      description: "盒内物品与子盒进入待归位，稍后重新安排位置。",
    },
  ];
}

/** 删除收纳盒二次确认文案：说明会软删、内容物去向由策略决定。 */
export function containerDeleteConfirmText(input: {
  name: string;
  itemCount: number;
  strategy: ContainerDeleteStrategy;
  /** 被删容器的父盒 id；非空表示子盒。 */
  parentContainerId?: string | null;
}): string {
  const destination =
    input.strategy === "inbox"
      ? "盒内物品与子盒会进入待归位"
      : isChildContainer(input.parentContainerId)
        ? "盒内物品回到父盒"
        : "盒内物品与子盒会上移到当前格位";
  const count = input.itemCount > 0 ? `（${input.itemCount} 件物品）` : "";
  return `删除收纳盒「${input.name}」${count}？${destination}，收纳盒进入回收站保留 30 天。`;
}

/** 删除成功后的提示：数字来自服务端移动结果，不从本地猜测。 */
export function containerDeleteResultText(input: {
  name: string;
  strategy: ContainerDeleteStrategy;
  movedItems: number;
  movedContainers: number;
  /** 被删容器的父盒 id；非空表示子盒。 */
  parentContainerId?: string | null;
}): string {
  if (input.movedItems === 0 && input.movedContainers === 0) {
    return `已删除收纳盒「${input.name}」`;
  }
  const moved = [
    input.movedItems > 0 ? `${input.movedItems} 件物品` : "",
    input.movedContainers > 0 ? `${input.movedContainers} 个收纳盒` : "",
  ]
    .filter(Boolean)
    .join("、");
  const destination =
    input.strategy === "inbox"
      ? "已进入待归位"
      : isChildContainer(input.parentContainerId)
        ? "已回到父盒"
        : "已上移到当前格位";
  return `已删除收纳盒「${input.name}」，${moved}${destination}`;
}
