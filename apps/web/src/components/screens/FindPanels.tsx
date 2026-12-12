/**
 * 找物页的展示型视觉块（非交互）。
 *
 * 职责：页头检索方式徽标、发现页主视觉、AI 理解卡、行内提示条、加载提示卡与
 * 只读权限说明。视觉（颜色/字体/圆角/阴影/间距/宽屏变体）全部在本组件的
 * CSS Module 内，页面只负责这些块的出现顺序与容器布局。
 *
 * 页脚隐私说明不再作为常驻第三块：AI 能力/隐私说明移动到「家庭 → AI 与隐私」，
 * 页脚内容不参与首屏层级竞争。
 *
 * 边界：不判定检索状态、不读取路由或查询对象——状态与文案由 `FindScreen` 依据
 * `findPageState` 计算后传入；不承载交互（可点动作在 FindToolbar/FindResultCard）。
 *
 * 依赖方向：components → lib/icons；不导入 screens 或数据层。
 *
 * 关键不变量：
 * - 宽屏差异只由内容容器查询 `@container app (min-width: 900px)`（iPad 横屏 / PC
 *   的内容宽度档）触发，手机与 iPad 竖屏不进入；
 * - `find-hero` 保留为稳定钩子类：e2e scroll-audit 以 `.find-hero` 定位首个内容块；
 * - 所有 `data-testid` 保持既有锚点不变。
 */
import type { ReactNode } from "react";

import { Icon, type IconName } from "../../lib/icons";

import styles from "./FindPanels.module.css";

/** 页头徽标色调：ai 表示 AI 参与理解，plain 表示仅关键词。 */
export type FindBadgeTone = "ai" | "plain";

/**
 * 页头检索方式徽标。
 *
 * @param props tone 语义色调；text 徽标文案。
 * @returns 输出 `data-tone` 的 `<span>`；页面页头在手机端隐藏，桌面端由壳层宽屏规则展示。
 */
export function FindAiBadge({ tone, text }: { tone: FindBadgeTone; text: string }) {
  return (
    <span className={styles.badge} data-tone={tone} data-testid="find-ai-badge">
      <Icon name="sparkle" size={13} strokeWidth={2} />
      {text}
    </span>
  );
}

/**
 * 找物发现页主视觉。
 *
 * @param props mode 当前检索方式，决定标题与说明文案。
 * @returns 根节点同时带组件局部类与 `find-hero` 稳定钩子类。
 */
export function FindHero({ mode }: { mode: "ai" | "keyword" }) {
  return (
    <div className={`${styles.hero} find-hero`}>
      <div className={styles.heroGlyph} aria-hidden="true">
        <Icon name="sparkle" size={48} strokeWidth={1.4} />
      </div>
      <div className={styles.heroTitle}>
        {mode === "ai" ? "用一句话说出你在找什么" : "不用记得柜子，记得东西就行"}
      </div>
      <div className={styles.heroCaption}>
        {mode === "ai"
          ? "描述物品或用途即可检索；失败时也会给出原因。"
          : "输入物品名、别名或分类；命中卡会给出完整位置与进入柜体的位置链接。"}
      </div>
    </div>
  );
}

/** AI 理解卡入参：文案由页面从检索结果归一后传入，组件不解析业务对象。 */
export interface FindAiCardProps {
  /** 卡头徽标语义：ai 参与排序时为 ai，否则显示降级外观。 */
  badgeTone: FindBadgeTone;
  /** 卡头徽标文案。 */
  heading: string;
  /** 卡头右侧说明（意图/置信度或匹配方式）。 */
  meta: string;
  /** 可选的 AI 答案段落；关键词路径不传。 */
  answer?: string | null;
  /** 意图关键词或匹配词。 */
  keywords: readonly string[];
  /** 命中数量，用于尾部事实说明。 */
  itemCount: number;
  /** 检索模式（写入 `data-mode` 供状态排查与测试）。 */
  mode: string;
}

/**
 * AI 理解卡 / 关键词理解卡。
 *
 * @param props 见 {@link FindAiCardProps}。
 * @returns 带 `data-testid="find-ai-card"` 的卡片；AI 答案段落仅在提供时渲染。
 */
export function FindAiCard({ badgeTone, heading, meta, answer, keywords, itemCount, mode }: FindAiCardProps) {
  return (
    <div className={styles.aiCard} data-testid="find-ai-card" data-mode={mode}>
      <div className={styles.aiHead}>
        <span className={styles.aiBadge} data-off={badgeTone === "ai" ? undefined : "1"}>
          <Icon name="sparkle" size={12} strokeWidth={2.2} />
          {heading}
        </span>
        <span className={styles.aiConfidence}>{meta}</span>
      </div>
      {answer && (
        <p className={styles.aiAnswer} data-testid="find-ai-answer">
          {answer}
        </p>
      )}
      {keywords.length > 0 && (
        <div className={styles.aiChips}>
          {keywords.map((keyword) => (
            <span key={keyword} className={styles.aiChip}>
              {keyword}
            </span>
          ))}
        </div>
      )}
      <p className={styles.aiAnswer}>找到 {itemCount} 件物品；点「带我去」可在柜体场景中定位。</p>
    </div>
  );
}

/** 行内提示条色调：普通说明或用户主动退出 AI 的持续标注。 */
export type FindNoticeTone = "plain" | "manual";

/**
 * 找物页行内提示条（离线说明 / 已退出 AI 标注）。
 *
 * @param props icon 前置图标；tone 语义色调；testId 稳定选择器。
 * @returns 单行提示 `<div>`；文案由调用方提供，组件不写第二份文案。
 */
export function FindNotice({
  icon,
  tone = "plain",
  testId,
  children,
}: {
  icon: IconName;
  tone?: FindNoticeTone;
  testId: string;
  children: string;
}) {
  return (
    <div className={styles.notice} data-tone={tone} role="status" data-testid={testId}>
      <Icon name={icon} size={14} strokeWidth={2} />
      {children}
    </div>
  );
}

/**
 * 检索加载提示卡（AI 理解 / 关键词检索中的事实说明）。
 *
 * @param props children 加载说明文案（页面可带当前检索词）。
 * @returns 带 `role="status"` 的提示卡。
 */
export function FindLoading({ children }: { children: ReactNode }) {
  return (
    <div className={styles.loading} role="status" data-testid="find-loading">
      {children}
    </div>
  );
}

/** 只读成员的生成模型权限说明。 */
export function FindPermissionNote() {
  return (
    <p className={styles.permission} data-testid="find-model-permission" role="status">
      <Icon name="shield" size={13} strokeWidth={2} />
      你是只读成员：可以查看结果与位置，但不能为物品生成模型。
    </p>
  );
}
