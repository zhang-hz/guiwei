/**
 * 共享包装计量链编辑器：外/内/基础单位、1 外 = N 内、1 内 = N 基础、计量基准、清空。
 *
 * 约束：只负责渲染与上报草稿字符串；「全空 = 未设置 / 清空 = null」与范围校验由
 * `features/item/packaging.ts` 统一解析，管理台与客户端共用同一值域与错误文案。
 */
import type { PackagingDraft } from "../../features/item/packaging";
import { Button } from "../ui/Button";

import styles from "./PackagingEditor.module.css";

export interface PackagingEditorProps {
  value: PackagingDraft;
  onChange: (next: PackagingDraft) => void;
  disabled?: boolean;
  error?: string;
  /** testid 前缀：管理台 `admin-item-editor-packaging`、客户端 `add-packaging`。 */
  testIdPrefix: string;
}

export function PackagingEditor({ value, onChange, disabled = false, error, testIdPrefix }: PackagingEditorProps) {
  const set = (patch: Partial<PackagingDraft>) => onChange({ ...value, ...patch });
  return (
    <div className={styles.root} data-testid={testIdPrefix}>
      <div className={styles.row}>
        {(
          [
            ["outer", "外包装", "箱"],
            ["inner", "内包装", "包"],
            ["base", "基础单位", "个"],
          ] as const
        ).map(([key, label, placeholder]) => (
          <label className={styles.item} key={key}>
            <span className={styles.label}>{label}</span>
            <input
              className="form-input"
              maxLength={10}
              value={value[key]}
              placeholder={placeholder}
              disabled={disabled}
              data-testid={`${testIdPrefix}-${key}`}
              aria-label={label}
              onChange={(event) => set({ [key]: event.target.value } as Partial<PackagingDraft>)}
            />
          </label>
        ))}
      </div>
      <div className={styles.row}>
        <label className={styles.item}>
          <span className={styles.label}>1 外包装 = ? 内包装</span>
          <input
            className="form-input"
            inputMode="numeric"
            value={value.perOuter}
            placeholder="如 6"
            disabled={disabled}
            data-testid={`${testIdPrefix}-per-outer`}
            onChange={(event) => set({ perOuter: event.target.value })}
          />
        </label>
        <label className={styles.item}>
          <span className={styles.label}>1 内包装 = ? 基础单位</span>
          <input
            className="form-input"
            inputMode="numeric"
            value={value.perInner}
            placeholder="如 2"
            disabled={disabled}
            data-testid={`${testIdPrefix}-per-inner`}
            onChange={(event) => set({ perInner: event.target.value })}
          />
        </label>
        <label className={styles.item}>
          <span className={styles.label}>计量基准</span>
          <select
            className="form-select"
            value={value.level}
            disabled={disabled}
            data-testid={`${testIdPrefix}-level`}
            onChange={(event) =>
              set({ level: event.target.value as PackagingDraft["level"] })
            }
          >
            <option value="">未设置</option>
            <option value="outer">外包装</option>
            <option value="inner">内包装</option>
            <option value="base">基础单位</option>
          </select>
        </label>
      </div>
      <div className={styles.actions}>
        <Button variant="ghost" size="sm" disabled={disabled} testId={`${testIdPrefix}-clear`} onClick={() => onChange({ outer: "", inner: "", base: "", perOuter: "", perInner: "", level: "" })}>
          清空包装
        </Button>
        <span className={styles.hint}>清空后保存即移除包装信息；只填一部分不会保存。</span>
      </div>
      {error && (
        <p className="form-field__error" role="alert" data-testid={`${testIdPrefix}-error`}>
          {error}
        </p>
      )}
    </div>
  );
}
