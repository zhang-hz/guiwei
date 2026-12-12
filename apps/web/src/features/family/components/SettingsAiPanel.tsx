/**
 * 家庭设置 · AI 与隐私：家庭 AI 开关、成员 AI 可用性与调用统计。
 *
 * 职责：本栏草稿统一随「保存设置」提交——家庭开关走家庭 PATCH，成员可用性逐位
 * 成员 PATCH，避免同一栏出现「即时保存 / 整页保存」两种心智。
 * 边界：不管理账号安全（`/account`）与外观；调用统计只读展示实际次数，不展示配额。
 * 依赖方向：family queries/mutations + 共享 SettingsRow/Switch；不依赖其它栏目。
 *
 * 关键不变量：未改动不发请求；成员列表按成员顺序提交；只读角色所有开关禁用并只给一句原因。
 */
import { useEffect, useMemo, useRef, useState } from "react";

import type { FamilyResponse, Member } from "@guiwei/shared";

import { Icon } from "../../../lib/icons";
import { Switch } from "../../../components/Overlays";
import { SettingsRow } from "../../../components/layout";
import { LinkButton } from "../../../components/ui/LinkButton";
import { isAppError } from "../../../data/http/app-error";
import { PERMISSION_COPY, roleBadgeClass, ROLE_LABELS } from "../model";
import {
  aiSavedDraft,
  changedAiMemberIds,
  isAiDraftDirty,
  isAiFamilyToggleDirty,
  type AiSettingsDraft,
} from "../settings-model";
import { useAiUsageQuery } from "../queries";
import { usePatchFamilyMutation, usePatchMemberMutation } from "../mutations";
import { SettingsSaveBar } from "./SettingsSaveBar";
import { useSettingsStatus } from "./settings-status";

/** AI 能力展示名；未收录的能力显示原始标识（内部能力名，不在普通页面展开）。 */
const CAPABILITY_LABELS: Readonly<Record<string, string>> = {
  add_item: "拍照识别",
  complete_item: "信息补全",
  storage_advice: "收纳建议",
  "find.parse": "找物理解",
  "find.answer": "找物回答",
  "web.search": "联网搜索",
  "model.author": "模型生成",
  "model.review": "模型审查",
  "system.memory": "家庭记忆",
};

export function SettingsAiPanel({
  family,
  members,
  canManage,
  onDirtyChange,
  reloadFamily,
}: {
  family: FamilyResponse["family"];
  members: readonly Member[];
  canManage: boolean;
  onDirtyChange: (dirty: boolean) => void;
  reloadFamily: () => Promise<FamilyResponse["family"] | undefined>;
}) {
  const saved = useMemo(() => aiSavedDraft(family, members), [family, members]);
  const [base, setBase] = useState<AiSettingsDraft>(saved);
  const [draft, setDraft] = useState<AiSettingsDraft>(saved);
  const [saving, setSaving] = useState(false);
  const { status, showStatus, showConflict, clearStatus } = useSettingsStatus();
  const patchFamily = usePatchFamilyMutation();
  const patchMember = usePatchMemberMutation();
  const usage = useAiUsageQuery(true);
  const dirty = isAiDraftDirty(draft, base);
  const busy = saving || patchFamily.isPending || patchMember.isPending;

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

  const toggleFamilyAi = (enabled: boolean) => {
    clearStatus();
    setDraft((current) => ({ ...current, enabled }));
  };

  const toggleMemberAi = (memberId: string, enabled: boolean) => {
    clearStatus();
    setDraft((current) => ({
      ...current,
      memberAi: { ...current.memberAi, [memberId]: enabled },
    }));
  };

  const submit = () => {
    void (async () => {
      setSaving(true);
      try {
        if (isAiFamilyToggleDirty(draft, family)) {
          await patchFamily.mutateAsync({
            patch: { settings: { ai: { enabled: draft.enabled } } },
            version: family.version,
          });
        }
        for (const memberId of changedAiMemberIds(draft, members)) {
          await patchMember.mutateAsync({
            memberId,
            patch: { aiEnabled: draft.memberAi[memberId] ?? false },
          });
        }
        setBase(draft);
        showStatus({ tone: "notice", text: "已保存" });
      } catch (error) {
        if (isAppError(error) && error.status === 409) {
          const latest = await reloadFamily();
          if (latest) {
            const next = aiSavedDraft(latest, members);
            setBase(next);
            setDraft(next);
          }
          showConflict("家人刚修改过，已载入最新内容");
          return;
        }
        showStatus({
          tone: "error",
          text: isAppError(error) ? error.title : "没有保存成功，请重试",
        });
      } finally {
        setSaving(false);
      }
    })();
  };

  const capabilities = usage.data?.byCapability ?? [];

  return (
    <div className="settings-panel" data-testid="settings-panel-ai">
      {!canManage && (
        <p className="permission-notice" data-testid="settings-readonly-ai">
          <Icon name="lock" size={13} strokeWidth={2} />
          {PERMISSION_COPY.settings}
        </p>
      )}

      <fieldset className="fieldset-reset form-stack" disabled={!canManage || busy}>
        <SettingsRow
          label="AI 找物与识别"
          description="关闭后仍可关键词找物与手动填写。"
          control={
            <Switch
              checked={draft.enabled}
              label="家庭 AI 开关"
              disabled={!canManage || busy}
              onChange={toggleFamilyAi}
            />
          }
        />

        {canManage ? (
          <section className="field-group" aria-label="成员可用性">
            <h3 className="t-headline">成员可用性</h3>
            <p className="t-footnote t-tertiary">按成员授予 AI 找物与识别。</p>
            <div className="list-group">
              {members.map((member) => (
                <div
                  key={member.id}
                  className="list-row"
                  data-testid={`settings-ai-member-${member.id}`}
                >
                  <span className={roleBadgeClass(member.role)}>{ROLE_LABELS[member.role]}</span>
                  <span className="list-row__body">
                    <span className="list-row__title">{member.displayName}</span>
                    <span className="list-row__caption u-wrap">
                      {draft.memberAi[member.id] ? "可使用 AI" : "未授予 AI"}
                    </span>
                  </span>
                  <Switch
                    checked={draft.memberAi[member.id] ?? false}
                    label={`${member.displayName} 的 AI 可用性`}
                    disabled={busy}
                    onChange={(enabled) => toggleMemberAi(member.id, enabled)}
                  />
                </div>
              ))}
            </div>
          </section>
        ) : (
          <p className="inline-hint">成员可用性仅管理员可调整。</p>
        )}
      </fieldset>

      <section className="field-group" aria-label="AI 调用">
        <h3 className="t-headline">AI 调用</h3>
        <p className="t-footnote t-tertiary">本月实际调用次数，仅作统计。</p>
        <div className="usage-list" data-testid="settings-ai-usage">
          {usage.isPending && <p className="inline-hint">正在读取调用记录…</p>}
          {usage.isError && (
            <div className="row gap-3 form-field__error" role="alert" data-testid="settings-ai-usage-error">
              <span>调用记录暂时取不到：可能是网络或服务暂时不可用。</span>
              <LinkButton
                tone="accent"
                testId="settings-ai-usage-retry"
                onClick={() => void usage.refetch()}
              >
                重试
              </LinkButton>
            </div>
          )}
          {usage.data && capabilities.length === 0 && (
            <p className="inline-hint">本月还没有调用。</p>
          )}
          {capabilities.slice(0, 4).map((entry) => (
            <div key={entry.capability} className="usage-row">
              <span className="usage-row__head">
                <span>{CAPABILITY_LABELS[entry.capability] ?? entry.capability}</span>
                <span>{entry.used} 次</span>
              </span>
            </div>
          ))}
        </div>
      </section>

      <p className="t-footnote t-tertiary">
        AI 只使用这个家庭里的物品与空间信息来识别、找物和给建议；可以随时关闭家庭 AI，或按成员停用。
      </p>

      <SettingsSaveBar
        tab="ai"
        dirty={dirty}
        busy={busy}
        canManage={canManage}
        status={status}
        onSave={submit}
      />
    </div>
  );
}
