/**
 * 设置栏目底部保存条：只在当前栏目有改动（或刚产生保存反馈）时出现。
 *
 * 职责：统一「保存设置 / 保存中… / 已保存 / 保存失败 / 多人冲突」的呈现位置与文案，
 * 五个栏目共用一处，避免每栏各写一种保存心智。
 *
 * 边界：不持有草稿、不发请求；保存动作仍由栏目组件通过 feature mutation 提交。
 * 依赖方向：共享 ActionBar + 图标；不依赖路由。
 */
import { Icon } from "../../../lib/icons";
import { useOnlineStatus } from "../../../lib/use-online-status";
import { ActionBar } from "../../../components/layout";
import type { FamilySettingsTabId } from "../settings-model";
import type { SettingsStatus } from "./settings-status";

export interface SettingsSaveBarProps {
  /** 栏目 id，用于稳定选择器；同一页面只渲染当前栏目的保存条。 */
  tab: FamilySettingsTabId;
  /** 当前栏目是否有未保存改动；无改动且无反馈时不渲染。 */
  dirty: boolean;
  /** 是否正在提交；提交中禁用主操作防止重复提交。 */
  busy: boolean;
  /** 是否有编辑权限；只读时保存条不出现（控件已禁用）。 */
  canManage: boolean;
  /** 行内状态（成功/冲突/失败）。 */
  status: SettingsStatus | null;
  onSave: () => void;
}

/** 设置栏目底部保存条。 */
export function SettingsSaveBar({
  tab,
  dirty,
  busy,
  canManage,
  status,
  onSave,
}: SettingsSaveBarProps) {
  const online = useOnlineStatus();
  if (!dirty && !status) return null;
  return (
    <div className="settings-save" data-testid={`settings-save-${tab}`}>
      {status && (
        <div
          className={`inline-feedback inline-feedback--${status.tone}`}
          role={status.tone === "error" ? "alert" : "status"}
          data-testid={`settings-status-${tab}`}
          data-tone={status.tone}
        >
          <Icon name={status.tone === "error" ? "shield" : "check"} size={14} strokeWidth={2} />
          <span>{status.text}</span>
        </div>
      )}
      {dirty && canManage && (
        <ActionBar
          variant="inline"
          notice={
            online ? undefined : (
              <span data-testid={`settings-offline-${tab}`}>
                当前离线，保存需要联网；恢复网络后再试。
              </span>
            )
          }
          primary={{
            label: "保存设置",
            busy,
            busyLabel: "保存中…",
            disabled: busy || !online,
            onClick: onSave,
            testId: `settings-save-button-${tab}`,
          }}
        />
      )}
    </div>
  );
}
