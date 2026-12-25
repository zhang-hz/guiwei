/**
 * 家庭设置 · 容量默认件位：档位选择 + 差异摘要 + 「调整」Sheet。
 *
 * 信息架构（设置不是看板，只呈现「当前选择 / 差异值 / 操作入口」）：
 * - 卡内第一行是默认档位（`SettingsRow` + `SelectField`），直接呈现当前选择；
 * - 第二行只列出**非 0** 的类型默认件位（如「层板 2 · 抽屉 3」）；全部为 0 时
 *   不铺数字块，只给一句「未设置类型默认件位，新建柜体时手动填写」；
 * - 「调整各类型默认件位」是卡内行级动作，打开原有 Sheet；Sheet 内用
 *   `SheetSection` + `Stack` 的共享节奏承载七个步进器；
 * - 默认件位的单位「件位」只在 `NumberStepper` 框内（随 `aria-valuetext` 播报）；
 *   标签只写类型名，`SheetSection` 的 aside 只解释「0 表示未设置」。
 *
 * 边界：不持有独立草稿——Sheet 内修改直接写回栏目草稿（保存仍由栏目底部保存条提交）；
 * 不解释业务容量计算（柜体/格位容量由空间模块负责）；不承担容量统计展示。
 */
import { useState } from "react";

import {
  CardSection,
  FormField,
  NumberStepper,
  SelectField,
  SettingsRow,
  Sheet,
  SheetSection,
  Stack,
} from "../../../components/layout";
import { LinkButton } from "../../../components/ui/LinkButton";
import { CAPACITY_PROFILES } from "../model";
import type { SettingsFieldsProps } from "./settings-fields";

const CAPACITY_MIN = 0;
const CAPACITY_MAX = 999;

export function SettingsCapacityFields({
  draft,
  canManage,
  errors,
  onChange,
}: SettingsFieldsProps) {
  const [editing, setEditing] = useState(false);
  const profileOptions = CAPACITY_PROFILES.map((profile) => ({
    value: profile.value,
    label: profile.label,
    hint: `默认 ${draft.capacityPoints[profile.value] ?? 0} 件`,
    keywords: profile.label,
  }));
  /*
   * 摘要只展示差异值：0 是「该类型不设默认」而不是值得占一格的配置，
   * 七个 0 会把设置页变成看板；非 0 项拼成一行紧凑文本，全 0 时退化为一句说明。
   */
  const nonZeroDefaults = CAPACITY_PROFILES.flatMap((profile) => {
    const points = draft.capacityPoints[profile.value] ?? 0;
    return points > 0 ? [`${profile.label} ${points}`] : [];
  });

  return (
    <>
      <CardSection
        title="容量默认件位"
        hint="新建柜体时按类型预填"
        testId="settings-basic-capacity"
      >
        <Stack gap="group">
          <SettingsRow
            label="默认档位"
            control={
              <SelectField
                id="family-capacity-profile"
                value={draft.capacityDefaultProfile}
                options={profileOptions}
                label="容量默认档位"
                disabled={!canManage}
                testId="family-capacity-profile"
                onChange={(capacityDefaultProfile) => onChange({ capacityDefaultProfile })}
              />
            }
          />
          <SettingsRow
            label="各类型默认"
            testId="family-capacity-summary"
            value={nonZeroDefaults.length > 0 ? nonZeroDefaults.join(" · ") : undefined}
            description={
              nonZeroDefaults.length > 0 ? undefined : "未设置类型默认件位，新建柜体时手动填写"
            }
          />
          <Stack direction="horizontal" gap="field" justify="end">
            <LinkButton
              tone="accent"
              iconRight="chevronRight"
              testId="family-capacity-open"
              onClick={() => setEditing(true)}
              disabled={!canManage}
            >
              调整各类型默认件位
            </LinkButton>
          </Stack>
        </Stack>
      </CardSection>

      <Sheet
        open={editing}
        onClose={() => setEditing(false)}
        title="调整各类型默认件位"
        subtitle="保存设置后对新柜体生效"
        detent="medium"
      >
        <Stack gap="section" data-testid="family-capacity-sheet">
          <SheetSection title="各类型默认件位" aside="件位 · 0 表示未设置">
            <Stack gap="group">
              {CAPACITY_PROFILES.map((profile) => {
                const error = errors[`capacity.${profile.value}`];
                return (
                  <FormField
                    key={profile.value}
                    label={`${profile.label}默认`}
                    htmlFor={`family-capacity-${profile.value}`}
                    layout="inline"
                    width="inline"
                    error={error}
                  >
                    <NumberStepper
                      id={`family-capacity-${profile.value}`}
                      value={draft.capacityPoints[profile.value] ?? 0}
                      min={CAPACITY_MIN}
                      max={CAPACITY_MAX}
                      label={`${profile.label}默认件位`}
                      unit="件位"
                      disabled={!canManage}
                      invalid={Boolean(error)}
                      testId={`family-capacity-${profile.value}`}
                      onChange={(value) =>
                        onChange({
                          capacityPoints: { ...draft.capacityPoints, [profile.value]: value },
                        })
                      }
                    />
                  </FormField>
                );
              })}
            </Stack>
          </SheetSection>
        </Stack>
      </Sheet>
    </>
  );
}
