/**
 * FieldGroup / FormGrid：表单分组与字段栅格的唯一共享原语。
 *
 * 职责：
 * - FieldGroup 提供「分组标题 + 组内字段」的固定节奏（标题→字段 16、组间 24），
 *   并输出 `scroll-margin-top` 让分组大纲/错误滚动定位不被吸顶大纲遮挡；
 * - FormGrid 把字段按语义列数排布（full / two-col / three-col），列宽由语义决定，
 *   不由剩余空间决定：短字段不会因为容器宽就拉满整行。
 *
 * 边界：
 * - 不提供控件外观（labels/inputs 仍由 FormField + styles/fields.css 唯一实现）；
 * - 不承载校验与错误状态，只负责布局；字段错误由 FormField 同槽位展示；
 * - 不写页面级 margin/间距：组间 24 由 `.screen__body > .field-group` 的父级节奏或
 *   页面自己决定的堆叠 gap 承担，本组件只保证组内节奏一致。
 *
 * 依赖方向：components/layout → styles tokens（--sp-*、字阶 token）；不依赖页面/feature。
 *
 * 关键不变量：
 * - 组内字段网格 gap 16，两列在 320pt 宽度下仍保持等宽（minmax(0, 1fr)）；
 * - 分组标题只占一行，长标题换行而不是挤掉 aside；
 * - 同一表单内所有分组使用同一标题字阶（card-title 17/22）与同一组内 gap。
 */
import type { ReactNode } from "react";

import styles from "./FieldGroup.module.css";

/** 字段组：标题 + 组内字段。 */
export interface FieldGroupProps {
  /** 分组标题（17/22 600）；必填，供大纲与滚动定位识别。 */
  title: string;
  /** 锚点 id：分组大纲、错误定位与测试使用；同页必须唯一。 */
  id?: string;
  /** 标题右侧补充（可选性说明、计数）；不是动作入口。 */
  aside?: ReactNode;
  /** 组内内容。 */
  children: ReactNode;
  /** 稳定选择器。 */
  testId?: string;
}

/**
 * 渲染一个表单分组。
 *
 * @param props 见 {@link FieldGroupProps}。
 * @returns `<section>`；标题为 h3，组内内容不额外包卡片表面。
 */
export function FieldGroup({ title, id, aside, children, testId }: FieldGroupProps) {
  return (
    <section className={styles.root} id={id} data-testid={testId} data-field-group={id ?? title}>
      <header className={styles.head}>
        <h3 className={styles.title}>{title}</h3>
        {aside !== undefined && aside !== null && <span className={styles.aside}>{aside}</span>}
      </header>
      <div className={styles.body}>{children}</div>
    </section>
  );
}

/** 字段栅格的语义列数；列宽由语义决定，不按剩余空间自适应。 */
export type FormGridColumns = 1 | 2 | 3;

export interface FormGridProps {
  /** 列数：默认 2；窄屏仍保持等宽（由父容器宽度裁切而不是改成单列堆叠）。 */
  columns?: FormGridColumns;
  /** 字段内容。 */
  children: ReactNode;
} 

/**
 * 渲染等宽字段栅格。
 *
 * @param props 见 {@link FormGridProps}。
 * @returns 网格容器；子项为 FormField 或自定义控件外壳。
 */
export function FormGrid({ columns = 2, children }: FormGridProps) {
  return (
    <div className={styles.grid} data-columns={columns}>
      {children}
    </div>
  );
}
