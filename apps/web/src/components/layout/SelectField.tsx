/**
 * SelectField：受控单选（可搜索 combobox 变体）。
 *
 * 用于「只能从已知集合取值」的设置：自由文本永不回写，确认只能来自列表项，
 * 因此页面不需要再为任意输入写一遍校验；当前值不在选项集时仍会作为临时选项展示，
 * 避免别人设置过的合法值被静默改写。
 *
 * 无障碍：触发器是 labelable 的 button（FormField 的 label 通过 htmlFor 关联），
 * 展开后由搜索框承担 aria-activedescendant 与方向键导航，Esc 关闭。
 */
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from "react";

import { Icon } from "../../lib/icons";
import { matchesSelectQuery } from "./controls-math";

import styles from "./SelectField.module.css";

export interface SelectFieldOption {
  value: string;
  label: string;
  /** 选项副文案（例如时区的中文名/说明），也参与搜索。 */
  hint?: string;
  /** 额外搜索词（中文名、别名）。 */
  keywords?: string;
}

export interface SelectFieldProps {
  /** 触发器 id，与 FormField 的 htmlFor 对应。 */
  id?: string;
  value: string;
  options: readonly SelectFieldOption[];
  /** 可访问名称（同时作为搜索框前缀）。 */
  label: string;
  placeholder?: string;
  disabled?: boolean;
  invalid?: boolean;
  /** 无匹配项时的提示。 */
  emptyText?: string;
  testId?: string;
  onChange: (value: string) => void;
}

export function SelectField({
  id,
  value,
  options: baseOptions,
  label,
  placeholder,
  disabled = false,
  invalid = false,
  emptyText = "没有匹配项",
  testId,
  onChange,
}: SelectFieldProps) {
  const reactId = useId();
  const baseId = id ?? `select-${reactId}`;
  const listId = `${baseId}-list`;
  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);

  // 当前值不在选项集时补一个临时选项：既不丢值，也不允许把它改成任意文本。
  const options = useMemo(() => {
    if (value.length === 0 || baseOptions.some((option) => option.value === value)) {
      return baseOptions;
    }
    return [{ value, label: value, hint: "当前值（不在常用列表）" }, ...baseOptions];
  }, [baseOptions, value]);

  const selected = options.find((option) => option.value === value) ?? null;
  const filtered = useMemo(
    () => options.filter((option) => matchesSelectQuery(option, query)),
    [options, query],
  );
  const activeOption = filtered[Math.min(activeIndex, Math.max(filtered.length - 1, 0))] ?? null;

  const close = () => {
    setOpen(false);
    setQuery("");
  };

  const openPanel = () => {
    const selectedIndex = options.findIndex((option) => option.value === value);
    setQuery("");
    setActiveIndex(selectedIndex >= 0 ? selectedIndex : 0);
    setOpen(true);
  };

  const choose = (option: SelectFieldOption) => {
    onChange(option.value);
    close();
    triggerRef.current?.focus();
  };

  // 点击组件外关闭；触发器与选项点击由组件自身处理。
  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target;
      if (target instanceof Node && !wrapperRef.current?.contains(target)) setOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [open]);

  const handleSearchKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Escape") {
      event.preventDefault();
      close();
      triggerRef.current?.focus();
      return;
    }
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (filtered.length === 0) return;
      const direction = event.key === "ArrowDown" ? 1 : -1;
      setActiveIndex((current) => Math.min(filtered.length - 1, Math.max(0, current + direction)));
      return;
    }
    if (event.key === "Enter" && activeOption) {
      event.preventDefault();
      choose(activeOption);
      return;
    }
    if (event.key === "Tab") close();
  };

  return (
    <div
      ref={wrapperRef}
      className={styles.root}
      data-open={open ? "1" : "0"}
      data-disabled={disabled ? "1" : "0"}
      data-invalid={invalid ? "1" : "0"}
      data-testid={testId}
    >
      <button
        ref={triggerRef}
        type="button"
        id={baseId}
        className={styles.trigger}
        aria-label={label}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        aria-invalid={invalid || undefined}
        disabled={disabled}
        onClick={() => (open ? close() : openPanel())}
      >
        <span
          className={`${styles.value} ${selected ? "" : styles.placeholder}`}
        >
          {selected?.label ?? placeholder ?? "请选择"}
        </span>
        <span className={styles.chevron} aria-hidden="true">
          <Icon name="chevronDown" size={12} strokeWidth={1.8} />
        </span>
      </button>

      {open && (
        <div className={styles.panel}>
          <div className={styles.search}>
            <Icon name="search" size={14} strokeWidth={2} />
            <input
              id={`${baseId}-search`}
              className={styles.searchInput}
              type="search"
              role="searchbox"
              autoComplete="off"
              spellCheck={false}
              placeholder={`搜索${label}`}
              aria-label={`搜索${label}`}
              aria-controls={listId}
              aria-activedescendant={
                activeOption ? `${listId}-${filtered.indexOf(activeOption)}` : undefined
              }
              value={query}
              autoFocus
              onChange={(event) => {
                setQuery(event.target.value);
                setActiveIndex(0);
              }}
              onKeyDown={handleSearchKeyDown}
            />
          </div>
          <ul className={styles.list} id={listId} role="listbox" aria-label={label}>
            {filtered.map((option, index) => (
              <li
                key={option.value}
                id={`${listId}-${index}`}
                role="option"
                aria-selected={option.value === value}
                className={styles.option}
                data-active={index === activeIndex ? "1" : undefined}
                data-testid={testId ? `${testId}-option-${option.value}` : undefined}
                // 选项在 mousedown 时保持搜索框焦点，click 才不会被 blur 打断。
                onMouseDown={(event) => event.preventDefault()}
                onMouseEnter={() => setActiveIndex(index)}
                onClick={() => choose(option)}
              >
                <span className={styles.optionText}>
                  <span className={styles.optionLabel}>{option.label}</span>
                  {option.hint && <span className={styles.optionHint}>{option.hint}</span>}
                </span>
                {option.value === value && (
                  <span className={styles.optionCheck} aria-hidden="true">
                    <Icon name="check" size={14} strokeWidth={2.2} />
                  </span>
                )}
              </li>
            ))}
            {filtered.length === 0 && (
              <li className={styles.empty} role="presentation">
                {emptyText}
              </li>
            )}
          </ul>
        </div>
      )}
    </div>
  );
}
