/**
 * SearchField：列表/目录页搜索框的唯一公共入口。
 *
 * 职责：在 Input 之上固定搜索语义（type=search、enterKeyHint=search、关闭自动补全/
 * 拼写纠正）与 Enter 提交；`label` 默认「搜索」，供读屏使用。
 *
 * 边界：不做防抖/请求（由 feature 层负责）；不提供 className/style 逃生口。
 * 依赖方向：components/fields → Input；不导入页面/feature。
 */
import { Input } from "./Input";

export interface SearchFieldProps {
  /** 受控搜索词。 */
  value: string;
  /** 输入变化回调。 */
  onChange: (value: string) => void;
  /** Enter 提交回调；不传则只受控输入。 */
  onSubmit?: () => void;
  /** 无障碍名称；默认「搜索」。 */
  label?: string;
  placeholder?: string;
  disabled?: boolean;
  /** 稳定选择器（测试与自动化用）。 */
  testId?: string;
}

/**
 * 渲染一个搜索输入。
 *
 * @param props 见 {@link SearchFieldProps}。
 * @returns 带搜索语义与 Enter 提交的受控输入。
 */
export function SearchField({
  value,
  onChange,
  onSubmit,
  label = "搜索",
  placeholder,
  disabled = false,
  testId,
}: SearchFieldProps) {
  return (
    <Input
      label={label}
      value={value}
      onChange={onChange}
      type="search"
      placeholder={placeholder}
      disabled={disabled}
      autoComplete="off"
      enterKeyHint="search"
      inputMode="search"
      testId={testId}
      onKeyDown={(event) => {
        if (event.key === "Enter" && onSubmit) {
          event.preventDefault();
          onSubmit();
        }
      }}
    />
  );
}
