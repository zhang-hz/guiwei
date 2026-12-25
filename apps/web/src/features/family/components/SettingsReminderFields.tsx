/**
 * 家庭设置 · 提醒默认：三个提醒开关、临期窗口与低库存比例的父子分组。
 *
 * 结构：一个 `CardSection` 卡片承载「提醒默认」；卡内每个提醒是一个逻辑组
 * （`Stack gap="tight"`）：父开关是 regular 的 `SettingsRow`，其子参数行是该组件的
 * dependent 变体，缩进成组——低库存比例属于「低库存提醒」，临期窗口属于「临期提醒」，
 * 待归位提醒无子参数。
 * 组间用 `Stack gap="group"`，与卡内其他分组的节奏一致；字号与行距只来自原语角色。
 *
 * 约束：
 * - 单位只出现在控件自身（临期窗口的框内后缀、低库存比例的读数/档位），不进 label；
 *   范围/口径说明落在子行下方整行；
 * - 父开关关闭时子行禁用并解释「开启后可设置」，值保留、不隐藏；
 * - 临期窗口 0–180 天：默认 30，0 表示不启用临期提醒（与父开关并存时以父开关为准）；
 * - 低库存比例与临期窗口都由受控控件收敛范围，不存在「先输错、保存才报错」的路径；
 * - 校验错误替换说明并通过 `aria-describedby` 关联到控件。
 */
import {
  CardSection,
  NumberStepper,
  SettingsRow,
  SliderField,
  Stack,
} from "../../../components/layout";
import { Switch } from "../../../components/Overlays";
import type { FamilySettingsDraft } from "../model";
import type { SettingsFieldsProps } from "./settings-fields";

type ReminderSwitchKey = "lowStockEnabled" | "expiringEnabled" | "inboxEnabled";

/** 开关变更 → 类型安全的局部 patch（避免计算属性把键宽化成 string）。 */
function reminderPatch(key: ReminderSwitchKey, next: boolean): Partial<FamilySettingsDraft> {
  if (key === "lowStockEnabled") return { lowStockEnabled: next };
  if (key === "expiringEnabled") return { expiringEnabled: next };
  return { inboxEnabled: next };
}

export function SettingsReminderFields({
  draft,
  canManage,
  errors,
  onChange,
}: SettingsFieldsProps) {
  const lowStockDisabled = !canManage || !draft.lowStockEnabled;
  const expiringDisabled = !canManage || !draft.expiringEnabled;
  return (
    <CardSection
      title="提醒默认"
      hint="三类提醒的默认设置"
      testId="settings-basic-reminders"
    >
      <Stack gap="group">
        <Stack gap="tight">
          <SettingsRow
            label="低库存提醒"
            testId="family-reminder-low-stock"
            control={
              <Switch
                checked={draft.lowStockEnabled}
                label="低库存提醒"
                disabled={!canManage}
                onChange={(next) => onChange(reminderPatch("lowStockEnabled", next))}
              />
            }
          />

          <SettingsRow
            variant="dependent"
            layout="stack"
            label="低库存比例"
            description="余量低于总量的该比例时标记为低库存。"
            disabled={lowStockDisabled}
            disabledReason={
              canManage && !draft.lowStockEnabled ? "开启低库存提醒后可设置比例。" : undefined
            }
            error={errors.lowRatioPercent}
            testId="family-low-ratio-row"
            control={(describedBy) => (
              <SliderField
                id="family-low-ratio"
                value={draft.lowRatioPercent}
                min={0}
                max={100}
                unit="%"
                label="低库存比例"
                disabled={lowStockDisabled}
                invalid={Boolean(errors.lowRatioPercent)}
                describedBy={describedBy}
                testId="family-low-ratio"
                onChange={(lowRatioPercent) => onChange({ lowRatioPercent })}
              />
            )}
          />
        </Stack>

        <Stack gap="tight">
          <SettingsRow
            label="临期提醒"
            testId="family-reminder-expiring"
            control={
              <Switch
                checked={draft.expiringEnabled}
                label="临期提醒"
                disabled={!canManage}
                onChange={(next) => onChange(reminderPatch("expiringEnabled", next))}
              />
            }
          />

          <SettingsRow
            variant="dependent"
            layout="inline"
            label="临期窗口"
            description="0–180 天；0 表示不启用临期提醒。"
            disabled={expiringDisabled}
            disabledReason={
              canManage && !draft.expiringEnabled ? "开启临期提醒后可设置窗口。" : undefined
            }
            error={errors.expiringWarnDays}
            testId="family-expiring-days-row"
            control={(describedBy) => (
              <NumberStepper
                id="family-expiring-days"
                value={draft.expiringWarnDays}
                min={0}
                max={180}
                label="临期窗口天数"
                unit="天"
                disabled={expiringDisabled}
                invalid={Boolean(errors.expiringWarnDays)}
                describedBy={describedBy}
                testId="family-expiring-days"
                onChange={(expiringWarnDays) => onChange({ expiringWarnDays })}
              />
            )}
          />
        </Stack>

        <SettingsRow
          label="待归位提醒"
          description="有物品或收纳盒没有位置时生成提醒。"
          testId="family-reminder-inbox"
          control={
            <Switch
              checked={draft.inboxEnabled}
              label="待归位提醒"
              disabled={!canManage}
              onChange={(next) => onChange(reminderPatch("inboxEnabled", next))}
            />
          }
        />
      </Stack>
    </CardSection>
  );
}
