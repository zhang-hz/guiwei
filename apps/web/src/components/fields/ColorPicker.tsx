/**
 * 共享颜色选择器：当前颜色槽位 + 命名基础色板 + 自定义取色 + 无颜色。
 *
 * 职责：
 * - 把颜色值呈现为「可读名称 + 色块 + 选中勾」的选项，而不是无标签色块阵列；
 *   预设值可带中文名，未在预设内的既有值仍完整保留（作为当前值展示，不静默改写）；
 * - 当前值放在独立槽位，选中态、空态（无颜色）与清除动作在同一处可读；
 * - 基础色与「其它（自定义/无颜色）」分开，自定义/无颜色是两个明确选项。
 *
 * 边界：
 * - 颜色契约是持久化大写 `#RRGGBB`；组件展示时经共享色表映射中文名，未知自定义值
 *   原样展示、不静默改写，也不解析多部位配色；
 * - 不负责标签、提示与错误（由 FormField 承担），无颜色 ≠ 未设置（二者都映射空值）；
 * - 命中区 ≥44pt（--touch-target）；选中态用 `aria-pressed` 语义，不新增状态类。
 *
 * 依赖方向：components/fields → lib/icons、@guiwei/shared；不依赖 feature/页面。
 *
 * 关键不变量：
 * - 每个预设都有可读名称与 aria-label；选中勾对比色按亮度选择，浅色块不丢勾；
 * - 预设值大小写不敏感比较（既有数据可能大写 hex）；
 * - 当前值不在预设内时不丢值、不阻止保存，槽位优先显示规范中文色名。
 */
import { itemColorLabel, normalizeItemColor } from "@guiwei/shared";

import { Icon } from "../../lib/icons";

import styles from "./ColorPicker.module.css";

/** 命名预设色：值参与比较与提交，label 只用于展示。 */
export interface ColorPreset {
  /** 颜色值（hex 或颜色名）。 */
  value: string;
  /** 可读名称（如「暖白」「鼠尾草」）。 */
  label: string;
}

/** 预设入参：允许只用 hex（旧调用点）或带名称的对象。 */
export type ColorPresetInput = string | ColorPreset;

export interface ColorPickerProps {
  id?: string;
  /** 当前颜色；null/空串表示无颜色。 */
  value: string | null;
  /** 预设色；字符串按「无名称」处理，对象使用 label。 */
  presets: readonly ColorPresetInput[];
  onChange: (color: string | null) => void;
  disabled?: boolean;
  /** 根 testid；预设项派生 `${testId}-option-<hex>`、自定义 `${testId}-custom`、无颜色 `${testId}-none`。 */
  testId?: string;
}

/** 入参归一为带名称预设；无名称时用颜色值本身作展示名。 */
function normalizePresets(presets: readonly ColorPresetInput[]): ColorPreset[] {
  return presets.map((preset) =>
    typeof preset === "string" ? { value: preset, label: preset } : preset,
  );
}

/** hex 转稳定 testid 片段（去掉 # 并转小写）。 */
function colorSlug(color: string): string {
  return color.replace(/^#/u, "").toLowerCase();
}

/** 预设颜色名（找不到时返回 null）。 */
function presetLabel(presets: readonly ColorPreset[], value: string): string | null {
  const normalized = value.trim().toLowerCase();
  return presets.find((preset) => preset.value.toLowerCase() === normalized)?.label ?? null;
}

/**
 * 计算色块上的勾选图标颜色（黑/白），避免浅色块上的白勾不可见。
 *
 * @param color hex 颜色（`#rrggbb`）；非 hex 时保守返回白色。
 * @returns 可读的前景色（#ffffff 或 #221f1b）。
 */
function contrastInk(color: string): string {
  const match = /^#([0-9a-f]{6})$/iu.exec(color.trim());
  if (!match) return "#ffffff";
  const value = Number.parseInt(match[1]!, 16);
  const r = (value >> 16) & 0xff;
  const g = (value >> 8) & 0xff;
  const b = value & 0xff;
  const luminance = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
  return luminance > 0.62 ? "#221f1b" : "#ffffff";
}

export function ColorPicker({
  id,
  value,
  presets: presetInput,
  onChange,
  disabled = false,
  testId = "color-picker",
}: ColorPickerProps) {
  const presets = normalizePresets(presetInput);
  const current = value?.trim() ? value : null;
  const isPreset =
    current !== null && presets.some((preset) => preset.value.toLowerCase() === current.toLowerCase());
  // 规范色表优先（例如 #2B2B2B 显示「黑色」）；不在表内的自定义预设仍使用其自带名称。
  const canonicalLabel = current === null ? "" : itemColorLabel(current);
  const currentLabel =
    current === null
      ? "无颜色"
      : canonicalLabel !== current.trim()
        ? canonicalLabel
        : (presetLabel(presets, current) ?? canonicalLabel);
  return (
    <div className={styles.root} data-testid={testId} data-value={current ?? ""}>
      <div className={styles.current} data-empty={current === null ? "1" : undefined} data-testid={`${testId}-current`}>
        <span
          className={styles.currentSwatch}
          style={{ background: current ?? "transparent" }}
          aria-hidden="true"
        />
        <span className={styles.currentBody}>
          <span className={styles.currentName}>{currentLabel}</span>
          <span className={styles.currentHint}>{current === null ? "未选择颜色" : "当前颜色"}</span>
        </span>
        {current !== null && (
          <button
            type="button"
            className={styles.clear}
            disabled={disabled}
            onClick={() => onChange(null)}
            data-testid={`${testId}-clear`}
          >
            清除
          </button>
        )}
      </div>

      <div className={styles.group} role="group" aria-label="基础色">
        <span className={styles.groupLabel}>基础色</span>
        <div className={styles.presets}>
          {presets.map((preset) => {
            const pressed = current?.toLowerCase() === preset.value.toLowerCase();
            return (
              <button
                key={preset.value}
                type="button"
                className={styles.preset}
                aria-label={`颜色 ${preset.label}`}
                aria-pressed={pressed}
                disabled={disabled}
                data-testid={`${testId}-option-${colorSlug(preset.value)}`}
                data-color={preset.value}
                onClick={() => onChange(preset.value)}
              >
                <span className={styles.dot} style={{ background: preset.value }}>
                  {pressed && (
                    <span className={styles.check} style={{ color: contrastInk(preset.value) }}>
                      <Icon name="check" size={16} strokeWidth={2.6} />
                    </span>
                  )}
                </span>
                <span className={styles.presetName}>{preset.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      <div className={styles.group} role="group" aria-label="其它">
        <span className={styles.groupLabel}>其它</span>
        <div className={styles.others}>
          <label className={styles.custom} data-active={!isPreset && current !== null ? "1" : undefined}>
            <span>自定义颜色</span>
            <input
              id={id}
              type="color"
              className={styles.customInput}
              value={normalizeItemColor(current) ?? "#000000"}
              disabled={disabled}
              data-testid={`${testId}-custom`}
              onChange={(event) => onChange(event.target.value.toUpperCase())}
              aria-label="自定义颜色"
            />
          </label>
          <button
            type="button"
            className={styles.none}
            aria-pressed={current === null}
            disabled={disabled}
            data-testid={`${testId}-none`}
            onClick={() => onChange(null)}
          >
            无颜色
          </button>
        </div>
      </div>
    </div>
  );
}
