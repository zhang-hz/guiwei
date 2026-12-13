/**
 * 搜索输入原语（客户端共享）。
 *
 * 职责：搜索启动器（跳转 `/find`）与受控 `SearchField`（图标 + 清除 + 可选框内提交动作 +
 * 可选语音按钮）。视觉来自 L1 `.search*` 类（navigation.css），本文件只组合结构与交互。
 *
 * 边界：不发起检索、不持有检索状态；模式/提交/刷新语义由调用方（如找物页工具栏）决定。
 * 依赖方向：只依赖 React、lib/icons 与全局控件层；不导入页面/feature/数据层。
 *
 * 关键不变量：
 * - `submitLabel` 是「检索词已变更」时才出现的框内提交动作，避免行尾第三个按钮挤压输入框；
 * - 清除/提交/语音按钮的 44pt 命中区由 L1 `.tap-target` 与控件层统一提供，组件不写尺寸魔数。
 */
import { useRef } from "react";
import { useNavigate } from "react-router-dom";
import { Icon } from "../lib/icons";

/**
 * 搜索启动器：首页/空间等页面的入口按钮，点击进入找物页。
 *
 * @param props.hint 占位提示文案（默认「找东西、柜子、位置」）。
 * @returns 可点击的玻璃胶囊按钮；不持有检索状态。
 */
export function SearchLauncher({ hint = "找东西、柜子、位置" }: { hint?: string }) {
  const navigate = useNavigate();
  return (
    <button className="search-launcher glass" onClick={() => navigate("/find")}>
      <span className="search-launcher__glyph">
        <Icon name="search" size={18} strokeWidth={2} />
      </span>
      <span className="search-launcher__hint">{hint}</span>
    </button>
  );
}

/**
 * 受控搜索输入框（共享控件）。
 *
 * @param props.value 当前检索词（受控）。
 * @param props.onChange 输入变化回调。
 * @param props.onSubmit Enter 或框内提交动作触发；不传时 Enter 不提交。
 * @param props.submitLabel 框内提交动作文案；仅在检索词已变更（dirty）时由调用方传入。
 * @param props.onMic 可选语音入口；不传不渲染。
 * @param props.autoFocus 首次进入自动聚焦（有既有检索词时调用方应传 false）。
 * @param props.placeholder 占位文案。
 * @param props.listening 语音监听中（只影响图标态）。
 * @param props.testId 根节点稳定选择器。
 * @returns 玻璃搜索框节点；清除按钮在 value 非空时出现。
 */
export function SearchField({
  value,
  onChange,
  onSubmit,
  submitLabel,
  onMic,
  autoFocus = false,
  placeholder = "找东西、柜子、位置",
  listening = false,
  testId,
}: {
  value: string;
  onChange: (value: string) => void;
  onSubmit?: () => void;
  submitLabel?: string;
  onMic?: () => void;
  autoFocus?: boolean;
  placeholder?: string;
  listening?: boolean;
  testId?: string;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  return (
    <div className={`search glass ${listening ? "is-listening" : ""}`} data-testid={testId}>
      <span className="search__glyph">
        <Icon name="search" size={18} strokeWidth={2} />
      </span>
      <input
        ref={inputRef}
        className="search__input"
        value={value}
        autoFocus={autoFocus}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter") onSubmit?.();
        }}
        placeholder={placeholder}
        enterKeyHint="search"
        autoComplete="off"
        autoCorrect="off"
        autoCapitalize="none"
        spellCheck={false}
        aria-label="搜索"
      />
      {value.length > 0 && (
        <button
          className="search__clear"
          onClick={() => {
            onChange("");
            inputRef.current?.focus();
          }}
          aria-label="清除"
        >
          <Icon name="close" size={14} strokeWidth={2.4} />
        </button>
      )}
      {submitLabel !== undefined && onSubmit !== undefined && (
        <button
          type="button"
          className="search__submit tap-target"
          onClick={onSubmit}
          data-testid="search-submit"
        >
          {submitLabel}
        </button>
      )}
      {onMic && (
        <button
          className="search__mic"
          data-testid="search-mic"
          onClick={onMic}
          aria-label="语音搜索（P1 未开放）"
        >
          <Icon name={listening ? "wave" : "mic"} size={19} strokeWidth={1.9} />
        </button>
      )}
    </div>
  );
}
