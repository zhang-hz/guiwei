/**
 * Stack：页面与 Sheet 内容线性节奏的唯一共享入口。
 *
 * 职责：把「区块之间 / 组内元素 / 字段内部 / 紧邻附属信息」四档纵向或横向节奏
 * 收敛成语义化 `gap`，组件只读既有间距 token，不接受任意像素值或内联 style。
 *
 * 边界：
 * - 不提供视觉（颜色、圆角、字号、材质）；`className` 只用于挂载调用方拥有的视觉类，
 *   不允许在其中写 margin/gap（间距唯一来源是本组件的 `gap`）；
 * - 不替代 FieldGroup / CardSection：表单分组与卡片区块的语义节奏仍由它们负责，
 *   Stack 只表达「一组子项按同一节奏排布」；
 * - 不读取路由/页面名，不感知 Sheet、表单或列表语境。
 *
 * 依赖方向：components/layout → styles tokens（--section-gap / --form-row-gap /
 * --field-label-gap / --sp-1）；不依赖页面/feature。
 *
 * 关键不变量：
 * - 四档 gap 单调递增：tight(4) < field(8) < group(16) < section(24)，不新增档位；
 * - Stack 是自身间距的唯一来源：直接子项的外边距被清零，避免 `.container-tip`、
 *   `.form-section` 等共享块自带的文档流 margin 与 gap 叠加（`margin: 0` 用
 *   `.root[data-gap][data-direction] > *` 的层叠优先级覆盖共享 L1 规则）；
 * - 方向/换行/对齐/等分只表达布局关系，不表达页面语境。
 */
import type { HTMLAttributes, ReactNode } from "react";

import styles from "./Stack.module.css";

/**
 * 纵向节奏档，只允许语义档、不允许像素：
 * - `section`：不同区块之间（24，--section-gap）；
 * - `group`：组内字段/行之间（16，--form-row-gap）；
 * - `field`：字段内部或紧邻控件之间（8，--field-label-gap）；
 * - `tight`：同一行内的附属信息（4，--sp-1）。
 */
export type StackGap = "section" | "group" | "field" | "tight";

/** 主轴方向：纵向（默认）或横向。 */
export type StackDirection = "vertical" | "horizontal";

/** 交叉轴对齐；`stretch` 是默认值，不输出 data 属性。 */
export type StackAlign = "stretch" | "start" | "center" | "end" | "baseline";

/** 主轴分布；`start` 是默认值，不输出 data 属性。 */
export type StackJustify = "start" | "center" | "end" | "between";

/** Stack 的宿主标签；内联行或可点击行需要非 `div` 宿主时使用。 */
export type StackTag = "div" | "span" | "button";

/** Stack 属性。 */
export interface StackProps extends HTMLAttributes<HTMLElement> {
  /** 宿主标签；默认 `div`。`button` 时自动补 `type="button"`。 */
  as?: StackTag;
  /** 主轴方向；默认纵向。 */
  direction?: StackDirection;
  /** 节奏档；必填，强制调用方选择语义档而不是继承隐式默认值。 */
  gap: StackGap;
  /** 横向是否换行；默认不换行。 */
  wrap?: boolean;
  /** 交叉轴对齐；默认 `stretch`。 */
  align?: StackAlign;
  /** 主轴分布；默认 `start`。 */
  justify?: StackJustify;
  /** 子项在主轴方向等分剩余空间（操作按钮行）；默认 false。 */
  grow?: boolean;
  /** 原生 button 的提交类型；仅 `as="button"` 时有意义，默认 `button`。 */
  type?: "button" | "submit" | "reset";
  /** 原生 button 的禁用态；仅 `as="button"` 时有意义。 */
  disabled?: boolean;
  children: ReactNode;
}

/**
 * 渲染线性堆叠容器。
 *
 * @param props 见 {@link StackProps}；`gap` 为必填语义档。
 * @returns 带 `data-direction` / `data-gap` 的宿主元素；间距只由 CSS Module 按
 *   `gap` 映射 token 产生，调用方不传像素、不传内联 spacing style。
 */
export function Stack({
  as = "div",
  direction = "vertical",
  gap,
  wrap = false,
  align = "stretch",
  justify = "start",
  grow = false,
  type,
  disabled,
  className,
  children,
  ...rest
}: StackProps) {
  const layoutProps = {
    ...rest,
    className: `${styles.root}${className ? ` ${className}` : ""}`,
    "data-direction": direction,
    "data-gap": gap,
    "data-wrap": wrap ? "1" : undefined,
    "data-align": align === "stretch" ? undefined : align,
    "data-justify": justify === "start" ? undefined : justify,
    "data-grow": grow ? "1" : undefined,
  };

  if (as === "button") {
    return (
      <button {...layoutProps} type={type ?? "button"} disabled={disabled}>
        {children}
      </button>
    );
  }
  if (as === "span") {
    return <span {...layoutProps}>{children}</span>;
  }
  return <div {...layoutProps}>{children}</div>;
}
