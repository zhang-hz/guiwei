/**
 * 家庭设置 · 家庭资料：家庭名与时区。
 *
 * 结构：一个 `CardSection` 卡片，两个字段（家庭名 / 家庭时区）按 `Stack gap="group"`
 * 同节奏排布；字段字号与标签/控件间距由 `FormField` 的角色与布局提供，不在此写视觉。
 *
 * 时区使用受控可搜索选择器：只能从常用时区候选项确认，家庭已有值不在候选项时
 * 仍以原值展示（不静默改写）；非法时区的错误由 `validateTimezone` 在保存前内联提示。
 */
import { CardSection, FormField, SelectField, Stack } from "../../../components/layout";
import { TIMEZONE_OPTIONS } from "../timezones";
import type { SettingsFieldsProps } from "./settings-fields";

export function SettingsBasicFields({ draft, canManage, errors, onChange }: SettingsFieldsProps) {
  return (
    <CardSection title="家庭资料" hint="成员可见，保存后同步" testId="settings-basic-profile">
      <Stack gap="group">
        <FormField label="家庭名" htmlFor="family-name" error={errors.name} width="full">
          <input
            id="family-name"
            className="form-input"
            value={draft.name}
            disabled={!canManage}
            aria-invalid={Boolean(errors.name)}
            onChange={(event) => onChange({ name: event.target.value })}
          />
        </FormField>
        <FormField
          label="家庭时区"
          htmlFor="family-timezone"
          error={errors.timezone}
          hint="从常用时区中选择，可按城市或名称搜索"
          width="full"
        >
          <SelectField
            id="family-timezone"
            value={draft.timezone}
            options={TIMEZONE_OPTIONS}
            label="家庭时区"
            emptyText="没有匹配的时区"
            disabled={!canManage}
            invalid={Boolean(errors.timezone)}
            testId="family-timezone-select"
            onChange={(timezone) => onChange({ timezone })}
          />
        </FormField>
      </Stack>
    </CardSection>
  );
}
