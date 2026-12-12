/**
 * 家庭设置 · 账号与安全：个人账号入口 + 家庭归属（转移所有权 / 退出家庭）。
 *
 * 职责：只做「入口与归属操作」。用户名、密码、Passkey、恢复码与登录设备全部在
 * `/account` 管理，本栏不复制账号安全状态与表单。
 * 边界：本栏没有保存条，两类操作都在 Sheet 内即时完成；转移入口复用
 * `OwnershipTransferSection`，退出家庭保留二次确认。
 * 依赖方向：会话 provider + family mutations/security-model + 共享 Sheet/ActionBar。
 */
import { useState } from "react";
import type { ApiRole, Member } from "@guiwei/shared";

import { Icon } from "../../../lib/icons";
import { useSession } from "../../../app/providers/SessionProvider";
import { usePlatformNavigate } from "../../../platform/usePlatformNavigate";
import { ActionBar, Sheet } from "../../../components/layout";
import { Button } from "../../../components/ui";
import { canLeaveFamily } from "../model";
import { useLeaveFamilyMutation } from "../mutations";
import { leaveFamilyError } from "../security-model";
import {
  SecurityActionRow,
  SecurityError,
  SecuritySectionHead,
} from "./AccountSecurityForms";
import { OwnershipTransferSection } from "./OwnershipTransferSection";
import type { SectionFeedback } from "./feedback";

export function SettingsAccountPanel({
  role,
  members,
  onFeedback,
  onOpenAccount,
}: {
  role: ApiRole | null;
  members: readonly Member[];
  onFeedback: SectionFeedback;
  /** 打开 `/account`；由设置页统一处理未保存修改拦截。 */
  onOpenAccount: () => void;
}) {
  const navigate = usePlatformNavigate();
  const { session, applySession, clearSession } = useSession();
  const leave = useLeaveFamilyMutation();
  const [leaveOpen, setLeaveOpen] = useState(false);
  const [leaveError, setLeaveError] = useState<string | null>(null);

  const confirmLeave = () => {
    setLeaveError(null);
    leave.mutate(undefined, {
      onSuccess: (nextSession) => {
        if (nextSession) applySession(nextSession);
        else clearSession();
        navigate("/onboarding", { replace: true });
      },
      onError: (error) => setLeaveError(leaveFamilyError(error)),
    });
  };

  return (
    <div className="settings-panel" data-testid="settings-panel-security">
      <SecuritySectionHead title="账号与安全" hint="仅你自己可见" />
      <div className="list-group" data-testid="settings-account-entry">
        <SecurityActionRow
          icon="lock"
          title="账号与安全"
          caption={`用户名 ${session?.user.loginId ?? "—"}；密码、Passkey、恢复码与登录设备都在这里管理`}
          actionLabel="去管理"
          testId="settings-open-account"
          onClick={onOpenAccount}
        />
      </div>

      <SecuritySectionHead title="家庭归属" hint="危险操作" />
      {members.length > 0 && (
        <OwnershipTransferSection role={role} members={members} onFeedback={onFeedback} />
      )}

      {canLeaveFamily(role) ? (
        <div className="list-group">
          <div className="list-row">
            <span className="list-row__icon">
              <Icon name="users" size={17} strokeWidth={1.9} />
            </span>
            <span className="list-row__body">
              <span className="list-row__title">退出家庭</span>
              <span className="list-row__caption u-wrap">
                退出后需要重新接受邀请才能访问这个家庭
              </span>
            </span>
            <Button
              variant="ghost"
              size="sm"
              testId="family-leave"
              onClick={() => {
                setLeaveError(null);
                setLeaveOpen(true);
              }}
            >
              退出
            </Button>
          </div>
        </div>
      ) : (
        <div className="list-group">
          <div className="list-row" data-testid="family-leave-owner-blocked">
            <span className="list-row__icon">
              <Icon name="users" size={17} strokeWidth={1.9} />
            </span>
            <span className="list-row__body">
              <span className="list-row__title">退出家庭</span>
              <span className="list-row__caption u-wrap">
                你是家庭所有者，需要先在成员列表转移所有权
              </span>
            </span>
          </div>
        </div>
      )}

      <Sheet
        open={leaveOpen}
        onClose={() => setLeaveOpen(false)}
        title="退出家庭"
        subtitle="这会移除你的家庭成员身份"
        footer={
          <ActionBar
            primary={{
              label: "确认退出家庭",
              busy: leave.isPending,
              busyLabel: "正在退出…",
              onClick: confirmLeave,
              testId: "family-leave-confirm",
            }}
            secondary={{ label: "取消", onClick: () => setLeaveOpen(false) }}
            variant="pinned"
          />
        }
      >
        <div data-testid="family-leave-sheet">
          <p className="security-warning">
            退出后你将立即失去这个家庭的数据访问权限；家庭里的物品与空间不会被删除。
          </p>
          <SecurityError text={leaveError} testId="family-leave-error" />
        </div>
      </Sheet>
    </div>
  );
}
