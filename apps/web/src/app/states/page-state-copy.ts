/**
 * 页面可见态的统一文案与图标映射。
 *
 * 页面七态（loading / ready / empty / error / offline-readonly / permission-denied /
 * conflict）的定义见前端实现规范；本模块是这些状态在用户界面的唯一文案入口，
 * 页面只需要选择状态并传入上下文标题，不再各自复制失败文案。
 *
 * 错误态的细分由 HTTP 状态与稳定错误码共同决定：错误码是稳定标识，
 * 目前只读取 `status`/`code`/`requestId` 中与展示有关的字段，不解析服务端 detail；
 * 请求编号由 `PageState` 单独渲染为「问题编号」，正文保持人话三段式。
 */
import type { PermissionTag } from "@guiwei/shared";

import type { IconName } from "../../lib/icons";

/** 页面可见态；`ready` 由页面内容自身承担，不渲染状态面板。 */
export type PageStateKind =
  | "loading"
  | "ready"
  | "empty"
  | "error"
  | "offline-readonly"
  | "permission-denied"
  | "conflict";

/** 单条状态文案；`copyKey` 为未来 i18n 的稳定键，界面当前直接使用中文文案。 */
export interface PageStateCopy {
  copyKey: `page-state.${Exclude<PageStateKind, "ready">}`;
  title: string;
  description: string;
  icon: IconName;
  /** 主行动按钮文案；无行动时不渲染按钮。 */
  actionLabel?: string;
  /** 次要行动按钮文案（冲突态：保留草稿重做）。 */
  secondaryActionLabel?: string;
}

/** 七态的基础文案；页面可覆盖 title/description，但失败策略与按钮语义不应改写。 */
export const PAGE_STATE_COPY: Readonly<
  Record<Exclude<PageStateKind, "ready">, PageStateCopy>
> = {
  loading: {
    copyKey: "page-state.loading",
    title: "正在加载",
    description: "内容马上就好。",
    icon: "clock",
  },
  empty: {
    copyKey: "page-state.empty",
    title: "这里还是空的",
    description: "还没有内容可以显示。",
    icon: "box",
  },
  error: {
    copyKey: "page-state.error",
    title: "没能加载出来",
    description: "网络或服务暂时不可用，请稍后重试。",
    icon: "bell",
    actionLabel: "重试",
  },
  "offline-readonly": {
    copyKey: "page-state.offline-readonly",
    title: "离线 · 只读",
    description: "已显示上次同步的内容，联网后才能修改。",
    icon: "globe",
  },
  "permission-denied": {
    copyKey: "page-state.permission-denied",
    title: "没有权限",
    description: "当前角色不能访问这个页面。",
    icon: "lock",
    actionLabel: "返回",
  },
  conflict: {
    copyKey: "page-state.conflict",
    title: "家人刚修改过",
    description: "家人刚修改过，重新加载后再提交，或保留你的修改重做。",
    icon: "history",
    actionLabel: "重新加载",
    secondaryActionLabel: "保留并重做",
  },
};

/** 获取状态的基础文案；`ready` 态没有面板文案，调用方应直接渲染内容。 */
export function pageStateCopy(
  state: Exclude<PageStateKind, "ready">,
): PageStateCopy {
  return PAGE_STATE_COPY[state];
}

/** 错误对象中被界面消费的最小字段集合；不依赖数据层实现，便于骨架期使用。 */
export interface ErrorDescriptor {
  code?: string;
  status?: number;
  requestId?: string;
  retryAfter?: number;
}

/** 从任意异常值中安全提取展示字段；未知形状按无状态码处理，不向用户暴露内部信息。 */
export function normalizeErrorDescriptor(error: unknown): ErrorDescriptor {
  if (typeof error !== "object" || error === null) return {};
  const source = error as Record<string, unknown>;
  const status = typeof source.status === "number" ? source.status : undefined;
  const retryAfter = typeof source.retryAfter === "number" ? source.retryAfter : undefined;
  return {
    code: typeof source.code === "string" ? source.code : undefined,
    status,
    requestId: typeof source.requestId === "string" ? source.requestId : undefined,
    retryAfter,
  };
}

/** 按 HTTP 状态给出可读的页面级错误文案；未知状态统一走通用重试文案。 */
export function describeError(error: unknown): PageStateCopy {
  const descriptor = normalizeErrorDescriptor(error);
  // 请求编号不混进正文：由 PageState 以「问题编号」次级行单独呈现（便于复制报障）。

  switch (descriptor.status) {
    case 401:
      return {
        ...PAGE_STATE_COPY.error,
        copyKey: "page-state.error",
        title: "登录已过期",
        description: "请重新登录后继续。",
        actionLabel: "重新登录",
      };
    case 403:
      return {
        ...PAGE_STATE_COPY["permission-denied"],
        title: "没有权限",
        description: "当前角色不能完成这个操作。",
        actionLabel: undefined,
      };
    case 404:
      return {
        ...PAGE_STATE_COPY.error,
        title: "内容不存在或已被删除",
        description: "它可能已被家人删除，或链接已经失效。",
        actionLabel: "返回",
      };
    case 409:
      return PAGE_STATE_COPY.conflict;
    case 429: {
      const wait = descriptor.retryAfter ? `约 ${descriptor.retryAfter} 秒后` : "稍后";
      return {
        ...PAGE_STATE_COPY.error,
        title: "操作太频繁",
        description: `请${wait}再试一次。`,
      };
    }
    case 503:
      return {
        ...PAGE_STATE_COPY.error,
        title: "系统正在准备",
        description: "请稍后重试。",
      };
    case 500:
    default:
      return {
        ...PAGE_STATE_COPY.error,
        description: "操作没有完成，请重试。",
      };
  }
}

/**
 * 权限标签对应的用户可读名称。
 *
 * 只用于权限态说明；权限判定统一走共享矩阵 `roleSatisfiesPermission`（会话层）。
 */
export function describePermissionRequirement(
  permission: PermissionTag | undefined,
): string | null {
  switch (permission) {
    case "owner":
      return "所有者";
    case "admin":
      return "管理员";
    case "editor":
      return "编辑";
    default:
      return null;
  }
}

/** 权限态文案：在基础文案上补充所需权限，避免「为什么没权限」不可解释。 */
export function describePermissionDenied(
  permission: PermissionTag | undefined,
): PageStateCopy {
  const requirement = describePermissionRequirement(permission);
  const base = PAGE_STATE_COPY["permission-denied"];
  if (!requirement) return base;
  return {
    ...base,
    description: `需要${requirement}权限才能访问这个页面。`,
  };
}
