/**
 * 路由角色守卫。
 *
 * 角色不足时渲染权限态（说明所需角色 + 返回），不渲染半可用内容；
 * 权限判定只走会话层的 `useCan`（共享权限矩阵），守卫本身不写角色字符串比较。
 *
 * 抽成独立模块的目的：写页面、回收站、PC 管理台共用同一套权限态呈现，
 * 并可在不加载页面 chunk 的情况下做四角色矩阵测试。
 */
import type { ReactNode } from "react";

import { usePlatformNavigate } from "../../platform/usePlatformNavigate";
import { PageState } from "../states/PageState";
import { useCan } from "../providers/SessionProvider";
import type { PageRouteMeta } from "./route-table";

export function RoleGuard({ meta, children }: { meta: PageRouteMeta; children: ReactNode }) {
  const allowed = useCan(meta.permission);
  const platformNavigate = usePlatformNavigate();
  if (!allowed) {
    return (
      <div className="screen screen--no-tab">
        <PageState
          state="permission-denied"
          requiredPermission={meta.permission}
          actionLabel="回首页"
          onAction={() => platformNavigate("/")}
        />
      </div>
    );
  }
  return <>{children}</>;
}
