/**
 * 添加物品流程的跨阶段共享视觉块。
 *
 * 职责：提供入口/识别失败共用的页头说明（{@link AddHero}）与行内提示条（{@link AddNote}）；
 * 视觉（颜色/字体/间距）全部在本目录的 `AddFlow.module.css`，阶段页只决定出现位置。
 *
 * 边界：不判定状态、不读取路由或数据——文案与色调由调用方按已有状态传入；
 * 不承载可点动作，按钮仍由阶段页组合共享 Button。
 *
 * 依赖方向：components → lib/icons；不导入 screens 或数据层。
 *
 * 关键不变量：
 * - 页头保留 `add-hero` / `add-hero__title` 稳定钩子类（e2e 以 `.add-hero__title` 断言入口标题）；
 * - 行内提示的危险色调继续使用共享 `.text-danger` 工具类，不复制颜色值。
 */
import type { ReactNode } from "react";

import { Icon, type IconName } from "../../lib/icons";

import styles from "./AddFlow.module.css";

/** 页头说明入参：眉题可选，标题与说明由调用方按阶段传入。 */
export interface AddHeroProps {
  /** 眉题（如「新物品」「AI 识别」）；为空时不渲染。 */
  eyebrow?: string;
  /** 主标题；页面内 `h2`，保持既有标题层级。 */
  title: string;
  /** 一句说明；不包含实现术语。 */
  caption: string;
  /** 稳定选择器（测试与自动化用）。 */
  testId?: string;
}

/**
 * 渲染添加流程的页头说明。
 *
 * @param props 见 {@link AddHeroProps}。
 * @returns 眉题/标题/说明三段结构；同时保留 e2e 使用的稳定钩子类。
 */
export function AddHero({ eyebrow, title, caption, testId }: AddHeroProps) {
  return (
    <div className={`${styles.hero} add-hero`} data-testid={testId}>
      {eyebrow ? <div className={styles.heroEyebrow}>{eyebrow}</div> : null}
      <h2 className={`${styles.heroTitle} add-hero__title`}>{title}</h2>
      <p className={styles.heroCaption}>{caption}</p>
    </div>
  );
}

/** 行内提示条入参。 */
export interface AddNoteProps {
  /** 前置图标；只描述语义，不引入页面视觉。 */
  icon: IconName;
  /** 提示文案（单段，可换行）。 */
  children: ReactNode;
  /** 危险语义：叠加共享 `.text-danger`；默认中性说明。 */
  danger?: boolean;
  /** 居中排列（整屏识别阶段的失败提示使用）。 */
  center?: boolean;
  /** 读屏角色：进度说明用 status，失败用 alert。 */
  role?: "status" | "alert";
  /** 稳定选择器（测试与自动化用）。 */
  testId?: string;
  /** 额外 data-* 状态（如 `data-tone`/`data-badge-tone`）。 */
  data?: Record<string, string | undefined>;
}

/**
 * 渲染一行带图标的提示条。
 *
 * @param props 见 {@link AddNoteProps}。
 * @returns `display:flex` 的提示行；色调与间距来自 `AddFlow.module.css`。
 */
export function AddNote({
  icon,
  children,
  danger = false,
  center = false,
  role,
  testId,
  data,
}: AddNoteProps) {
  const classes = [styles.note];
  if (center) classes.push(styles.noteCenter);
  if (danger) classes.push("text-danger");
  return (
    <div
      className={classes.join(" ")}
      role={role}
      data-testid={testId}
      {...data}
    >
      <Icon name={icon} size={14} strokeWidth={1.9} />
      {children}
    </div>
  );
}
