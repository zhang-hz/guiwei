/**
 * 外观与材质：家庭共享的视觉方向、玻璃强度与减少动态。
 *
 * 三个选择器都落成 SettingsRow + 共享 Segmented / Switch；非管理员整组禁用，
 * 不隐藏入口。管理台复用本组件，因此不强制折叠。
 */
import type { FamilyResponse } from "@guiwei/shared";

import { Icon } from "../../../lib/icons";
import { Segmented, Switch } from "../../../components/Overlays";
import { SettingsRow } from "../../../components/layout";
import { isAppError } from "../../../data/http/app-error";
import {
  APPEARANCE_GLASS_LABELS,
  APPEARANCE_MOOD_LABELS,
  appearancePatch,
  appearanceSummary,
  PERMISSION_COPY,
} from "../model";
import { usePatchFamilyMutation } from "../mutations";
import { ContrastControl } from "./ContrastControl";
import { FamilySection } from "./FamilySection";
import type { SectionFeedback } from "./feedback";

export function AppearanceSection({
  family,
  canManage,
  onFeedback,
  onLocalAppearance,
  collapsible = false,
  open,
  onOpenChange,
}: {
  family: FamilyResponse["family"];
  canManage: boolean;
  onFeedback: SectionFeedback;
  onLocalAppearance: (appearance: {
    mood: "porcelain" | "studio" | "dusk";
    glass: "full" | "reduced" | "opaque";
    reduceMotion: boolean;
  }) => void;
  collapsible?: boolean;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}) {
  const patchFamily = usePatchFamilyMutation();
  const appearance = family.settings.appearance;

  const update = (next: Partial<typeof appearance>) => {
    if (!canManage) {
      onFeedback({ tone: "notice", text: PERMISSION_COPY.settings });
      return;
    }
    const merged = { ...appearance, ...next };
    // 先更新本地渲染偏好，再落库；失败时由反馈条提示，服务端权威在下次重取覆盖。
    onLocalAppearance(merged);
    patchFamily.mutate(
      {
        patch: appearancePatch(merged.mood, merged.glass, merged.reduceMotion),
        version: family.version,
      },
      {
        onSuccess: () => onFeedback({ tone: "notice", text: "外观已同步给所有成员" }),
        onError: (error) => {
          if (isAppError(error) && error.status === 409) {
            onFeedback({ tone: "notice", text: "家人刚修改过，已重新加载最新内容" });
            return;
          }
          onFeedback({
            tone: "error",
            text: isAppError(error) ? error.title : "外观保存失败，请重试",
          });
        },
      },
    );
  };

  return (
    <FamilySection
      id="family-appearance"
      testId="family-appearance"
      title="外观与材质"
      hint={canManage ? "家庭共享，修改后同步给所有成员" : PERMISSION_COPY.settings}
      summary={appearanceSummary(family.settings)}
      collapsible={collapsible}
      open={open}
      onOpenChange={onOpenChange}
    >
      {!canManage && (
        <p className="permission-notice">
          <Icon name="lock" size={13} strokeWidth={2} />
          {PERMISSION_COPY.settings}
        </p>
      )}
      <fieldset className="fieldset-reset" disabled={!canManage}>
        <SettingsRow
          label="视觉方向"
          description="同一套界面，三种材质与光线氛围。"
          control={
            <Segmented
              options={[
                { value: "porcelain", label: APPEARANCE_MOOD_LABELS.porcelain },
                { value: "studio", label: APPEARANCE_MOOD_LABELS.studio },
                { value: "dusk", label: APPEARANCE_MOOD_LABELS.dusk },
              ]}
              value={appearance.mood}
              testIdPrefix="family-appearance-mood"
              onChange={(mood) => update({ mood })}
            />
          }
        />
        <SettingsRow
          label="玻璃强度"
          description="低电量或旧设备建议降低。"
          control={
            <Segmented
              options={[
                { value: "full", label: APPEARANCE_GLASS_LABELS.full },
                { value: "reduced", label: APPEARANCE_GLASS_LABELS.reduced },
                { value: "opaque", label: APPEARANCE_GLASS_LABELS.opaque },
              ]}
              value={appearance.glass}
              testIdPrefix="family-appearance-glass"
              onChange={(glass) => update({ glass })}
            />
          }
        />
        <SettingsRow
          label="减少动态"
          description="关闭转场与相机飞行动画。"
          control={
            <Switch
              checked={appearance.reduceMotion}
              label="减少动态"
              disabled={!canManage}
              onChange={(reduceMotion) => update({ reduceMotion })}
            />
          }
        />
      </fieldset>
      {/* 本机偏好：与家庭共享的视觉方向/玻璃/减少动态分开，权限门槛不适用。 */}
      <div className="form-stack" data-testid="family-appearance-contrast-local">
        <ContrastControl testIdPrefix="family-appearance-contrast" />
      </div>
    </FamilySection>
  );
}
