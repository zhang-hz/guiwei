/**
 * 柜体正视预览（纯 SVG，无 WebGL、无演示数据）。
 *
 * 输入就是当前表单的分区/层/格位/门型，和提交的共享结构同源；
 * 只做视觉比例表达，不参与格位或容量计算。
 *
 * 视觉：基础尺寸与 SVG 文本字体在 `components/surfaces/cabinet/CabinetPreview.module.css`；
 * 所在上下文（预览卡/模板卡）只按容器决定紧凑尺寸。
 */
import type { CabinetDefinitionState } from "./definition-types";
import { CABINET_MATERIAL_OPTIONS } from "./definition";

/** 材质颜色（与材质选项同源）。 */
function materialColor(state: CabinetDefinitionState): string {
  return (
    CABINET_MATERIAL_OPTIONS.find((option) => option.value === state.material)?.color ??
    "#EFE6D5"
  );
}

import styles from "../../components/surfaces/cabinet/CabinetPreview.module.css";

/** 柜体正视 SVG。 */
export function CabinetPreview({
  state,
  compact = false,
}: {
  state: CabinetDefinitionState;
  compact?: boolean;
}) {
  const color = materialColor(state);
  const edge = `color-mix(in oklab, ${color} 55%, #6c5842)`;
  const inner = `color-mix(in oklab, ${color} 24%, #fffdf8)`;
  const left = 6;
  const width = 108;
  const top = 8;
  const height = 144;
  const sections = state.sections;
  const sectionWidths = sections.map((section) => width * section.widthRatio);
  const sectionLefts = sectionWidths.map((_, index) =>
    left + sectionWidths.slice(0, index).reduce((sum, value) => sum + value, 0),
  );
  const centerX = left + width / 2;

  return (
    <svg
      className={`${styles.root}${compact ? ` ${styles.compact}` : ""}`}
      viewBox="0 0 120 160"
      role="img"
      aria-label={`柜体预览：${state.sections.length} 个分区，${state.sections.reduce(
        (sum, section) => sum + section.rows.length,
        0,
      )} 层`}
    >
      <rect x="2" y="2" width="116" height="156" rx="10" fill="var(--surface-2)" />
      <rect x={left} y={top} width={width} height={height} rx="3" fill={color} stroke={edge} />
      {sections.map((section, sectionIndex) => {
        const sectionWidth = sectionWidths[sectionIndex] ?? 0;
        const sectionX = sectionLefts[sectionIndex] ?? left;
        const rowHeights = section.rows.map((row) => height * row.heightRatio);
        const rowTops = rowHeights.map((_, rowIndex) =>
          top + rowHeights.slice(0, rowIndex).reduce((sum, value) => sum + value, 0),
        );
        return (
          <g key={`${section.id}-${sectionIndex}`}>
            {section.rows.map((row, rowIndex) => {
              const rowHeight = rowHeights[rowIndex] ?? 0;
              const rowTop = rowTops[rowIndex] ?? top;
              const slots = row.kind === "hanging" ? 1 : Math.max(1, row.slots);
              return (
                <g key={`${section.id}-${rowIndex}`}>
                  <rect
                    x={sectionX + 1}
                    y={rowTop + 1}
                    width={Math.max(1, sectionWidth - 2)}
                    height={Math.max(1, rowHeight - 2)}
                    fill={
                      row.kind === "drawer"
                        ? `color-mix(in oklab, ${color} 80%, #6c5842)`
                        : inner
                    }
                    stroke={edge}
                    strokeWidth="0.6"
                  />
                  {Array.from({ length: slots - 1 }, (_, slotIndex) => {
                    const lineX = sectionX + (sectionWidth / slots) * (slotIndex + 1);
                    return (
                      <line
                        key={slotIndex}
                        x1={lineX}
                        x2={lineX}
                        y1={rowTop + 1}
                        y2={rowTop + rowHeight - 1}
                        stroke={edge}
                        strokeWidth="0.4"
                        opacity="0.5"
                      />
                    );
                  })}
                  {row.kind === "drawer" && (
                    <line
                      x1={sectionX + sectionWidth * 0.3}
                      x2={sectionX + sectionWidth * 0.7}
                      y1={rowTop + rowHeight * 0.55}
                      y2={rowTop + rowHeight * 0.55}
                      stroke={edge}
                      strokeWidth="1.2"
                      strokeLinecap="round"
                    />
                  )}
                </g>
              );
            })}
            {sectionIndex < sections.length - 1 && (
              <line
                x1={sectionX + sectionWidth}
                x2={sectionX + sectionWidth}
                y1={top}
                y2={top + height}
                stroke={edge}
                strokeWidth="0.9"
              />
            )}
          </g>
        );
      })}
      {state.doors === "hinged" && (
        <>
          <line
            x1={centerX}
            x2={centerX}
            y1={top + 4}
            y2={top + height - 4}
            stroke={edge}
            strokeWidth="1"
            strokeDasharray="3 3"
            opacity="0.7"
          />
          <circle cx={centerX + 5} cy={top + height / 2} r="1.4" fill={edge} />
          <circle cx={centerX - 5} cy={top + height / 2} r="1.4" fill={edge} />
        </>
      )}
      {state.doors === "sliding" && (
        <line
          x1={centerX - width * 0.25}
          x2={centerX + width * 0.25}
          y1={top + 6}
          y2={top + 6}
          stroke={edge}
          strokeWidth="1"
          opacity="0.7"
        />
      )}
    </svg>
  );
}
