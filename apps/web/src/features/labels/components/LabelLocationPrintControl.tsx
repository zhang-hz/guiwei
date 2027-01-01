/**
 * LabelLocationPrintControl：位置打印模式唯一共享控件（单件标签 Sheet 与批量打印页共用）。
 *
 * 职责：渲染「默认 / 不打印位置 / 完整位置 / 相对位置」单选胶囊与默认规则就地提示；
 * 当前模板关闭位置字段时禁用整组并说明原因。
 *
 * 边界：不发起请求、不持有选择（受控组件）；不写模板 spec 或实体位置；
 * 不承担打印/预览流程编排。
 *
 * 依赖方向：本模块 → 共享 layout（FormField/Stack）、共享 ui（ChipButton）与 labels/model 选项文案；
 * 禁止依赖数据层或页面实现。
 */
import type { LabelLocationPrint } from "@guiwei/shared";

import { FormField, Stack } from "../../../components/layout";
import { ChipButton } from "../../../components/ui";
import { LABEL_LOCATION_PRINT_OPTIONS, locationPrintHint } from "../model";

/** 位置打印选项控件属性。 */
export interface LabelLocationPrintControlProps {
  /** 当前选择（受控）。 */
  value: LabelLocationPrint;
  /** 选择变化回调。 */
  onChange: (value: LabelLocationPrint) => void;
  /** 当前模板位置槽位是否启用；false 时禁用并说明原因，undefined 表示未知（不禁用）。 */
  locationEnabled: boolean | undefined;
  /** 调用方在生成/预检在途时禁用切换，避免旧模式结果回写。 */
  disabled?: boolean;
  /** 选项按钮 testId 前缀：`${prefix}-${value}`。 */
  testIdPrefix: string;
}

/**
 * 渲染位置打印选项。
 *
 * @param props 见 {@link LabelLocationPrintControlProps}。
 * @returns 带共享表单布局与命中区的选项组；禁用时保留选中态并解释原因。
 */
export function LabelLocationPrintControl({
  value,
  onChange,
  locationEnabled,
  disabled = false,
  testIdPrefix,
}: LabelLocationPrintControlProps) {
  const optionsDisabled = disabled || locationEnabled === false;
  return (
    <FormField label="位置" hint={locationPrintHint(locationEnabled)}>
      <Stack direction="horizontal" gap="field" wrap align="center" role="group" aria-label="位置打印方式">
        {LABEL_LOCATION_PRINT_OPTIONS.map((option) => (
          <ChipButton
            key={option.value}
            tone="choice"
            pressed={option.value === value}
            disabled={optionsDisabled}
            onClick={() => onChange(option.value)}
            testId={`${testIdPrefix}-${option.value}`}
          >
            {option.label}
          </ChipButton>
        ))}
      </Stack>
    </FormField>
  );
}
