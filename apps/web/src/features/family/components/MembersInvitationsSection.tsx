/**
 * 成员管理卡：`/family` 上唯一的成员与邀请管理位置。
 *
 * 职责：成员行（头像/姓名/角色徽标/加入时间 + 行内「管理」入口）、成员 Sheet
 * （角色/加入时间/AI 可用性/移除）与默认折叠的「邀请记录（待处理 N）」区块
 * （撤销、待处理/全部记录筛选）；
 * 卡头右侧是整页唯一的主操作「邀请家人」。
 *
 * 边界：不创建邀请（`InviteSheet` 负责）、不处理家庭设置（`/family/settings` 负责）、
 * 不发起账号安全操作（`/account` 负责）；非管理员的行仍可点开查看，写控件在 Sheet 内
 * 禁用并只给一句原因。
 *
 * 依赖方向：家庭域 model/mutations/queries + 共享组件；不依赖页面路由表。
 *
 * 关键不变量：
 * - 邀请入口全页只出现在卡头一处；邀请记录不提供复制（一次性 token 只在创建时可见）；
 * - 邀请记录默认折叠，展开后默认只看待处理；终态历史只在「全部记录」里按需向服务端请求
 *   （服务端保留 30 天后自动清理），前端不伪造删除，也不把历史计入待处理；
 * - 角色与移除规则只调用 `features/family/model` 的纯函数，不在这里复制角色矩阵；
 * - owner 不可移除/降级；变更成功后 Sheet 保持打开并给行内反馈。
 */
import { useState } from "react";

import type { Member } from "@guiwei/shared";

import { Avatar } from "../../../components/Bits";
import { Icon } from "../../../lib/icons";
import { Button } from "../../../components/ui";
import { CardSection, ChipsScroller, Segmented, SettingsRow, Sheet } from "../../../components/layout";
import { ConfirmDialog } from "../../../components/layout/ConfirmDialog";
import { isAppError } from "../../../data/http/app-error";
import {
  availableRoleTargets,
  canRemoveMember,
  formatDateTime,
  formatMonthDay,
  inviteMetaLabel,
  invitationStateLabel,
  isPendingInvitation,
  memberRemoveReason,
  memberRoleEditReason,
  PERMISSION_COPY,
  roleBadgeClass,
  ROLE_DESCRIPTIONS,
  ROLE_LABELS,
} from "../model";
import { useFamilyInvitationsQuery } from "../queries";
import {
  usePatchMemberMutation,
  useRemoveMemberMutation,
  useRevokeInvitationMutation,
} from "../mutations";
import { FamilySection } from "./FamilySection";
import { toAvatarMember } from "./member-view";
import type { SectionFeedback } from "./feedback";

export function MembersInvitationsSection({
  role,
  members,
  canManage,
  onFeedback,
  onInvite,
}: {
  role: Member["role"] | null;
  members: readonly Member[];
  canManage: boolean;
  onFeedback: SectionFeedback;
  onInvite: () => void;
}) {
  const [activeId, setActiveId] = useState<string | null>(null);
  const activeMember = activeId ? members.find((member) => member.id === activeId) ?? null : null;

  return (
    <FamilySection
      id="family-members"
      testId="family-members"
      title="成员"
      hint={`${members.length} 位成员`}
      action={
        <Button
          variant="primary"
          size="sm"
          icon="qr"
          disabled={!canManage}
          title={canManage ? "邀请家人" : PERMISSION_COPY.invite}
          testId="family-invite-primary"
          onClick={onInvite}
        >
          邀请家人
        </Button>
      }
    >
      {!canManage && (
        <p className="permission-notice" data-testid="family-invite-permission">
          <Icon name="lock" size={13} strokeWidth={2} />
          {PERMISSION_COPY.invite}
        </p>
      )}

      <div className="list-group family-member-list">
        {members.map((member) => (
          <button
            key={member.id}
            className="list-row list-row--tap family-member-row"
            type="button"
            data-testid={`family-member-${member.id}`}
            title={`管理成员 ${member.displayName}`}
            aria-label={`管理成员 ${member.displayName}`}
            onClick={() => setActiveId(member.id)}
          >
            <Avatar member={toAvatarMember(member)} size={36} />
            <span className="list-row__body">
              <span className="list-row__title">
                {member.displayName}
                {member.isSelf ? "（你）" : ""}
              </span>
              <span className="list-row__caption u-wrap">
                加入于 {formatMonthDay(member.joinedAt)}
              </span>
            </span>
            <span className={roleBadgeClass(member.role)}>{ROLE_LABELS[member.role]}</span>
            <span className="list-row__manage-hint">管理</span>
            <span className="list-row__chevron list-row__chevron--compact-only">
              <Icon name="chevronRight" size={16} strokeWidth={2} />
            </span>
          </button>
        ))}
      </div>

      <InvitationsBlock canManage={canManage} onFeedback={onFeedback} />

      <MemberSheet
        role={role}
        member={activeMember}
        onClose={() => setActiveId(null)}
        onFeedback={onFeedback}
      />
    </FamilySection>
  );
}

/** 邀请记录筛选：默认只看待处理，历史记录按需查看。 */
type InvitationFilter = "pending" | "all";

/**
 * 邀请记录：只对管理员渲染；没有记录时整区不出现（不写「还没有邀请」占位）。
 *
 * 默认折叠成一行摘要，避免终态历史长期占用成员卡首屏；展开后默认只看待处理，
 * 「全部记录」才按需向服务端请求终态历史（已撤销/已用尽/已过期）。服务端只为终态
 * 保留 30 天，到期由 `ops.cleanup` 的 `lifecycle-expired` 目标物理清理；前端不提供
 * 伪删除动作，历史记录只读展示。
 *
 * 关键不变量：
 * - 两个筛选使用不同查询键（`QK.family.invitationList(status)`），默认只发 pending 查询；
 * - 摘要/标题的待处理数只来自服务端 `pendingCount`，不再把历史记录计入待处理；
 * - 邀请明文 token 服务端只存摘要，无法再次复制；复制入口只在创建邀请的一次性结果里出现。
 */
function InvitationsBlock({
  canManage,
  onFeedback,
}: {
  canManage: boolean;
  onFeedback: SectionFeedback;
}) {
  const revokeInvitation = useRevokeInvitationMutation();
  const [filter, setFilter] = useState<InvitationFilter>("pending");
  const invitations = useFamilyInvitationsQuery(canManage, "pending");
  // 「全部记录」按需请求：默认不拉取终态历史，避免历史行进入首屏请求与计数。
  const historyInvitations = useFamilyInvitationsQuery(canManage && filter === "all", "all");
  const activeQuery = filter === "all" ? historyInvitations : invitations;

  if (!canManage) return null;

  if (invitations.isPending) {
    return <p className="inline-hint">正在读取邀请…</p>;
  }

  if (invitations.isError) {
    return (
      <div className="list-row" role="alert">
        <span className="list-row__body">
          <span className="list-row__caption u-wrap">邀请记录读取失败</span>
        </span>
        <Button variant="ghost" size="sm" onClick={() => void invitations.refetch()}>
          重试
        </Button>
      </div>
    );
  }

  const total = invitations.data?.total ?? 0;
  const pendingCount = invitations.data?.pendingCount ?? 0;
  const historyCount = Math.max(0, total - pendingCount);
  if (total === 0) return null;

  const visible = activeQuery.data?.items ?? [];
  const hasMore = activeQuery.data?.hasMore ?? false;
  const summary =
    pendingCount > 0
      ? historyCount > 0
        ? `待处理 ${pendingCount} 条 · 历史 ${historyCount} 条`
        : `${pendingCount} 条待处理`
      : `没有待处理 · 历史 ${historyCount} 条`;

  return (
    <CardSection
      title={pendingCount > 0 ? `邀请记录（${pendingCount}）` : "邀请记录"}
      testId="family-invitations"
      variant="plain"
      density="compact"
      collapsible
      defaultOpen={false}
      summary={summary}
    >
      {historyCount > 0 && (
        <Segmented
          options={[
            { value: "pending", label: `待处理 ${pendingCount}` },
            { value: "all", label: `全部记录 ${total}` },
          ]}
          value={filter}
          onChange={setFilter}
          testIdPrefix="family-invitations-filter"
          ariaLabel="邀请记录筛选"
        />
      )}

      {activeQuery.isPending ? (
        <p className="inline-hint">正在读取记录…</p>
      ) : activeQuery.isError ? (
        <div className="list-row" role="alert">
          <span className="list-row__body">
            <span className="list-row__caption u-wrap">记录读取失败</span>
          </span>
          <Button variant="ghost" size="sm" onClick={() => void activeQuery.refetch()}>
            重试
          </Button>
        </div>
      ) : visible.length === 0 ? (
        <p className="inline-hint" data-testid="family-invitations-empty-pending">
          没有待处理的邀请；已撤销、过期或用尽的记录可在「全部记录」里查看。
        </p>
      ) : (
        <div className="list-group">
          {visible.map((invitation) => {
            const pending = isPendingInvitation(invitation);
            return (
              <div
                key={invitation.id}
                className="list-row"
                data-testid={`family-invitation-${invitation.id}`}
              >
                <span className="list-row__icon">
                  <Icon name="qr" size={17} strokeWidth={1.9} />
                </span>
                <span className="list-row__body">
                  <span className="list-row__title">{ROLE_LABELS[invitation.role]}邀请</span>
                  <span className="list-row__caption u-wrap">{inviteMetaLabel(invitation)}</span>
                </span>
                {pending ? (
                  // 撤销邀请可再次邀请，属可逆动作：一次点击即执行，不做二击确认。
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={revokeInvitation.isPending}
                    testId={`family-invitation-revoke-${invitation.id}`}
                    onClick={() => {
                      revokeInvitation.mutate(invitation.id, {
                        onSuccess: () => onFeedback({ tone: "notice", text: "邀请已撤销" }),
                        onError: () => onFeedback({ tone: "error", text: "撤销失败，请重试" }),
                      });
                    }}
                  >
                    撤销
                  </Button>
                ) : (
                  // 终态（已撤销/已用尽/已过期）只读展示，不能再次撤销。
                  <span
                    className="t-caption t-tertiary"
                    data-testid={`family-invitation-terminal-${invitation.id}`}
                  >
                    {invitationStateLabel(invitation)}
                  </span>
                )}
              </div>
            );
          })}
        </div>
      )}

      {hasMore && (
        <p className="inline-hint" data-testid="family-invitations-truncated">
          仅显示最近 {visible.length} 条记录。
        </p>
      )}

      {filter === "all" && historyCount > 0 && (
        <p className="inline-hint" data-testid="family-invitations-history-note">
          已撤销、过期或用尽的邀请只在这里查看，不会重新生效；记录保留 30 天后自动清理。
        </p>
      )}

      <p className="inline-hint" data-testid="family-invitations-retention-note">
        邀请链接默认 7 天有效（最长 30 天）；已撤销、已用尽、已过期的记录保留 30 天后自动清理。
      </p>
    </CardSection>
  );
}

/**
 * 成员 Sheet：角色即时保存、加入时间与 AI 可用性只读、移除二次点击确认。
 *
 * 非管理员也能打开本 Sheet 查看，但所有写控件禁用并只给一句原因；owner 不可降级/移除。
 */
function MemberSheet({
  role,
  member,
  onClose,
  onFeedback,
}: {
  role: Member["role"] | null;
  member: Member | null;
  onClose: () => void;
  onFeedback: SectionFeedback;
}) {
  const patchMember = usePatchMemberMutation();
  const removeMember = useRemoveMemberMutation();
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [sheetFeedback, setSheetFeedback] = useState<string | null>(null);

  const targets = member ? availableRoleTargets(role, member) : [];
  const canRemove = member ? canRemoveMember(role, member) : false;
  const roleEditorReason = member ? memberRoleEditReason(role, member) : null;
  const removeReason = member ? memberRemoveReason(role, member) : null;
  const roleOptions = member ? [member.role, ...targets] : [];

  const reportError = (error: unknown) => {
    if (isAppError(error) && error.status === 409) {
      onFeedback({ tone: "notice", text: "家人刚修改过，请刷新后重试" });
      return;
    }
    onFeedback({ tone: "error", text: isAppError(error) ? error.title : "操作没有完成，请重试" });
  };

  const close = () => {
    setConfirmRemove(false);
    setSheetFeedback(null);
    onClose();
  };

  return (
    <Sheet
      open={member !== null}
      onClose={close}
      title={member?.displayName ?? "成员"}
      subtitle={member ? `${ROLE_LABELS[member.role]} · ${ROLE_DESCRIPTIONS[member.role]}` : undefined}
    >
      {member && (
        <div className="form-stack" data-testid="family-member-sheet">
          <div className="family-subhead">
            <h3 className="t-headline">家庭角色</h3>
            <span className="t-caption t-tertiary">
              {roleEditorReason ?? "修改后立即生效"}
            </span>
          </div>
          {roleEditorReason ? (
            <SettingsRow
              label="当前角色"
              value={
                <span className={roleBadgeClass(member.role)}>{ROLE_LABELS[member.role]}</span>
              }
              testId="family-member-role-readonly"
            />
          ) : (
            <ChipsScroller label="家庭角色" fade="card">
              {roleOptions.map((option) => (
                <button
                  key={option}
                  type="button"
                  role="radio"
                  aria-checked={option === member.role}
                  className="chip"
                  disabled={option === member.role || patchMember.isPending}
                  data-testid={`family-member-role-${option}`}
                  onClick={() =>
                    patchMember.mutate(
                      {
                        memberId: member.id,
                        // 当前角色 chip 已禁用；可选目标只来自 GrantableRole 集合。
                        patch: { role: option as Exclude<Member["role"], "owner"> },
                      },
                      {
                        onSuccess: () => setSheetFeedback("角色已更新"),
                        onError: reportError,
                      },
                    )
                  }
                >
                  {ROLE_LABELS[option]}
                  {option === member.role ? "（当前）" : ""}
                </button>
              ))}
            </ChipsScroller>
          )}

          {sheetFeedback && (
            <p className="inline-hint" role="status" data-testid="family-member-sheet-feedback">
              {sheetFeedback}
            </p>
          )}

          <SettingsRow label="加入时间" value={formatDateTime(member.joinedAt)} />
          <SettingsRow
            label="AI 可用性"
            value={member.aiEnabled ? "已开启" : "已关闭"}
            description="在「家庭设置 · AI 与隐私」中调整"
          />

          {canRemove && (
            <>
              <Button
                variant="danger"
                block
                disabled={removeMember.isPending}
                testId="family-member-remove"
                onClick={() => setConfirmRemove(true)}
              >
                移除成员
              </Button>
              <ConfirmDialog
                open={confirmRemove}
                title={`移除成员「${member.displayName}」？`}
                confirmLabel="移除成员"
                cancelLabel="保留成员"
                tone="danger"
                portalTarget=".app"
                testId="family-member-remove-confirm"
                description={
                  <p className="inline-hint">
                    移除后该成员立即失去家庭访问权限；其添加的物品与记录保留在家庭中，
                    之后仍可通过新的邀请重新加入。
                  </p>
                }
                onConfirm={async () => {
                  try {
                    await removeMember.mutateAsync(member.id);
                    setConfirmRemove(false);
                    onFeedback({ tone: "notice", text: "成员已移除" });
                    close();
                  } catch (error) {
                    reportError(error);
                    setConfirmRemove(false);
                  }
                }}
                onCancel={() => setConfirmRemove(false)}
              />
            </>
          )}

          {!canRemove && removeReason && (
            <p className="permission-notice" data-testid="family-member-remove-reason">
              <Icon name="lock" size={13} strokeWidth={2} />
              {removeReason}
            </p>
          )}
        </div>
      )}
    </Sheet>
  );
}
