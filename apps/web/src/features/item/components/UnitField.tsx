/**
 * 物品计量单位字段：常用单位下拉 + 「其它单位」自由输入。
 *
 * 职责：把单位从纯自由文本收敛为「可枚举 + 可自定义」的受控输入：
 * - 常用单位来自 `ITEM_UNIT_OPTIONS`，减少「瓶装/瓶」这类同义漂移；
 * - 选择「其它单位…」后展开文本输入（1–10 字符），保留既有任意单位值；
 * - 库存型物品的单位由库存维护，此时只读展示并说明原因。
 *
 * 边界：
 * - 不引入单位换算/库存语义（库存与包装计量在 inventory / packaging 层）；
 * - 不负责校验文案：`error` 由页面按 `validateAddItemDraft` 传入；
 * - 只读原因由调用方传入 `lockedReason`，组件不判断权限/联网。
 *
 * 依赖方向：features/item/components → components/layout（FormField）+ features/item/options；
 * 不依赖页面。
 *
 * 关键不变量：
 * - 值域始终保持 1–10 字符字符串；选「其它单位」先清空再输入，不静默保留旧值；
 * - 下拉显示值由当前值是否为常用单位决定，外部回填后自动回到正确档位。
 */
import { useEffect, useId, useState } from "react";

import { FormField } from "../../../components/layout";

import styles from "./UnitField.module.css";
import { ITEM_UNIT_CUSTOM, ITEM_UNIT_OPTIONS } from "../options";

/** 单位最大长度（与 `validateAddItemDraft` 的 10 字符规则一致）。 */
const UNIT_MAX = 10;

export interface UnitFieldProps {
  /** 当前单位值（1–10 字符；编辑回填时可能是任意既有单位）。 */
  value: string;
  /** 值变化；只在用户操作时触发。 */
  onChange: (value: string) => void;
  /** 字段错误（保存/实时校验结果）。 */
  error?: string | null;
  /** 只读原因（库存型物品）：提供时禁用输入并展示原因。 */
  lockedReason?: string | null;
  /** 补充说明；默认提示可用常用单位。 */
  hint?: string;
  /** 稳定选择器前缀；默认 `add-unit`。下拉/只读输入用该 testid，自定义输入派生 `-custom`。 */
  testId?: string;
}

/**
 * 渲染单位字段。
 *
 * @param props 见 {@link UnitFieldProps}。
 * @returns FormField（label=单位）+ 下拉/自定义输入。
 */
export function UnitField({
  value,
  onChange,
  error,
  lockedReason = null,
  hint = "选常用单位，或「其它单位」手填 1–10 字",
  testId = "add-unit",
}: UnitFieldProps) {
  const fallbackId = useId();
  const selectId = `${testId}-select-${fallbackId}`;
  const inputId = `${testId}-custom-${fallbackId}`;
  const locked = Boolean(lockedReason);
  const presetValues: readonly string[] = ITEM_UNIT_OPTIONS;
  const [custom, setCustom] = useState(() => !presetValues.includes(value) && value.length > 0);

  // 外部回填（进入编辑/载入服务端版本）后把下拉档位与当前值对齐。
  useEffect(() => {
    if (presetValues.includes(value)) setCustom(false);
    else if (value.length > 0) setCustom(true);
  }, [value, presetValues]);

  if (locked) {
    return (
      <FormField label="单位" htmlFor={inputId} hint={lockedReason ?? undefined}>
        <input
          id={inputId}
          className="form-input"
          value={value}
          readOnly
          disabled
          data-testid={testId}
        />
      </FormField>
    );
  }

  return (
    <FormField label="单位" htmlFor={custom ? inputId : selectId} hint={hint} error={error} required>
      <div className={styles.root}>
        <select
          id={selectId}
          className="form-input"
          value={custom ? ITEM_UNIT_CUSTOM : value}
          aria-label="常用单位"
          aria-invalid={error ? true : undefined}
          data-testid={testId}
          onChange={(event) => {
            const next = event.target.value;
            if (next === ITEM_UNIT_CUSTOM) {
              setCustom(true);
              onChange("");
              return;
            }
            setCustom(false);
            onChange(next);
          }}
        >
          {presetValues.map((unit) => (
            <option key={unit} value={unit}>
              {unit}
            </option>
          ))}
          <option value={ITEM_UNIT_CUSTOM}>其它单位…</option>
        </select>
        {custom && (
          <input
            id={inputId}
            className="form-input"
            value={value}
            maxLength={UNIT_MAX}
            placeholder="填写单位（1–10 字符）"
            aria-label="自定义单位"
            aria-invalid={error ? true : undefined}
            data-testid={`${testId}-custom`}
            onChange={(event) => onChange(event.target.value)}
          />
        )}
      </div>
    </FormField>
  );
}
