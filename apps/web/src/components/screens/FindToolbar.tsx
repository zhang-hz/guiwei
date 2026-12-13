/**
 * 找物页工具栏与建议词（交互）。
 *
 * 职责：检索方式切换（共享 `Segmented`）、搜索行（搜索框 + 扫码）与建议词 chip 列表
 * （AI 示例 / 关键词建议 / 空结果建议）。视觉（选中片、chip 附加说明、文字动作颜色）
 * 来自共享控件与组件 CSS Module，页面只负责工具栏在内容列中的顺序。
 *
 * 边界：不维护检索状态——模式、检索词、提交与刷新全部由 `FindScreen` 受控传入；
 * 不发起请求，不解析检索结果。
 *
 * 依赖方向：components → `components/layout/Segmented`（分段唯一公共入口）、
 * `components/GlassSearch`（共享搜索框）、`components/ui/IconButton`、
 * `components/layout/ChipsScroller`、lib/icons；不导入数据层。
 *
 * 关键不变量：
 * - 检索方式用共享 Segmented（role=tablist + aria-selected），不再自造分段视觉；
 * - 「重新检索」是搜索框内的 dirty 提交动作（`SearchField.submitLabel`），不占行尾第三列；
 * - 扫码固定 44×44 且在搜索行内，不挤压输入框；建议词 chip 视觉来自控件层。
 */
import { SearchField } from "../GlassSearch";
import { IconButton } from "../ui/IconButton";
import { ChipsScroller, Segmented } from "../layout";
import { Icon, type IconName } from "../../lib/icons";

import styles from "./FindToolbar.module.css";

/** 检索方式。 */
export type FindMode = "ai" | "keyword";

/** 工具栏受控属性。 */
export interface FindToolbarProps {
  /** 当前检索方式。 */
  mode: FindMode;
  /** 切换检索方式；由页面决定是否清理「已退出 AI」标注。 */
  onModeChange: (mode: FindMode) => void;
  /** 受控检索词。 */
  query: string;
  /** 检索词变化。 */
  onQueryChange: (value: string) => void;
  /** 提交检索（Enter 或搜索框内提交动作）。 */
  onSubmit: () => void;
  /** 首次进入自动聚焦搜索框。 */
  autoFocus?: boolean;
  /** 搜索框占位文案；随检索方式变化。 */
  placeholder: string;
  /** 检索词已变更（dirty）：此时才在搜索框内显示「重新检索」。 */
  showRefresh: boolean;
  /** 重新检索禁用态（请求中）。 */
  refreshDisabled: boolean;
  /** 打开标签扫码（找物页第二入口；主入口在首页搜索行，二者同文案同目标）。 */
  onScanCode?: () => void;
}

/** 检索方式分段选项（共享 Segmented）。 */
const MODE_OPTIONS = [
  { value: "ai" as const, label: "AI 找物", icon: "sparkle" as const },
  { value: "keyword" as const, label: "关键词", icon: "search" as const },
];

/**
 * 渲染找物工具栏：检索方式切换 + 搜索框 + 扫码。
 *
 * @param props 见 {@link FindToolbarProps}。
 * @returns 根节点保留稳定类 `find-toolbar`，其纵向栅格由页面 CSS 负责。
 */
export function FindToolbar({
  mode,
  onModeChange,
  query,
  onQueryChange,
  onSubmit,
  autoFocus = false,
  placeholder,
  showRefresh,
  refreshDisabled,
  onScanCode,
}: FindToolbarProps) {
  return (
    <div className="find-toolbar">
      <Segmented
        options={MODE_OPTIONS}
        value={mode}
        onChange={onModeChange}
        testIdPrefix="find-mode"
        ariaLabel="检索方式"
      />

      <div className="find-head">
        <SearchField
          value={query}
          onChange={onQueryChange}
          onSubmit={onSubmit}
          submitLabel={showRefresh && !refreshDisabled ? "重新检索" : undefined}
          autoFocus={autoFocus}
          placeholder={placeholder}
          testId="find-search"
        />
        {onScanCode && (
          <span className={styles.scanSlot}>
            <IconButton
              label="扫标签找位置"
              icon="scan"
              tone="ghost"
              size="md"
              onClick={onScanCode}
              testId="find-scan-code"
            />
          </span>
        )}
      </div>
    </div>
  );
}

/** 单条建议词。 */
export interface FindSuggestion {
  /** 稳定 React key。 */
  key: string;
  /** 点击后填入并提交的检索词。 */
  text: string;
  /** 前置图标（历史词用搜索、AI 示例用星芒）。 */
  icon?: IconName;
  /** 右侧次要说明（建议词来源）。 */
  typeLabel?: string;
  /** 稳定测试选择器。 */
  testId?: string;
}

/** 建议词列表受控属性。 */
export interface FindSuggestionChipsProps {
  /** 建议词；为空时不渲染任何节点。 */
  items: readonly FindSuggestion[];
  /** 点击建议词。 */
  onPick: (text: string) => void;
  /** 列表稳定选择器。 */
  testId: string;
  /** 是否放进横向滚动容器（关键词建议用；AI 示例与空结果建议用普通换行）。 */
  scroll?: boolean;
}

/**
 * 渲染建议词 chip 列表。
 *
 * @param props 见 {@link FindSuggestionChipsProps}。
 * @returns 普通换行列表或 `ChipsScroller` 包裹的横向列表。
 */
export function FindSuggestionChips({ items, onPick, testId, scroll = false }: FindSuggestionChipsProps) {
  const chips = items.map((item) => {
    // 普通建议词沿用共享 `.chip` 的默认尺寸；带图标/来源说明的建议词才补找物页的行内间距。
    const decorated = item.icon !== undefined || item.typeLabel !== undefined;
    return (
      <button
        key={item.key}
        type="button"
        className={decorated ? `chip ${styles.suggestion}` : "chip"}
        onClick={() => onPick(item.text)}
        data-testid={item.testId}
      >
        {item.icon && <Icon name={item.icon} size={13} strokeWidth={2} />}
        {decorated ? <span>{item.text}</span> : item.text}
        {item.typeLabel && <span className={styles.suggestionType}>{item.typeLabel}</span>}
      </button>
    );
  });
  if (scroll) {
    return (
      <ChipsScroller label="建议搜索词" testId={testId}>
        {chips}
      </ChipsScroller>
    );
  }
  return (
    <div className="find-suggestions" data-testid={testId}>
      {chips}
    </div>
  );
}
