/**
 * StatePanel：页面/卡片内的状态面板（loading / empty / error / offline-readonly / permission-denied / conflict）。
 *
 * 职责：统一六种非 ready 状态的 DOM 结构、图标色语义与骨架（含静默加载形态），
 * 让页面与 CardSection 不再各自拼「空/错/载」界面。
 *
 * 边界：不决定文案与状态判定——页面级 PageState 负责从 page-state-copy 解析文案，
 * 卡片级调用方自行传入 title/description；本组件不直接读取路由、数据层或错误对象。
 *
 * 依赖方向：只依赖 React、共享图标与共享按钮组件；不导入 app/screens/features 模块。
 *
 * 关键不变量：
 * - 变体只由六种 kind 决定，DOM 输出 `data-state`；不新增 `.is-active` 等全局状态类；
 * - loading 用 role="status" + aria-busy，其余状态用 role="alert"；
 * - 静默 loading 只渲染骨架，读屏文案由 `.sr-only` 播报，不出现「正在加载」大标题。
 * - 密度只由 `density` 控制并输出 `data-density`；compact 只去掉大块纵向最小高度并收紧
 *   内边距，不改变六态角色、图标色、静默骨架与动作结构。
 */
import { Icon, type IconName } from "../../lib/icons";
import { Button } from "../ui/Button";

import styles from "./StatePanel.module.css";

/** 状态面板的六种可见状态；`ready` 由页面内容自身承担，不渲染面板。 */
export type StatePanelKind =
  | "loading"
  | "empty"
  | "error"
  | "offline-readonly"
  | "permission-denied"
  | "conflict";

/** 状态面板密度：regular 用于页面级空态；compact 用于 Sheet/卡片内嵌状态，不占近半屏。 */
export type StatePanelDensity = "regular" | "compact";

export interface StatePanelProps {
  /** 状态种类；决定图标色语义与读屏角色。 */
  kind: StatePanelKind;
  /** 状态图标；由调用方按状态映射传入。 */
  icon: IconName;
  /** 状态标题；静默 loading 不展示。 */
  title: string;
  /** 状态说明（人话原因/下一步）；可省略。 */
  description?: string;
  /**
   * 可引用的诊断编号（如「问题编号 req-…」）。
   *
   * 只放稳定编号，不放堆栈/请求详情；用于用户报障时对照日志。
   */
  diagnostic?: string;
  /** 主行动文案；为空时不渲染按钮。 */
  actionLabel?: string;
  /** 主行动回调。 */
  onAction?: () => void;
  /** 次要行动文案（冲突态「保留并重做」等）。 */
  secondaryActionLabel?: string;
  /** 次要行动回调。 */
  onSecondaryAction?: () => void;
  /** 仅 loading 生效：静默骨架（只有呼吸块 + 读屏播报）。 */
  silent?: boolean;
  /**
   * 密度档：regular（默认）保留页面级空态所需的纵向展开；compact 去掉大块纵向最小高度并
   * 使用语义间距收紧内边距，用于 Sheet/卡片内嵌状态，不改变状态语义与动作。
   */
  density?: StatePanelDensity;
  /** 稳定选择器（测试与自动化用）。 */
  testId?: string;
}

/**
 * 渲染一个状态面板。
 *
 * @param props 见 {@link StatePanelProps}。
 * @returns 含状态语义的 `<section>`，视觉全部来自组件私有 CSS Module。
 */
export function StatePanel({
  kind,
  icon,
  title,
  description,
  diagnostic,
  actionLabel,
  onAction,
  secondaryActionLabel,
  onSecondaryAction,
  silent = false,
  density = "regular",
  testId,
}: StatePanelProps) {
  // 静默 loading 不把整块面板作为 status（避免与 sr-only 的状态播报重复），只保留 aria-busy/live。
  const panelProps = silent
    ? ({ "aria-busy": true, "aria-live": "polite" } as const)
    : kind === "loading"
      ? ({ role: "status", "aria-live": "polite", "aria-busy": true } as const)
      : ({ role: "alert" } as const);

  return (
    <section
      className={styles.root}
      data-state={kind}
      data-silent={silent ? "1" : undefined}
      data-density={density}
      data-testid={testId}
      {...panelProps}
    >
      {silent ? (
        <>
          <span className="sr-only" role="status">
            正在加载
          </span>
          <div className={styles.skeleton} aria-hidden="true">
            <span className={styles.skeletonRow} />
            <span className={`${styles.skeletonRow} ${styles.skeletonRowShort}`} />
            <span className={styles.skeletonRow} />
            <span className={`${styles.skeletonRow} ${styles.skeletonRowShort}`} />
          </div>
        </>
      ) : (
        <>
          <span className={styles.icon} aria-hidden="true">
            <Icon name={icon} size={22} strokeWidth={1.9} />
          </span>
          <div className={`${styles.title} t-title-3`}>{title}</div>
          {description && <p className={styles.description}>{description}</p>}
          {diagnostic && (
            <p className={styles.diagnostic} data-testid="state-diagnostic">
              {diagnostic}
            </p>
          )}
          {kind === "loading" && (
            <div className={styles.skeleton} aria-hidden="true">
              <span className={styles.skeletonRow} />
              <span className={`${styles.skeletonRow} ${styles.skeletonRowShort}`} />
            </div>
          )}
          {(actionLabel || secondaryActionLabel) && (
            <div className={styles.actions}>
              {actionLabel && (
                <Button variant="primary" onClick={onAction}>
                  {actionLabel}
                </Button>
              )}
              {secondaryActionLabel && (
                <Button variant="ghost" onClick={onSecondaryAction}>
                  {secondaryActionLabel}
                </Button>
              )}
            </div>
          )}
        </>
      )}
    </section>
  );
}
