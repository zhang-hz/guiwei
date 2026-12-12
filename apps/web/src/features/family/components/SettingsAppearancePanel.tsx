/**
 * 家庭设置 · 外观与材质：视觉方向、玻璃强度与减少动态。
 *
 * 职责：持有本栏草稿并即时预览（改选即套用到本机渲染偏好），「保存设置」时
 * 才写入家庭共享设置；切换选项卡草稿保留。
 * 边界：不直接改全局外观 store 的归属逻辑——预览回调由设置页注入，页面卸载/放弃
 * 修改时由页面回落到服务端保存值。
 * 依赖方向：共享 Segmented / Switch / SettingsRow + feature mutations。
 */
import { useEffect, useMemo, useRef, useState } from "react";

import type { FamilyResponse } from "@guiwei/shared";

import { Icon } from "../../../lib/icons";
import { Segmented, Switch } from "../../../components/Overlays";
import { SettingsRow } from "../../../components/layout";
import { isAppError } from "../../../data/http/app-error";
import {
  APPEARANCE_GLASS_LABELS,
  APPEARANCE_MOOD_LABELS,
  PERMISSION_COPY,
} from "../model";
import {
  appearanceDraftPatch,
  appearanceSavedDraft,
  isAppearanceDraftDirty,
  type AppearanceDraft,
} from "../settings-model";
import { usePatchFamilyMutation } from "../mutations";
import { ContrastControl } from "./ContrastControl";
import { SettingsSaveBar } from "./SettingsSaveBar";
import { useSettingsStatus } from "./settings-status";

export function SettingsAppearancePanel({
  family,
  canManage,
  onDirtyChange,
  onPreview,
  reloadFamily,
}: {
  family: FamilyResponse["family"];
  canManage: boolean;
  onDirtyChange: (dirty: boolean) => void;
  /** 预览：把草稿套用到本机渲染偏好（不改服务端）。 */
  onPreview: (draft: AppearanceDraft) => void;
  reloadFamily: () => Promise<FamilyResponse["family"] | undefined>;
}) {
  const saved = useMemo(() => appearanceSavedDraft(family), [family]);
  const [base, setBase] = useState<AppearanceDraft>(saved);
  const [draft, setDraft] = useState<AppearanceDraft>(saved);
  const { status, showStatus, showConflict, clearStatus } = useSettingsStatus();
  const patchFamily = usePatchFamilyMutation();
  const busy = patchFamily.isPending;
  const dirty = isAppearanceDraftDirty(draft, base);

  const dirtyRef = useRef(dirty);
  dirtyRef.current = dirty;
  useEffect(() => onDirtyChange(dirty), [dirty, onDirtyChange]);

  useEffect(() => {
    if (dirtyRef.current) {
      setBase(saved);
      return;
    }
    setBase(saved);
    setDraft(saved);
  }, [saved]);

  const update = (patch: Partial<AppearanceDraft>) => {
    clearStatus();
    const next = { ...draft, ...patch };
    setDraft(next);
    onPreview(next);
  };

  const submit = () => {
    patchFamily.mutate(
      { patch: appearanceDraftPatch(draft), version: family.version },
      {
        onSuccess: (data) => {
          const next = appearanceSavedDraft(data.family);
          setBase(next);
          setDraft(next);
          onPreview(next);
          showStatus({ tone: "notice", text: "已保存" });
        },
        onError: (error) => {
          if (isAppError(error) && error.status === 409) {
            void reloadFamily().then((latest) => {
              if (latest) {
                const next = appearanceSavedDraft(latest);
                setBase(next);
                setDraft(next);
                onPreview(next);
              }
              showConflict("家人刚修改过，已载入最新内容");
            });
            return;
          }
          showStatus({
            tone: "error",
            text: isAppError(error) ? error.title : "没有保存成功，请重试",
          });
        },
      },
    );
  };

  return (
    <div className="settings-panel" data-testid="settings-panel-appearance">
      {!canManage && (
        <p className="permission-notice" data-testid="settings-readonly-appearance">
          <Icon name="lock" size={13} strokeWidth={2} />
          {PERMISSION_COPY.settings}
        </p>
      )}
      <p className="t-footnote t-tertiary">外观是家庭共享设置，保存后所有成员同步。</p>
      <fieldset className="fieldset-reset form-stack" disabled={!canManage || busy}>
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
              value={draft.mood}
              testIdPrefix="settings-appearance-mood"
              ariaLabel="视觉方向"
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
              value={draft.glass}
              testIdPrefix="settings-appearance-glass"
              ariaLabel="玻璃强度"
              onChange={(glass) => update({ glass })}
            />
          }
        />
        <SettingsRow
          label="减少动态"
          description="关闭转场与相机飞行动画。"
          control={
            <Switch
              checked={draft.reduceMotion}
              label="减少动态"
              disabled={!canManage}
              onChange={(reduceMotion) => update({ reduceMotion })}
            />
          }
        />
      </fieldset>
      {/* 对比度是本机无障碍偏好：不进入家庭共享保存流程，切换立即生效。 */}
      <div className="form-stack" data-testid="settings-contrast-local">
        <ContrastControl testIdPrefix="settings-appearance-contrast" />
      </div>
      <SettingsSaveBar
        tab="appearance"
        dirty={dirty}
        busy={busy}
        canManage={canManage}
        status={status}
        onSave={submit}
      />
    </div>
  );
}
