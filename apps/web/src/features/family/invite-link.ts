/**
 * 邀请链接构造与复制。
 *
 * 链接由当前站点 origin + `/join/<token>` 组成，不硬编码部署域名；
 * token 明文只在创建响应中出现一次，客户端不持久化。
 *
 * 纯函数导出供管理台复用：管理台不挂载客户端 Toast 宿主，
 * 只能用 `copyToClipboard` 返回值做行内反馈，避免复制一条链接的规则出现第二份。
 */
import { useCallback } from "react";

import { useToast } from "../../app/providers/ToastProvider";

/** 由 token 构造邀请链接；`origin` 可注入便于测试与多入口使用。 */
export function inviteLinkForToken(token: string, origin?: string): string {
  const base = origin ?? window.location.origin;
  return `${base}/join/${encodeURIComponent(token)}`;
}

/** 复制文本到剪贴板；返回是否成功（不绑定提示宿主）。 */
export async function copyToClipboard(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

export interface InvitationLinkActions {
  buildInviteLink: (token: string) => string;
  /** 复制链接；失败时降级为提示手动复制。 */
  copy: (link: string) => Promise<void>;
}

/** 邀请链接操作；复制成功走壳层轻提示，不弹阻塞对话框。 */
export function useInvitationLinkActions(): InvitationLinkActions {
  const toast = useToast();
  const buildInviteLink = useCallback((token: string) => inviteLinkForToken(token), []);
  const copy = useCallback(
    async (link: string) => {
      const copied = await copyToClipboard(link);
      toast.show(copied ? "邀请链接已复制" : "复制失败，请长按链接手动复制");
    },
    [toast],
  );
  return { buildInviteLink, copy };
}
