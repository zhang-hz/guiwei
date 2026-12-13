/**
 * 页面七态的通用容器。
 *
 * 用途：路由级骨架与页面失败路径共用同一套结构与文案来源，避免每个页面各写一份
 * 加载/空态/错误/权限/冲突界面。
 *
 * 行为边界：
 * - `ready` 直接渲染内容，不额外包一层布局；
 * - `offline-readonly` 渲染顶部细条 + 缓存内容（内容仍在，写控件由页面禁用）；
 * - 其余状态渲染居中的状态面板；`loading` 面板带与内容同形的骨架块，减少布局跳动；
 * - 错误态只读取状态码/错误码/请求编号，不展示服务端 detail 或堆栈。
 *
 * 依赖方向：app/states → components/layout（StatePanel/Banner）与 components/ui（Button）；
 * 反向依赖禁止。文案唯一来源仍是 `./page-state-copy` 的 `describe*` 映射。
 */
import type { ReactNode } from "react";
import type { PermissionTag } from "@guiwei/shared";

import { Banner } from "../../components/layout/Banner";
import { StatePanel } from "../../components/layout/StatePanel";
import {
  describeError,
  describePermissionDenied,
  normalizeErrorDescriptor,
  pageStateCopy,
  type PageStateKind,
} from "./page-state-copy";

export interface PageStateProps {
  state: PageStateKind;
  /** 覆盖基础标题（通常传入当前页面/资源名称）。 */
  title?: string;
  description?: string;
  actionLabel?: string;
  onAction?: () => void;
  secondaryActionLabel?: string;
  onSecondaryAction?: () => void;
  /** 错误态数据源；与 `title` 同时提供时标题优先，正文仍按状态码生成。 */
  error?: unknown;
  /** 权限态所需的权限标签，用于生成「需要编辑/管理员权限」的原因。 */
  requiredPermission?: PermissionTag;
  /**
   * 仅 loading 生效：静默骨架。
   *
   * 点击进入一个还没缓存数据的页面时，整页「正在加载…」文案本身就是一次加载提示；
   * 静默骨架只保留与内容同形的呼吸块（读屏仍会播报加载中），让等待不表现为一屏文字。
   */
  silent?: boolean;
  children?: ReactNode;
}

export function PageState({
  state,
  title,
  description,
  actionLabel,
  onAction,
  secondaryActionLabel,
  onSecondaryAction,
  error,
  requiredPermission,
  silent = false,
  children,
}: PageStateProps) {
  if (state === "ready") return <>{children}</>;

  if (state === "loading" && silent) {
    // 视觉上只有骨架；加载语义留给读屏，避免「正在加载」再变成一屏文字。
    return <StatePanel kind="loading" icon="clock" title="正在加载" silent testId="page-state-panel" />;
  }

  if (state === "offline-readonly") {
    const copy = pageStateCopy(state);
    return (
      <>
        <Banner
          title={title ?? copy.title}
          caption={description ?? copy.description}
          icon={copy.icon}
          actionLabel={actionLabel ?? copy.actionLabel}
          onAction={onAction}
          role="status"
          testId="page-state-banner"
        />
        {children}
      </>
    );
  }

  const requestId =
    state === "error" ? normalizeErrorDescriptor(error).requestId : undefined;
  const base =
    state === "error"
      ? describeError(error)
      : state === "permission-denied"
        ? describePermissionDenied(requiredPermission)
        : pageStateCopy(state);
  const resolvedTitle = title ?? base.title;
  const resolvedDescription = description ?? base.description;
  const resolvedAction = actionLabel ?? base.actionLabel;
  const resolvedSecondary = secondaryActionLabel ?? base.secondaryActionLabel;

  return (
    <StatePanel
      kind={state}
      icon={base.icon}
      title={resolvedTitle}
      description={resolvedDescription}
      diagnostic={requestId ? `问题编号 ${requestId}` : undefined}
      actionLabel={resolvedAction}
      onAction={onAction}
      secondaryActionLabel={resolvedSecondary}
      onSecondaryAction={onSecondaryAction}
      testId="page-state-panel"
    />
  );
}
