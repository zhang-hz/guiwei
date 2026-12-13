/**
 * 家庭设置 · 基本信息：家庭名、时区、容量默认与提醒默认。
 *
 * 职责：持有本栏草稿、校验与保存；切换选项卡时面板保持挂载，草稿不丢。
 * 边界：不渲染页面骨架与页签；不直接访问 DataSource（写命令走 feature mutation）。
 * 依赖方向：字段组组件 + `features/family` model/mutations；不依赖其它栏目。
 *
 * 结构：页面内容只由共享布局原语组织——三个 `CardSection`（家庭资料 / 容量默认件位 /
 * 提醒默认）按 `Stack gap="section"` 排列，卡片内部节奏由各字段组的原语提供；
 * 本文件不声明字号、间距、分隔线。
 *
 * 关键不变量：只有本栏有改动时才出现保存条；保存只提交本栏字段；409 冲突时
 * 载入服务端最新值并给一次行内说明，不静默覆盖用户输入。
 */
import { useEffect, useMemo, useRef, useState } from "react";

import type { FamilyResponse } from "@guiwei/shared";

import { Icon } from "../../../lib/icons";
import { Stack } from "../../../components/layout";
import { isAppError } from "../../../data/http/app-error";
import {
  PERMISSION_COPY,
  validateFamilySettingsDraft,
  type FamilySettingsDraft,
} from "../model";
import {
  basicDraftPatch,
  basicSavedDraft,
  isBasicDraftDirty,
} from "../settings-model";
import { usePatchFamilyMutation } from "../mutations";
import { SettingsBasicFields } from "./SettingsBasicFields";
import { SettingsCapacityFields } from "./SettingsCapacityFields";
import { SettingsReminderFields } from "./SettingsReminderFields";
import { SettingsSaveBar } from "./SettingsSaveBar";
import { useSettingsStatus } from "./settings-status";

export function SettingsBasicPanel({
  family,
  canManage,
  onDirtyChange,
  reloadFamily,
}: {
  family: FamilyResponse["family"];
  canManage: boolean;
  onDirtyChange: (dirty: boolean) => void;
  /** 409 后重新读取家庭并返回最新数据；加载失败返回 undefined。 */
  reloadFamily: () => Promise<FamilyResponse["family"] | undefined>;
}) {
  const saved = useMemo(() => basicSavedDraft(family), [family]);
  const [base, setBase] = useState<FamilySettingsDraft>(saved);
  const [draft, setDraft] = useState<FamilySettingsDraft>(saved);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const { status, showStatus, showConflict, clearStatus } = useSettingsStatus();
  const patchFamily = usePatchFamilyMutation();
  const busy = patchFamily.isPending;
  const dirty = isBasicDraftDirty(draft, base);

  const dirtyRef = useRef(dirty);
  dirtyRef.current = dirty;
  useEffect(() => onDirtyChange(dirty), [dirty, onDirtyChange]);

  // 家庭版本变化（他人保存/自己保存/冲突后重取）：未编辑时跟随最新值；
  // 正在编辑时只更新基准值，让未保存判定对最新服务端数据仍然成立。
  useEffect(() => {
    if (dirtyRef.current) {
      setBase(saved);
      return;
    }
    setBase(saved);
    setDraft(saved);
  }, [saved]);

  const update = (patch: Partial<FamilySettingsDraft>) => {
    clearStatus();
    setDraft((current) => ({ ...current, ...patch }));
  };

  const submit = () => {
    const validation = validateFamilySettingsDraft(draft);
    setErrors(validation);
    if (Object.keys(validation).length > 0) return;
    patchFamily.mutate(
      { patch: basicDraftPatch(draft), version: family.version },
      {
        onSuccess: (data) => {
          const next = basicSavedDraft(data.family);
          setBase(next);
          setDraft(next);
          setErrors({});
          showStatus({ tone: "notice", text: "已保存" });
        },
        onError: (error) => {
          if (isAppError(error) && error.status === 409) {
            void reloadFamily().then((latest) => {
              if (latest) {
                const next = basicSavedDraft(latest);
                setBase(next);
                setDraft(next);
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
    <Stack gap="section" data-testid="settings-panel-basic">
      {!canManage && (
        <p className="permission-notice" data-testid="settings-readonly-basic">
          <Icon name="lock" size={13} strokeWidth={2} />
          {PERMISSION_COPY.settings}
        </p>
      )}
      <SettingsBasicFields
        draft={draft}
        canManage={canManage && !busy}
        errors={errors}
        onChange={update}
      />
      <SettingsCapacityFields
        draft={draft}
        canManage={canManage && !busy}
        errors={errors}
        onChange={update}
      />
      <SettingsReminderFields
        draft={draft}
        canManage={canManage && !busy}
        errors={errors}
        onChange={update}
      />
      <SettingsSaveBar
        tab="basic"
        dirty={dirty}
        busy={busy}
        canManage={canManage}
        status={status}
        onSave={submit}
      />
    </Stack>
  );
}
