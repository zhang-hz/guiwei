/**
 * 共享颜色选择器：当前颜色槽位 + 常驻命名色板 + 「更多颜色」分组 + 无颜色。
 *
 * 职责：
 * - 把共享命名色板呈现为「中文名称 + 色块 + 选中勾」的选项，而不是无标签色块阵列；
 *   常驻色始终可见，「更多颜色」按分组展开，默认不把所有颜色平铺；
 * - 当前值放在独立槽位，选中态、空态（无颜色）与清除动作在同一处可读；
 * - 当前实体色板内的已知命名色与共享旧数据兼容标签还原中文名；未知旧自定义值保留提交值，
 *   槽位显示「自定义颜色」，不回显 hex。
 *
 * 边界：
 * - 选择结果遵循颜色契约（命名色返回大写 `#RRGGBB`）；组件只消费共享命名色表的分组与名称，
 *   不再提供任意 RGB/HEX 原生取色或自定义颜色入口；未知旧值不被改写；
 * - 不负责标签、提示与错误（由 FormField 承担），无颜色 ≠ 未设置（二者都映射空值）；
 * - 命中区 ≥44pt（--touch-target）；选中态用 `aria-pressed` 语义，不新增状态类；
 * - 不依赖 feature/页面；颜色分组与名称由调用方从 `@guiwei/shared` 的命名色板注入。
 *
 * 依赖方向：components/fields → lib/icons、@guiwei/shared；不依赖 feature/页面。
 *
 * 关键不变量：
 * - 每个选项都有中文名称与 aria-label；选中勾对比色按亮度选择，浅色块不丢勾；
 * - 常驻色始终渲染；更多分组仅在用户展开后渲染；无颜色按钮独立于更多区域；
 * - 当前值与选项大小写不敏感比较，已知颜色名先归一到规范 hex 再匹配；
 * - 当前值不在任何选项或共享旧数据兼容标签内时不丢值、不阻止保存，槽位显示「自定义颜色」。
 */
import { useId, useState } from "react";
import {
  NAMED_COLOR_LEGACY,
  normalizeNamedColor,
  type NamedColorEntry,
} from "@guiwei/shared";

import { Icon } from "../../lib/icons";

import styles from "./ColorPicker.module.css";

/** 「更多颜色」分组：分组标识、中文标题与按序排列的命名颜色。 */
export interface ColorPickerGroup {
  /** 稳定的分组标识（小写 kebab-case），用于派生 `more-group-*` testid。 */
  id: string;
  /** 分组标题（中文可见文本，同时作为分组 aria-label）。 */
  label: string;
  /** 分组内颜色（顺序即渲染顺序）。 */
  entries: readonly NamedColorEntry[];
}

export interface ColorPickerProps {
  /** 当前颜色；null/空串表示无颜色。未知旧值显示「自定义颜色」但值不被改写。 */
  value: string | null;
  /** 常驻命名颜色；始终可见，顺序即固定区顺序。 */
  pinned: readonly NamedColorEntry[];
  /** 「更多颜色」分组；默认收起，展开后按分组渲染。 */
  moreGroups: readonly ColorPickerGroup[];
  /** 选择或清除颜色时回调；选择回调返回颜色 hex，清除/无颜色返回 null。 */
  onChange: (color: string | null) => void;
  disabled?: boolean;
  /**
   * 根 testid；派生：
   * - 当前槽 `${testId}-current`，清除 `${testId}-clear`，无颜色 `${testId}-none`；
   * - 颜色项 `${testId}-option-<hex>`，更多开关 `${testId}-more`，更多面板 `${testId}-more-panel`，
   *   更多分组 `${testId}-more-group-<id>`。
   */
  testId?: string;
}

/** hex 转稳定 testid 片段（去掉 # 并转小写）。 */
function colorSlug(color: string): string {
  return color.replace(/^#/u, "").toLowerCase();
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
  value,
  pinned,
  moreGroups,
  onChange,
  disabled = false,
  testId = "color-picker",
}: ColorPickerProps) {
  const current = value?.trim() ? value : null;
  const normalizedCurrent = normalizeNamedColor(current);
  const morePanelId = useId();
  const [expanded, setExpanded] = useState(false);
  const allEntries = [...pinned, ...moreGroups.flatMap((group) => group.entries)];
  const labelEntry =
    normalizedCurrent === null
      ? undefined
      : [...allEntries, ...NAMED_COLOR_LEGACY].find(
          (entry) => normalizeNamedColor(entry.hex) === normalizedCurrent,
        );
  const currentLabel = current === null ? "无颜色" : (labelEntry?.label ?? "自定义颜色");

  const renderOption = (entry: NamedColorEntry) => {
    const pressed =
      normalizedCurrent !== null &&
      normalizeNamedColor(entry.hex) === normalizedCurrent;
    return (
      <button
        key={entry.hex}
        type="button"
        className={styles.preset}
        aria-label={`颜色 ${entry.label}`}
        aria-pressed={pressed}
        disabled={disabled}
        data-testid={`${testId}-option-${colorSlug(entry.hex)}`}
        data-color={entry.hex}
        onClick={() => onChange(entry.hex)}
      >
        <span className={styles.dot} style={{ background: entry.hex }}>
          {pressed && (
            <span className={styles.check} style={{ color: contrastInk(entry.hex) }}>
              <Icon name="check" size={16} strokeWidth={2.6} />
            </span>
          )}
        </span>
        <span className={styles.presetName}>{entry.label}</span>
      </button>
    );
  };

  return (
    <div className={styles.root} data-testid={testId} data-value={current ?? ""}>
      <div
        className={styles.current}
        data-empty={current === null ? "1" : undefined}
        data-testid={`${testId}-current`}
      >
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
        <div className={styles.presets}>{pinned.map(renderOption)}</div>
      </div>

      {moreGroups.length > 0 && (
        <>
          <button
            type="button"
            className={styles.moreToggle}
            aria-expanded={expanded}
            aria-controls={morePanelId}
            disabled={disabled}
            data-testid={`${testId}-more`}
            onClick={() => setExpanded((open) => !open)}
          >
            <span>更多颜色</span>
            <span className={styles.moreChevron} aria-hidden="true">
              <Icon name={expanded ? "chevronUp" : "chevronDown"} size={14} strokeWidth={1.8} />
            </span>
          </button>
          {expanded && (
            <div id={morePanelId} className={styles.morePanel} data-testid={`${testId}-more-panel`}>
              {moreGroups.map((group) => (
                <div
                  key={group.id}
                  className={styles.group}
                  role="group"
                  aria-label={group.label}
                  data-testid={`${testId}-more-group-${group.id}`}
                >
                  <span className={styles.groupLabel}>{group.label}</span>
                  <div className={styles.presets}>{group.entries.map(renderOption)}</div>
                </div>
              ))}
            </div>
          )}
        </>
      )}

      <div className={styles.group} role="group" aria-label="其它">
        <span className={styles.groupLabel}>其它</span>
        <div className={styles.others}>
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
