/**
 * SheetSection：Sheet 内「区块标题 + 内容」的唯一结构。
 *
 * 职责：把 Sheet 内容的区块标题样式（caption 2 / label-3）与「标题 → 内容」间距
 * （field 档，8）收回到共享原语；区块之间的大节奏（section 档，24）由父级 Stack 承担。
 *
 * 边界：
 * - 不提供卡片表面/底色/圆角，也不承载折叠、导航、主操作；标题右侧只允许补充信息
 *   （计数、范围说明），动作必须放在内容里；
 * - 不读取路由/页面名，不复制 Sheet 骨架（页头/滚动/底栏仍由 layout/Sheet 负责）。
 *
 * 依赖方向：components/layout → Stack + styles tokens；不依赖页面/feature。
 *
 * 关键不变量：
 * - 同一 Sheet 内同一层级区块使用同一标题字阶，不按页面改名；
 * - 标题只占一行，长标题换行而不是挤掉右侧补充信息；
 * - 每个区块的标题与内容间距固定为 field 档，由内部 Stack 提供，不写页面级 margin。
 */
import { useId, type ReactNode } from "react";

import { Stack } from "./Stack";
import styles from "./SheetSection.module.css";

/** Sheet 区块属性。 */
export interface SheetSectionProps {
  /** 区块标题；必填，供读屏与视觉层级识别。 */
  title: string;
  /** 标题右侧补充信息（计数、范围）；不是动作入口。 */
  aside?: ReactNode;
  /** 区块内容。 */
  children: ReactNode;
  /** 稳定选择器（测试与自动化用）。 */
  testId?: string;
}

/**
 * 渲染一个 Sheet 内容区块。
 *
 * @param props 见 {@link SheetSectionProps}。
 * @returns 带 `aria-labelledby` 的 `<section>`；标题为 h2，标题与内容之间由
 *   `Stack gap="field"` 提供固定 8pt 节奏。
 */
export function SheetSection({ title, aside, children, testId }: SheetSectionProps) {
  const titleId = useId();
  return (
    <section className={styles.root} aria-labelledby={titleId} data-testid={testId}>
      <Stack gap="field">
        <Stack
          direction="horizontal"
          gap="field"
          align="baseline"
          justify="between"
          className={styles.head}
        >
          <h2 className={styles.title} id={titleId}>
            {title}
          </h2>
          {aside !== undefined && aside !== null && <span className={styles.aside}>{aside}</span>}
        </Stack>
        <div className={styles.body}>{children}</div>
      </Stack>
    </section>
  );
}
