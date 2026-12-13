/**
 * SetupGuide：编号步骤引导块（开始使用 / 安装步骤等）。
 *
 * 只描述「序号 + 标题/说明 + 可选动作」的通用结构；是否展示为卡片、放在页面哪一段
 * 由调用方决定。视觉在 styles/content-blocks.css，页脚与区块间距仍在页面布局层。
 */
import type { ReactNode } from "react";

export interface SetupGuideStep {
  key: string;
  index: number | string;
  title: string;
  caption: string;
  /** 可选主操作（如「新建房间」）；没有动作时只展示说明。 */
  action?: ReactNode;
}

export interface SetupGuideProps {
  steps: readonly SetupGuideStep[];
  /** 无障碍组名（如「开始使用」「安装步骤」）。 */
  ariaLabel: string;
  className?: string;
  testId?: string;
}

export function SetupGuide({ steps, ariaLabel, className = "", testId }: SetupGuideProps) {
  return (
    <section className={`setup-guide ${className}`.trim()} aria-label={ariaLabel} data-testid={testId}>
      {steps.map((step) => (
        <div className="setup-guide__step" key={step.key}>
          <span className="setup-guide__index">{step.index}</span>
          <span className="setup-guide__body">
            <span className="setup-guide__title">{step.title}</span>
            <span className="setup-guide__caption">{step.caption}</span>
          </span>
          {step.action}
        </div>
      ))}
    </section>
  );
}
