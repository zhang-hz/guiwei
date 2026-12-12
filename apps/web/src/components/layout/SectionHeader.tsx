/**
 * SectionHeader：区块标题 + 可选单个文字动作的唯一结构。
 *
 * 职责：统一「区块标题 + 右侧查看全部/管理动作」的语义与 DOM，供 Home/Notifications
 * 等页面区块头复用，不再各自手写 `.section-header` 结构。
 *
 * 边界：不提供 className/style 逃生口——区块外边距与栅格由页面容器决定；
 * 标题层级固定 h2，页面级 h1 由 PageHeader 承担。
 *
 * 依赖方向：只依赖 React、共享图标与共享文字动作组件；不导入页面/feature 模块。
 *
 * 视觉来源：共享控件层 `.section-header*`；页面不直接书写区块头类名。
 */
import { Icon } from "../../lib/icons";

export interface SectionHeaderProps {
  /** 区块标题；必须可独立阅读。 */
  title: string;
  /** 右侧动作文案（如「全部物品」）；不传则不渲染动作。 */
  action?: string;
  /** 右侧动作回调。 */
  onAction?: () => void;
  /** 稳定选择器（测试与自动化用）。 */
  testId?: string;
}

/**
 * 渲染区块标题行。
 *
 * @param props 见 {@link SectionHeaderProps}。
 * @returns `<div>` + `<h2>` + 可选文字按钮；动作命中区由共享命中区规则扩展。
 */
export function SectionHeader({ title, action, onAction, testId }: SectionHeaderProps) {
  return (
    <div className="section-header" data-testid={testId}>
      <h2 className="section-header__title">{title}</h2>
      {action && (
        <button type="button" className="section-header__action" onClick={onAction}>
          {action}
          <Icon name="chevronRight" size={13} strokeWidth={2.2} />
        </button>
      )}
    </div>
  );
}
