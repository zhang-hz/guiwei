/**
 * 人员视图 · 邀请记录折叠面板（次要入口）。
 *
 * 职责：显示待处理邀请数；展开后默认列出待处理邀请（角色/有效期/状态 + 撤销），
 * 「全部记录」按需通过 `status=all` 读取终态历史（已撤销/用尽/过期，只读 + 重新创建），
 * 并提供「创建邀请链接」入口。两人场景的主路径是「添加用户」，邀请默认收起，不占据首屏注意力。
 *
 * 边界：
 * - 只做展示与撤销确认；创建邀请对话框与命令入口由父视图持有（命令面板共用同一入口）；
 * - 不展示 token 前缀/内部字段（设计 U-C6）；历史邀请的 token 明文不可再取，只能创建时复制；
 * - 权限只调用家庭域 `canManageFamily` 与成员视图 `canInviteMembers` 的既有判定，不复制角色矩阵；
 * - 邀请行展示状态由成员视图纯逻辑 `invitationViewState` 派生，不在组件里重复拼文案；
 * - 默认只拉待处理查询；终态历史只在用户切到「全部记录」时请求，避免历史记录占用首屏。
 *
 * 依赖方向：家庭域查询/变更 hooks、成员视图纯逻辑（`./model`）与共享 Dialog；不依赖管理台壳层。
 */
import { useCallback, useState } from "react";
import type { ApiRole, Invitation, InvitationListStatus } from "@guiwei/shared";

import { Button } from "../../../components/ui";
import { Segmented } from "../../../components/Overlays";
import { DesktopDialog } from "../../../components/desktop/Dialog";
import { describeAdminError, formatDateTime } from "../../../features/admin/model";
import { canManageFamily } from "../../../features/family/model";
import { useFamilyInvitationsQuery } from "../../../features/family/queries";
import { useRevokeInvitationMutation } from "../../../features/family/mutations";
import { canInviteMembers, invitationViewState } from "./model";
import styles from "../../../components/screens/AdminMembers.module.css";

/** 邀请记录面板属性。 */
export interface InvitationsPanelProps {
  actor: ApiRole | null;
  /** 当前是否在线；离线禁用创建/撤销。 */
  online: boolean;
  /** 打开「创建邀请链接」对话框（父视图持有对话框状态与命令入口）。 */
  onCreateInvite: () => void;
  /** 按历史邀请参数重新创建（token 明文不可再取，重发=创建新链接）。 */
  onRecreate: (invitation: Invitation) => void;
  /** 行内反馈（成功/失败一句话）。 */
  onFeedback: (tone: "error" | "notice", text: string) => void;
}

/** 邀请记录折叠面板。 */
export default function InvitationsPanel({
  actor,
  online,
  onCreateInvite,
  onRecreate,
  onFeedback,
}: InvitationsPanelProps) {
  const revokeInvitation = useRevokeInvitationMutation();
  const [expanded, setExpanded] = useState(false);
  const [filter, setFilter] = useState<InvitationListStatus>("pending");
  const [revokeTarget, setRevokeTarget] = useState<Invitation | null>(null);

  const manageable = canManageFamily(actor);
  const invitable = canInviteMembers(actor);
  // 默认只查待处理；「全部记录」按需请求终态历史（服务端保留 30 天后清理）。
  const pendingQuery = useFamilyInvitationsQuery(manageable, "pending");
  const historyQuery = useFamilyInvitationsQuery(manageable && expanded && filter === "all", "all");
  const activeQuery = filter === "all" ? historyQuery : pendingQuery;

  const confirmRevoke = useCallback(() => {
    if (!revokeTarget) return;
    if (!online) {
      setRevokeTarget(null);
      onFeedback("error", "当前离线，撤销邀请需要联网。");
      return;
    }
    revokeInvitation.mutate(revokeTarget.id, {
      onSuccess: () => {
        setRevokeTarget(null);
        onFeedback("notice", "邀请已撤销，链接立即失效。");
      },
      onError: (error) => onFeedback("error", describeAdminError(error)),
    });
  }, [revokeTarget, revokeInvitation, online, onFeedback]);

  const total = pendingQuery.data?.total ?? 0;
  const pendingCount = pendingQuery.data?.pendingCount ?? 0;
  const historyCount = Math.max(0, total - pendingCount);
  const visible = activeQuery.data?.items ?? [];
  const title = manageable ? `邀请记录（待处理 ${pendingCount}）` : "邀请记录";

  return (
    <section
      className="card adm-members__invitations"
      aria-label="邀请记录"
      data-collapsed={expanded ? "0" : "1"}
    >
      <header className="adm-members__section-head">
        <h3 className={`adm-members__section-title ${styles.sectionTitle}`}>{title}</h3>
        <div className="adm-members__actions">
          {invitable && (
            <Button
              variant="ghost"
              size="sm"
              icon="share"
              onClick={onCreateInvite}
              disabled={!online}
              title={!online ? "当前离线，创建邀请需要联网" : undefined}
              testId="admin-member-invite"
            >
              创建邀请链接
            </Button>
          )}
          <Button
            variant="ghost"
            size="sm"
            onClick={() => setExpanded((current) => !current)}
            ariaExpanded={expanded}
            iconRight={expanded ? "chevronUp" : "chevronDown"}
            testId="admin-invitations-toggle"
          >
            {expanded ? "收起" : "展开"}
          </Button>
        </div>
      </header>

      {!expanded ? (
        <p className={`adm-members__hint ${styles.hint}`}>
          {manageable
            ? "邀请只用于对方自行注册的场景；两人使用可直接「添加用户」。默认只列待处理，终态记录 30 天后自动清理。"
            : "只有 owner/admin 可查看邀请。"}
        </p>
      ) : !manageable ? (
        <p className={`adm-members__hint ${styles.hint}`} data-testid="admin-invitations-denied">
          当前角色只能查看成员列表，邀请记录需要管理员权限。
        </p>
      ) : pendingQuery.isPending ? (
        <p className={`adm-members__hint ${styles.hint}`}>正在加载邀请…</p>
      ) : pendingQuery.isError ? (
        <div className={`adm-members__error ${styles.errorText}`} role="alert">
          邀请记录加载失败。
          <Button variant="ghost" size="sm" onClick={() => void pendingQuery.refetch()}>
            重试
          </Button>
        </div>
      ) : (
        <>
          {historyCount > 0 && (
            <Segmented
              options={[
                { value: "pending", label: `待处理 ${pendingCount}` },
                { value: "all", label: `全部记录 ${total}` },
              ]}
              value={filter}
              onChange={setFilter}
              testIdPrefix="admin-invitations-filter"
              ariaLabel="邀请记录筛选"
            />
          )}

          {activeQuery.isPending ? (
            <p className={`adm-members__hint ${styles.hint}`}>正在加载记录…</p>
          ) : activeQuery.isError ? (
            <div className={`adm-members__error ${styles.errorText}`} role="alert">
              邀请记录加载失败。
              <Button variant="ghost" size="sm" onClick={() => void activeQuery.refetch()}>
                重试
              </Button>
            </div>
          ) : visible.length === 0 ? (
            <p className={`adm-members__hint ${styles.hint}`} data-testid="admin-invitations-empty">
              {filter === "pending" && historyCount > 0
                ? "没有待处理的邀请；终态记录可在「全部记录」里查看。"
                : "还没有邀请记录。"}
            </p>
          ) : (
            <ul
              className={`adm-members__invitation-list ${styles.invitationList}`}
              data-testid="admin-invitations"
            >
              {visible.map((invitation) => {
                const state = invitationViewState(invitation);
                return (
                  <li
                    className={`adm-members__invitation-row ${styles.invitationRow}`}
                    key={invitation.id}
                    data-testid={`admin-invitation-${invitation.id}`}
                  >
                    <span className="adm-members__invitation-body">
                      <span>{state.meta}</span>
                      <span className={`adm-members__hint ${styles.hint}`}>
                        {state.state} · 创建 {formatDateTime(invitation.createdAt)}
                      </span>
                    </span>
                    {state.revocable ? (
                      <Button
                        variant="ghost"
                        size="sm"
                        disabled={revokeInvitation.isPending || !online}
                        title={!online ? "当前离线，撤销邀请需要联网" : undefined}
                        onClick={() => setRevokeTarget(invitation)}
                        testId={`admin-invitation-revoke-${invitation.id}`}
                      >
                        撤销
                      </Button>
                    ) : (
                      <Button
                        variant="ghost"
                        size="sm"
                        disabled={!online || !invitable}
                        title={
                          !online
                            ? "当前离线，重新创建邀请需要联网"
                            : "按这条邀请的角色/次数重新创建新链接（旧链接不会恢复）"
                        }
                        onClick={() => onRecreate(invitation)}
                        testId={`admin-invitation-recreate-${invitation.id}`}
                      >
                        重新创建
                      </Button>
                    )}
                  </li>
                );
              })}
            </ul>
          )}

          {activeQuery.data?.hasMore === true && (
            <p className={`adm-members__hint ${styles.hint}`} data-testid="admin-invitations-truncated">
              仅显示最近 {visible.length} 条记录。
            </p>
          )}

          <p
            className={`adm-members__hint ${styles.hint}`}
            data-testid="admin-invitations-retention-note"
            data-retention-days="30"
          >
            邀请链接默认 7 天有效（最长 30 天）；已撤销、已用尽、已过期的记录保留 30 天后自动清理。
          </p>
        </>
      )}

      <DesktopDialog
        open={revokeTarget !== null}
        title="撤销邀请"
        subtitle="撤销后邀请链接立即失效，未使用的名额全部作废。"
        onClose={() => setRevokeTarget(null)}
        testId="admin-invitation-revoke-confirm"
        footer={
          <>
            <Button
              variant="ghost"
              onClick={() => setRevokeTarget(null)}
              testId="admin-dialog-cancel"
            >
              取消
            </Button>
            <Button
              variant="danger"
              onClick={confirmRevoke}
              disabled={revokeInvitation.isPending || !online}
              title={!online ? "当前离线，撤销邀请需要联网" : undefined}
              testId="admin-dialog-submit"
            >
              {revokeInvitation.isPending ? "正在撤销…" : "确认撤销"}
            </Button>
          </>
        }
      >
        <p className={`adm-members__hint ${styles.hint}`}>已加入的成员不受影响；撤销只阻止后续使用该链接。</p>
      </DesktopDialog>
    </section>
  );
}
