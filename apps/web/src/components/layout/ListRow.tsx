/**
 * ListRow：列表行原语（行首视觉 + 主体 + 尾部动作）。
 *
 * 消费者：房间管理的可拖拽排序行、找物结果行、提醒中心通知行。行结构、分隔线
 * 与紧凑密度来自 L1 `.list-row` / `.list-group`，页面只提供内容与动作，不再自己
 * 拼 `display:flex` 行骨架或写行内视觉。
 *
 * 根节点透传 HTML 属性：拖拽排序、`data-*` 标注等列表能力由消费页面声明，
 * 组件不读取路由/页面名，也不为某个页面新增变体。
 */
import type { HTMLAttributes, ReactNode } from "react";

export interface ListRowProps extends Omit<HTMLAttributes<HTMLDivElement>, "title" | "children"> {
  /** 行首视觉：图标、缩略图或色点；尺寸/材质由传入节点的 L1 类决定。 */
  leading?: ReactNode;
  /** 单行标题；复杂主体（多行元信息、自定义布局）改用 children。 */
  title?: ReactNode;
  /** 次要说明；单行截断，完整文本由调用方通过 title 属性提供。 */
  caption?: ReactNode;
  /** 自定义主体内容；提供时替代 title/caption 的默认结构。 */
  children?: ReactNode;
  /** 尾部动作或值；行内动作按钮由调用方提供可访问名称。 */
  trailing?: ReactNode;
  /** 稳定选择器（自动化与组件测试用）。 */
  testId?: string;
}

export function ListRow({
  leading,
  title,
  caption,
  children,
  trailing,
  testId,
  className = "",
  ...rest
}: ListRowProps) {
  const body =
    children ??
    (title !== undefined || caption !== undefined ? (
      <>
        {title !== undefined && (
          <span className="list-row__title" title={typeof title === "string" ? title : undefined}>
            {title}
          </span>
        )}
        {caption !== undefined && (
          <span className="list-row__caption" title={typeof caption === "string" ? caption : undefined}>
            {caption}
          </span>
        )}
      </>
    ) : null);

  return (
    <div className={`list-row ${className}`.trim()} data-testid={testId} {...rest}>
      {leading}
      {body !== null && <div className="list-row__body">{body}</div>}
      {trailing !== undefined && <div className="list-row__trailing">{trailing}</div>}
    </div>
  );
}
