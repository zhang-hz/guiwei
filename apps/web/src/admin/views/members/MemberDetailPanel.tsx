/**
 * 成员详情抽屉：账号、登录安全与治理动作的唯一二级对象。
 *
 * 职责：
 * - 展示账号事实（显示名/登录名/角色/状态/加入时间/最近登录）与停用元数据；
 * - 展示 owner 可见的登录安全总览（活跃会话、Passkey、恢复码、是否已设密码），并支持定向吊销；
 * - 汇总该成员的全部治理动作入口（角色变更、改显示名/用户名/密码、停用或恢复、移除、审计记录）；
 *   成员表行内不再渲染角色选择器，角色徽标之外的动作只在详情完成（规格 §13.3/§13.5）。
 *
 * 边界：
 * - 不重写角色/成员规则：角色候选与移除能力来自 `members/model.memberActionState`（其内部再复用
 *   `features/family/model`），停用能力来自 `accountLifecycleState`；
 * - 不返回、不展示会话 token、Passkey 公钥或恢复码明文（服务端只给治理事实）；
 * - 所有写操作由父视图执行（本组件只触发回调），吊销在本组件内确认后直接提交并刷新安全总览；
 * - 所有权转移不在管理台提供第二入口：需要到客户端家庭设置完成，避免双套治理。
 *
 * 依赖方向：共享 Inspector/MetaRow/Button + `features/admin` 查询与 mutation；
 * 不依赖客户端家庭页组件。
 */
import { useCallback, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import type { ApiRole } from "@guiwei/shared";

import { MetaRow } from "../../../components/Bits";
import { DesktopInspector, DesktopInspectorSection } from "../../../components/desktop/Inspector";
import { Button } from "../../../components/ui";
import styles from "../../../components/screens/AdminMembers.module.css";
import { useAdminMemberSecurityQuery } from "../../../features/admin/queries";
import { useRevokeMemberCredentialMutation } from "../../../features/admin/mutations";
import { describeAccountAdminError, formatDateTime } from "../../../features/admin/model";
import { ROLE_LABELS, roleBadgeClass } from "../../../features/family/model";
import {
  ACCOUNT_STATUS_LABELS,
  accountLifecycleState,
  accountStatusClass,
  authMethodLabel,
  formatLastLogin,
  memberActionState,
  memberAuditHref,
  memberSecurityDigest,
  passkeySummaryText,
  recoverySummaryText,
  sessionSummaryText,
  type MemberRoleOption,
  type MemberTableRow,
} from "./model";

/** 需要二次确认的吊销目标（行内两步确认，避免另起模态层）。 */
type RevokeTarget =
  | { kind: "session"; id: string; label: string }
  | { kind: "sessions"; id: null; label: string }
  | { kind: "passkey"; id: string; label: string }
  | { kind: "recovery-codes"; id: null; label: string };

/** 成员详情抽屉属性。 */
export interface MemberDetailPanelProps {
  row: MemberTableRow | null;
  open: boolean;
  actor: ApiRole | null;
  online: boolean;
  /** 父视图的全局反馈出口（Toast/结果条由父视图统一）。 */
  onFeedback: (tone: "notice" | "error", text: string) => void;
  onChangeDisplayName: () => void;
  onRename: () => void;
  onPassword: () => void;
  /** 角色变更：由父视图打开既有确认 Dialog（本组件不直接写）。 */
  onChangeRole: (role: MemberRoleOption["value"]) => void;
  /** 打开停用/恢复确认对话框。 */
  onToggleStatus: () => void;
  onRemove: () => void;
  onClose: () => void;
}

/** 成员详情抽屉。 */
export default function MemberDetailPanel({
  row,
  open,
  actor,
  online,
  onFeedback,
  onChangeDisplayName,
  onRename,
  onPassword,
  onChangeRole,
  onToggleStatus,
  onRemove,
  onClose,
}: MemberDetailPanelProps) {
  const isOwner = actor === "owner";
  const security = useAdminMemberSecurityQuery(open && isOwner && row ? row.userId : null);
  const revoke = useRevokeMemberCredentialMutation();
  const [confirming, setConfirming] = useState<RevokeTarget | null>(null);

  const actionState = useMemo(
    () => (row ? memberActionState(actor, row) : null),
    [actor, row],
  );
  const lifecycle = useMemo(
    () => (row ? accountLifecycleState(actor, row) : null),
    [actor, row],
  );

  const submitRevoke = useCallback(
    (target: RevokeTarget) => {
      if (!row || revoke.isPending) return;
      if (!online) {
        onFeedback("error", "当前离线，吊销登录设备需要联网。");
        return;
      }
      const input =
        target.kind === "session"
          ? { kind: "session" as const, userId: row.userId, sessionId: target.id }
          : target.kind === "passkey"
            ? { kind: "passkey" as const, userId: row.userId, passkeyId: target.id }
            : target.kind === "sessions"
              ? { kind: "sessions" as const, userId: row.userId }
              : { kind: "recovery-codes" as const, userId: row.userId };
      revoke.mutate(input, {
        onSuccess: (result) => {
          setConfirming(null);
          const text =
            result.revoked > 0
              ? `已吊销：${target.label}（${String(result.revoked)} 项）。`
              : `${target.label}已经不存在或已吊销。`;
          onFeedback("notice", text);
          void security.refetch();
        },
        onError: (error) => {
          setConfirming(null);
          onFeedback("error", describeAccountAdminError(error));
        },
      });
    },
    [row, revoke, online, onFeedback, security],
  );

  if (row === null) return null;
  const securityReady = security.data !== undefined && security.data !== null;
  const digest = securityReady ? memberSecurityDigest(security.data) : null;
  const statusMeta = securityReady ? security.data.statusMeta : null;

  const footer = isOwner ? (
    <div className="adm-members__detail-actions">
      <Button variant="primary" size="sm" disabled={!online} onClick={onChangeDisplayName} testId="admin-member-detail-display-name">
        改显示名
      </Button>
      <Button
        variant="ghost"
        size="sm"
        disabled={!online}
        title={!online ? "当前离线，账号治理需要联网" : undefined}
        onClick={onRename}
        testId="admin-member-detail-rename"
      >
        改用户名
      </Button>
      <Button
        variant="ghost"
        size="sm"
        disabled={!online}
        title={!online ? "当前离线，账号治理需要联网" : undefined}
        onClick={onPassword}
        testId="admin-member-detail-password"
      >
        改密码
      </Button>
      {row.status === "suspended" ? (
        <Button
          variant="primary"
          size="sm"
          disabled={!lifecycle?.canResume || !online}
          title={lifecycle?.resumeDisabledReason ?? (!online ? "当前离线" : undefined)}
          onClick={onToggleStatus}
          testId="admin-member-detail-resume"
        >
          恢复账号
        </Button>
      ) : (
        <Button
          variant="danger"
          size="sm"
          disabled={!lifecycle?.canSuspend || !online}
          title={lifecycle?.suspendDisabledReason ?? (!online ? "当前离线" : undefined)}
          onClick={onToggleStatus}
          testId="admin-member-detail-suspend"
        >
          停用账号
        </Button>
      )}
      <Button
        variant="ghost"
        size="sm"
        disabled={!actionState?.canRemove || !online}
        title={actionState?.removeDisabledReason ?? (!online ? "当前离线" : undefined)}
        onClick={onRemove}
        testId="admin-member-detail-remove"
      >
        移除成员
      </Button>
    </div>
  ) : undefined;

  return (
    <DesktopInspector
      open={open}
      title={row.displayName}
      subtitle={`${isOwner && row.loginId ? `${row.loginId} · ` : ""}${ACCOUNT_STATUS_LABELS[row.status ?? "active"] ?? "成员"}`}
      meta={isOwner ? row.userId : row.memberId}
      onClose={onClose}
      actions={footer}
      testId="admin-member-detail"
    >
      <DesktopInspectorSection id="identity" title="账号与成员关系">
        <MetaRow label="显示名">{row.displayName}</MetaRow>
        {isOwner ? (
          <MetaRow label="登录名">{row.loginId ?? "—"}</MetaRow>
        ) : (
          <MetaRow label="登录名">仅家庭所有者可见</MetaRow>
        )}
        <MetaRow label="角色">
          <span className="adm-members__role-cell">
            <span className={roleBadgeClass(row.role)} data-testid="admin-member-detail-role-badge">
              {ROLE_LABELS[row.role]}
            </span>
            {actionState?.canChangeRole ? (
              <select
                className="adm-input adm-members__role-select"
                value=""
                aria-label={`调整 ${row.displayName} 的角色（当前${ROLE_LABELS[row.role]}）`}
                disabled={!online}
                title={!online ? "当前离线，角色变更需要联网" : undefined}
                onChange={(event) => {
                  const next = event.target.value as MemberRoleOption["value"] | "";
                  if (next) onChangeRole(next);
                }}
                data-testid={`admin-member-detail-role-${row.memberId}`}
              >
                <option value="">调整角色…</option>
                {actionState.roleOptions.map((option) => (
                  <option key={option.value} value={option.value}>
                    改为{option.label}
                  </option>
                ))}
              </select>
            ) : (
              <span className="adm-members__hint">
                {actionState?.roleDisabledReason ?? "—"}
              </span>
            )}
          </span>
        </MetaRow>
        <MetaRow label="账号状态">
          {row.status === null ? (
            "仅家庭所有者可见"
          ) : (
            <span className={accountStatusClass(row.status)} data-testid="admin-member-detail-status">
              {ACCOUNT_STATUS_LABELS[row.status]}
            </span>
          )}
        </MetaRow>
        <MetaRow label="加入家庭">{formatDateTime(row.joinedAt)}</MetaRow>
        <MetaRow label="最近登录">{formatLastLogin(row.lastLoginAt)}</MetaRow>
        {statusMeta && (statusMeta.changedAt || statusMeta.reason) ? (
          <MetaRow label="最近状态变更">
            {[
              statusMeta.changedAt ? formatDateTime(statusMeta.changedAt) : null,
              statusMeta.changedByName ? `操作者 ${statusMeta.changedByName}` : null,
              statusMeta.reason ? `原因：${statusMeta.reason}` : null,
            ]
              .filter(Boolean)
              .join(" · ")}
          </MetaRow>
        ) : null}
        <p className={`adm-members__hint ${styles.hint}`}>
          管理台负责账号与成员治理；Passkey、恢复码与改密等个人安全自助在客户端「账号」页完成。
        </p>
      </DesktopInspectorSection>

      <DesktopInspectorSection
        id="security"
        title="登录安全"
        aside={
          digest ? (
            <span className={digest.loginRisk ? "badge badge--danger" : "badge badge--muted"}>
              {digest.loginRisk ? "无可用登录方式" : `${String(digest.sessionCount)} 个会话`}
            </span>
          ) : undefined
        }
      >
        {!isOwner ? (
          <p className={`adm-members__hint ${styles.hint}`}>登录设备与 Passkey 仅家庭所有者可见。</p>
        ) : security.isPending ? (
          <p className={`adm-members__hint ${styles.hint}`} data-testid="admin-member-security-loading">
            正在读取会话与 Passkey…
          </p>
        ) : security.isError ? (
          <div className="adm-members__security-error">
            <p className={`adm-members__hint ${styles.hint}`} role="alert">
              {describeAccountAdminError(security.error)}
            </p>
            <Button variant="ghost" size="sm" onClick={() => void security.refetch()} disabled={!online}>
              重试
            </Button>
          </div>
        ) : security.data ? (
          <>
            {digest ? <p className={`adm-members__hint ${styles.hint}`}>{digest.text}</p> : null}

            <div className="adm-members__security-block">
              <div className="adm-members__security-head">
                <h4>登录设备（{security.data.sessions.length}）</h4>
                {security.data.sessions.length > 0 ? (
                  confirming?.kind === "sessions" ? (
                    <span className="adm-members__inline-confirm">
                      <Button
                        variant="danger"
                        size="sm"
                        disabled={revoke.isPending || !online}
                        onClick={() => submitRevoke(confirming)}
                        testId="admin-member-sessions-revoke-confirm"
                      >
                        确认全部退出
                      </Button>
                      <Button variant="ghost" size="sm" onClick={() => setConfirming(null)}>
                        取消
                      </Button>
                    </span>
                  ) : (
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => setConfirming({ kind: "sessions", id: null, label: "全部登录会话" })}
                      disabled={!online}
                      testId="admin-member-sessions-revoke"
                    >
                      全部退出
                    </Button>
                  )
                ) : null}
              </div>
              {security.data.sessions.length === 0 ? (
                <p className={`adm-members__hint ${styles.hint}`}>没有活跃登录会话。</p>
              ) : (
                <ul className="adm-members__security-list">
                  {security.data.sessions.map((session) => {
                    const isConfirm =
                      confirming?.kind === "session" && confirming.id === session.id;
                    return (
                      <li key={session.id} className="adm-members__security-row">
                        <span className="adm-members__security-main">
                          <span>{session.deviceName}</span>
                          <span className={`adm-members__hint ${styles.hint}`}>
                            {sessionSummaryText(session)} · {authMethodLabel(session.authMethod)}登录
                          </span>
                        </span>
                        {isConfirm ? (
                          <span className="adm-members__inline-confirm">
                            <Button
                              variant="danger"
                              size="sm"
                              disabled={revoke.isPending || !online}
                              onClick={() => submitRevoke(confirming)}
                            >
                              确认吊销
                            </Button>
                            <Button variant="ghost" size="sm" onClick={() => setConfirming(null)}>
                              取消
                            </Button>
                          </span>
                        ) : (
                          <Button
                            variant="ghost"
                            size="sm"
                            disabled={!online || revoke.isPending}
                            onClick={() =>
                              setConfirming({ kind: "session", id: session.id, label: session.deviceName })
                            }
                            testId={`admin-member-session-revoke-${session.id}`}
                          >
                            吊销
                          </Button>
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>

            <div className="adm-members__security-block">
              <div className="adm-members__security-head">
                <h4>Passkey（{security.data.passkeys.length}）</h4>
              </div>
              {security.data.passkeys.length === 0 ? (
                <p className={`adm-members__hint ${styles.hint}`}>
                  没有 Passkey：该成员只能使用密码或恢复码登录。
                </p>
              ) : (
                <ul className="adm-members__security-list">
                  {security.data.passkeys.map((passkey) => {
                    const isConfirm =
                      confirming?.kind === "passkey" && confirming.id === passkey.id;
                    return (
                      <li key={passkey.id} className="adm-members__security-row">
                        <span className="adm-members__security-main">
                          <span>{passkey.deviceName}</span>
                          <span className={`adm-members__hint ${styles.hint}`}>
                            {passkeySummaryText(passkey)}
                          </span>
                        </span>
                        {isConfirm ? (
                          <span className="adm-members__inline-confirm">
                            <Button
                              variant="danger"
                              size="sm"
                              disabled={revoke.isPending || !online}
                              onClick={() => submitRevoke(confirming)}
                            >
                              确认吊销
                            </Button>
                            <Button variant="ghost" size="sm" onClick={() => setConfirming(null)}>
                              取消
                            </Button>
                          </span>
                        ) : (
                          <Button
                            variant="ghost"
                            size="sm"
                            disabled={!online || revoke.isPending}
                            onClick={() =>
                              setConfirming({ kind: "passkey", id: passkey.id, label: passkey.deviceName })
                            }
                          >
                            吊销
                          </Button>
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>

            <div className="adm-members__security-block">
              <div className="adm-members__security-head">
                <h4>恢复码与密码</h4>
                {security.data.recovery.availableCount > 0 ? (
                  confirming?.kind === "recovery-codes" ? (
                    <span className="adm-members__inline-confirm">
                      <Button
                        variant="danger"
                        size="sm"
                        disabled={revoke.isPending || !online}
                        onClick={() => submitRevoke(confirming)}
                      >
                        确认吊销
                      </Button>
                      <Button variant="ghost" size="sm" onClick={() => setConfirming(null)}>
                        取消
                      </Button>
                    </span>
                  ) : (
                    <Button
                      variant="ghost"
                      size="sm"
                      disabled={!online}
                      onClick={() =>
                        setConfirming({ kind: "recovery-codes", id: null, label: "全部可用恢复码" })
                      }
                    >
                      吊销恢复码
                    </Button>
                  )
                ) : null}
              </div>
              <MetaRow label="恢复码">{recoverySummaryText(security.data.recovery)}</MetaRow>
              <MetaRow label="密码">
                {security.data.passwordSet ? "已设置（可密码登录）" : "未设置（只能 Passkey/恢复码登录）"}
              </MetaRow>
            </div>
          </>
        ) : null}
      </DesktopInspectorSection>

      <DesktopInspectorSection id="governance" title="治理与审计">
        <MetaRow label="角色调整">
          {actionState?.canChangeRole ? "在顶部「角色」处选择目标角色后确认" : (actionState?.roleDisabledReason ?? "—")}
        </MetaRow>
        <MetaRow label="移除成员">
          {actionState?.canRemove ? "可从底部动作移除（会吊销其会话）" : (actionState?.removeDisabledReason ?? "—")}
        </MetaRow>
        <MetaRow label="所有权转移">
          需要在客户端「家庭设置」完成（管理台不提供第二套入口）。
        </MetaRow>
        <MetaRow label="审计记录">
          {row.role === "owner" ? (
            "owner 的变更同样写审计"
          ) : (
            <Link
              className="btn btn--link tap-target"
              data-tone="neutral"
              to={memberAuditHref(row.userId)}
              data-testid="admin-member-detail-audit-link"
            >
              查看此人相关审计
            </Link>
          )}
        </MetaRow>
      </DesktopInspectorSection>
    </DesktopInspector>
  );
}
