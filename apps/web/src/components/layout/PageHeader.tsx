/**
 * PageHeader：tab 页固定页头的唯一结构。
 *
 * 标题层级是「页面级 display > 区块 title-3 > 卡片 headline/body」的起点：
 * 页面只提供文案、动作与密度，字号/行高/字重/字距在 L1 page-head.css 成对消费 token。
 *
 * density 是通用密度档，不按页面命名：
 * - regular：常规呼吸（家庭、空间等阅读型页面）；
 * - compact：首屏内容多、需要把空间让给下方工具的页面（首页、找物）。
 * 两种密度各有 ≥2 个使用点，禁止拿「home/find」之类页面名当变体。
 */
import type { ReactNode } from "react";

export type PageHeaderDensity = "regular" | "compact";

export interface PageHeaderProps {
  title: ReactNode;
  /** 标题上方的语义说明（日期、家庭名、检索范围等）。 */
  caption?: ReactNode;
  /** 标题下方的补充说明；不要放长正文。 */
  description?: ReactNode;
  /** 右侧动作槽（1–2 个 44×44 控件、头像或状态徽标）。 */
  actions?: ReactNode;
  density?: PageHeaderDensity;
  /** 标题语义级别；tab 页默认 h1。 */
  headingLevel?: 1 | 2;
  className?: string;
  testId?: string;
}

export function PageHeader({
  title,
  caption,
  description,
  actions,
  density = "regular",
  headingLevel = 1,
  className = "",
  testId,
}: PageHeaderProps) {
  const Heading = headingLevel === 2 ? "h2" : "h1";
  return (
    <header
      className={`page-head ${className}`.trim()}
      data-density={density}
      data-testid={testId}
    >
      <div className="page-head__text">
        {caption && <div className="page-head__caption">{caption}</div>}
        <Heading className="page-head__title">{title}</Heading>
        {description && <p className="page-head__description">{description}</p>}
      </div>
      {actions && <div className="page-head__actions">{actions}</div>}
    </header>
  );
}
