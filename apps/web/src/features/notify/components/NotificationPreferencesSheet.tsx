/**
 * 提醒中心「偏好」Sheet：按成员静音通知类型。
 *
 * 职责：展示五类可静音通知（低库存/临期/已过期/待归位/系统事件）的开关与说明；
 * 只改本人展示，不改家庭提醒规则（是否生成）。
 * 边界：开关即时保存；保存失败由页面反馈并恢复原值，不在本地伪造已保存状态。
 */
import type { ReactNode } from "react";

import { ReminderRow } from "../../../components/layout/ReminderRow";
import { Sheet } from "../../../components/layout/Sheet";
import { Switch } from "../../../components/Overlays";
import { Button } from "../../../components/ui";
import { Icon } from "../../../lib/icons";
import notifyPanels from "../../../components/screens/NotifyPanels.module.css";
import {
  MUTABLE_NOTIFICATION_KINDS,
  mutedKindDescription,
  notificationKindLabel,
  type MutableNotificationKind,
} from "../model";

export function NotificationPreferencesSheet({
  open,
  onClose,
  mutedKinds,
  pending,
  error,
  onRetry,
  onToggle,
}: {
  open: boolean;
  onClose: () => void;
  /** 已静音类型。 */
  mutedKinds: readonly MutableNotificationKind[];
  /** 偏好写进行中。 */
  pending: boolean;
  /** 偏好读失败文案；为空表示正常。 */
  error: string | null;
  onRetry: () => void;
  onToggle: (kind: MutableNotificationKind) => void;
}): ReactNode {
  return (
    <Sheet open={open} onClose={onClose} title="提醒偏好" subtitle="只影响你自己的提醒中心" detent="large">
      <div data-testid="notifications-preferences-sheet">
        <p className="notify-pref-hint t-caption t-secondary">
          静音后这类提醒不会出现在你的列表里；家庭提醒规则（是否生成提醒）仍由管理员维护。
        </p>

        {error && (
          <div className="inline-feedback inline-feedback--error" role="alert" data-testid="notifications-preferences-error">
            <Icon name="shield" size={14} strokeWidth={2} />
            <span>{error}</span>
            <button type="button" className={notifyPanels.linkBtn} onClick={onRetry} data-testid="notifications-preferences-retry">
              重试
            </button>
          </div>
        )}

        {MUTABLE_NOTIFICATION_KINDS.map((kind) => {
          const muted = mutedKinds.includes(kind);
          const caption = `${muted ? "已静音 · " : "显示中 · "}${mutedKindDescription(kind)}`;
          return (
            <ReminderRow
              key={kind}
              testId={`notify-pref-row-${kind}`}
              title={notificationKindLabel(kind)}
              caption={caption}
              captionTitle={caption}
              captionLines={2}
              trailing={
                <Switch
                  checked={!muted}
                  disabled={pending || error !== null}
                  label={`${notificationKindLabel(kind)}${muted ? "已静音" : "显示中"}`}
                  testId={`notify-pref-toggle-${kind}`}
                  onChange={() => onToggle(kind)}
                />
              }
            />
          );
        })}

        <Button variant="ghost" block onClick={onClose} testId="notifications-preferences-close">
          完成
        </Button>
      </div>
    </Sheet>
  );
}
