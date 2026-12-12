/**
 * 共享标签编辑器：chips + 输入 + Enter/逗号添加；去重、单标签长度与总数上限由调用方传入。
 *
 * 客户端与管理台共用同一实现与值域（字符串数组，顺序即展示顺序）；不在此处写业务白名单。
 */
import { useState, type KeyboardEvent } from "react";

import { Icon } from "../../lib/icons";

import styles from "./TagEditor.module.css";

export interface TagEditorProps {
  value: readonly string[];
  onChange: (tags: string[]) => void;
  /** 预设标签（可选）；点击即添加/移除，输入自定义标签同样受上限约束。 */
  options?: readonly string[];
  disabled?: boolean;
  maxCount?: number;
  maxLength?: number;
  /** 根 testid；输入派生 `${testIdPrefix}-input`、添加按钮 `-add`、chip 删除 `-remove-<tag>`。 */
  testIdPrefix?: string;
}

function normalizeTag(raw: string, maxLength: number): string {
  return raw.trim().slice(0, maxLength);
}

/**
 * 计算添加一个标签后的值（Enter/逗号、点击选项、添加按钮共用同一规则）。
 * 返回原数组表示未变化：空串、重复、达到数量上限。
 */
export function nextTags(
  value: readonly string[],
  raw: string,
  limits: { maxCount: number; maxLength: number },
): string[] {
  const tag = normalizeTag(raw, limits.maxLength);
  if (tag.length === 0 || value.includes(tag) || value.length >= limits.maxCount) return [...value];
  return [...value, tag];
}

export function TagEditor({
  value,
  onChange,
  options = [],
  disabled = false,
  maxCount = 20,
  maxLength = 20,
  testIdPrefix = "tag-editor",
}: TagEditorProps) {
  const [text, setText] = useState("");
  const add = (raw: string) => {
    if (disabled) return;
    const next = nextTags(value, raw, { maxCount, maxLength });
    if (next.length === value.length) return;
    onChange(next);
    setText("");
  };
  const remove = (tag: string) => {
    if (disabled) return;
    onChange(value.filter((entry) => entry !== tag));
  };
  const hint = maxCount ? `最多 ${maxCount} 个标签` : undefined;
  return (
    <div className={styles.root} data-testid={testIdPrefix} data-count={value.length}>
      {value.length > 0 && (
        <div className={styles.chips}>
          {value.map((tag) => (
            <span className="chip chip--tinted" key={tag} data-testid={`${testIdPrefix}-chip-${tag}`}>
              {tag}
              <button
                type="button"
                className={styles.remove}
                aria-label={`移除标签 ${tag}`}
                disabled={disabled}
                data-testid={`${testIdPrefix}-remove-${tag}`}
                onClick={() => remove(tag)}
              >
                <Icon name="close" size={11} strokeWidth={2.2} />
              </button>
            </span>
          ))}
        </div>
      )}
      <div className={styles.inputRow}>
        <input
          className="form-input"
          value={text}
          maxLength={maxLength}
          placeholder={hint ? `输入标签后回车，可用逗号分隔（${hint}）` : "输入标签后回车，可用逗号分隔"}
          disabled={disabled || value.length >= maxCount}
          data-testid={`${testIdPrefix}-input`}
          onChange={(event) => setText(event.target.value)}
          onKeyDown={(event: KeyboardEvent<HTMLInputElement>) => {
            if (event.key === "Enter" || event.key === ",") {
              event.preventDefault();
              add(text);
            }
          }}
        />
        <button
          type="button"
          className="btn btn--ghost btn--sm"
          disabled={disabled || text.trim().length === 0 || value.length >= maxCount}
          data-testid={`${testIdPrefix}-add`}
          onClick={() => add(text)}
        >
          添加
        </button>
      </div>
      {options.length > 0 && (
        <div className={styles.options} role="group" aria-label="标签选项">
          {options.map((option) => (
            <button
              key={option}
              type="button"
              className={`chip ${value.includes(option) ? "chip--tinted" : ""}`}
              disabled={disabled}
              aria-pressed={value.includes(option)}
              data-testid={`${testIdPrefix}-option-${option}`}
              onClick={() => (value.includes(option) ? remove(option) : add(option))}
            >
              {option}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
