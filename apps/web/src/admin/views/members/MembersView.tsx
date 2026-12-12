/**
 * 管理台「成员」视图：人员表 + 搜索 + 添加用户/改用户名/改密码 + 成员治理（角色/移除/邀请）。
 *
 * 数据：
 * - owner 读 `GET /admin/users`（账号目录：用户名/状态/最近登录，一次取全量并在本地过滤）；
 * - 非 owner（admin）继续读 `GET /family/members`，账号列不可见，只保留角色/邀请治理；
 * - 邀请记录默认收起，邀请能力降为次要入口（两人场景主路径是「添加用户」）。
 *
 * 复用（禁止重写业务规则）：
 * - 角色候选/移除能力只来自 `features/family/model`（`availableRoleTargets` / `canRemoveMember`）；
 * - 家庭治理写操作走 `features/family/mutations`；账号三操作走 `features/admin/mutations`；
 * - 账号写入校验/文案映射在 `./model`，页面只持有输入与反馈状态。
 *
 * 交互：owner 的账号三操作无二次确认（家庭 owner 即开发者本人）；角色/移除保留既有确认，
 * 移除文案说明「账号不会被删除，只是不再属于这个家庭」。
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Icon } from "../../../lib/icons";
import { EmptyState } from "../../../components/Bits";
import { DataTable, type DataTableColumn } from "../../../components/desktop/DataTable";
import { DesktopDialog } from "../../../components/desktop/Dialog";
import { FilterBar } from "../../../components/desktop/FilterBar";
import { Banner } from "../../../components/layout";
import { Button, TableRowAction } from "../../../components/ui";
import { PageState } from "../../../app/states/PageState";
import {
  adminToast,
  useAdminStatus,
  useRegisterAdminCommands,
  useRegisterAdminRows,
} from "../../app/admin-runtime";
import { useSession } from "../../../app/providers/SessionProvider";
import { useOnlineStatus } from "../../../data/index";
import { useAdminUsersQuery } from "../../../features/admin/queries";
import { describeAdminError } from "../../../features/admin/model";
import { roleBadgeClass, ROLE_LABELS } from "../../../features/family/model";
import {
  usePatchMemberMutation,
  useRemoveMemberMutation,
} from "../../../features/family/mutations";
import { useFamilyMembersQuery } from "../../../features/family/queries";
import { copyToClipboard } from "../../../features/family/invite-link";
import AddUserDialog from "./AddUserDialog";
import DisplayNameDialog from "./DisplayNameDialog";
import InvitationsPanel from "./InvitationsPanel";
import InviteDialog from "./InviteDialog";
import MemberDetailPanel from "./MemberDetailPanel";
import PasswordDialog from "./PasswordDialog";
import RenameUserDialog from "./RenameUserDialog";
import SuspendUserDialog, { type SuspendMode } from "./SuspendUserDialog";
import {
  ACCOUNT_STATUS_LABELS,
  accountStatusClass,
  canInviteMembers,
  formatLastLogin,
  formatMemberTime,
  inviteDraftFromInvitation,
  matchMemberRow,
  removeMemberCopy,
  roleChangeCopy,
  rowFromAdminUser,
  rowFromMember,
  type MemberRoleOption,
  type MemberTableRow,
} from "./model";
import styles from "../../../components/screens/AdminMembers.module.css";
import "../../styles/views/members.css";

/** 行内反馈。 */
interface MembersFeedback {
  tone: "error" | "notice";
  text: string;
}

/** 成员视图。 */
export default function MembersView() {
  const { session } = useSession();
  const actor = session?.family?.role ?? null;
  const isOwner = actor === "owner";
  const online = useOnlineStatus();
  // owner 用账号目录作为唯一行来源；非 owner 只有家庭成员读模型。
  const membersQuery = useFamilyMembersQuery(!isOwner);
  const adminUsersQuery = useAdminUsersQuery(isOwner);
  const patchMember = usePatchMemberMutation();
  const removeMember = useRemoveMemberMutation();

  const primaryQuery = isOwner ? adminUsersQuery : membersQuery;
  const rows = useMemo<MemberTableRow[]>(() => {
    if (isOwner) return (adminUsersQuery.data?.items ?? []).map(rowFromAdminUser);
    return (membersQuery.data?.items ?? []).map(rowFromMember);
  }, [isOwner, adminUsersQuery.data, membersQuery.data]);
  const ownerCount = rows.filter((row) => row.role === "owner").length;

  const [searchInput, setSearchInput] = useState("");
  const filteredRows = useMemo(
    () => rows.filter((row) => matchMemberRow(row, searchInput)),
    [rows, searchInput],
  );

  const [inviteOpen, setInviteOpen] = useState(false);
  const [inviteDraft, setInviteDraft] = useState<{
    role: "editor" | "viewer";
    ttlDays: number;
    maxUses: number;
  } | null>(null);
  const [addUserOpen, setAddUserOpen] = useState(false);
  const [renameTarget, setRenameTarget] = useState<MemberTableRow | null>(null);
  const [passwordTarget, setPasswordTarget] = useState<MemberTableRow | null>(null);
  const [displayNameTarget, setDisplayNameTarget] = useState<MemberTableRow | null>(null);
  const [statusTarget, setStatusTarget] = useState<{ row: MemberTableRow; mode: SuspendMode } | null>(
    null,
  );
  // 成员详情抽屉：唯一二级对象（账号/安全/治理动作都在这里，避免行内塞满动作）。
  const [detailTarget, setDetailTarget] = useState<MemberTableRow | null>(null);
  const [roleTarget, setRoleTarget] = useState<{
    member: MemberTableRow;
    role: MemberRoleOption["value"];
  } | null>(null);
  const [removeTarget, setRemoveTarget] = useState<MemberTableRow | null>(null);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [copiedUserId, setCopiedUserId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<MembersFeedback | null>(null);
  const copyTimer = useRef<number | null>(null);

  useEffect(
    () => () => {
      if (copyTimer.current !== null) window.clearTimeout(copyTimer.current);
    },
    [],
  );

  const activeIndex = activeId ? filteredRows.findIndex((row) => row.memberId === activeId) : -1;

  const refresh = useCallback(() => {
    if (isOwner) void adminUsersQuery.refetch();
    else void membersQuery.refetch();
  }, [isOwner, adminUsersQuery, membersQuery]);

  const refreshRows = useCallback(() => {
    if (isOwner) void adminUsersQuery.refetch();
    else void membersQuery.refetch();
  }, [isOwner, adminUsersQuery, membersQuery]);

  /** 失败原因统一走管理台文案映射，不渲染服务端原始信息。 */
  const fail = useCallback((title: string, error: unknown) => {
    const text = describeAdminError(error);
    setFeedback({ tone: "error", text });
    adminToast.error(title, text);
  }, []);

  /** 行内角色选择器变化后进入现有确认 Dialog（治理语义，与账号三操作区分）。 */
  const chooseRole = useCallback((row: MemberTableRow, role: MemberRoleOption["value"]) => {
    if (role === row.role) return;
    setRoleTarget({ member: row, role });
    setFeedback(null);
  }, []);

  const confirmRole = useCallback(() => {
    if (!roleTarget) return;
    if (!online) {
      setRoleTarget(null);
      setFeedback({ tone: "error", text: "当前离线，角色变更需要联网。" });
      return;
    }
    const { member, role } = roleTarget;
    setFeedback(null);
    patchMember.mutate(
      { memberId: member.memberId, patch: { role } },
      {
        onSuccess: () => {
          setRoleTarget(null);
          refreshRows();
          const text = `已将「${member.displayName}」改为${ROLE_LABELS[role]}。`;
          setFeedback({ tone: "notice", text });
          adminToast.success("角色已更新", text);
        },
        onError: (error) => {
          setRoleTarget(null);
          fail("角色变更失败", error);
        },
      },
    );
  }, [roleTarget, patchMember, online, refreshRows, fail]);

  const confirmRemove = useCallback(() => {
    if (!removeTarget) return;
    if (!online) {
      setRemoveTarget(null);
      setFeedback({ tone: "error", text: "当前离线，移除成员需要联网。" });
      return;
    }
    const target = removeTarget;
    setFeedback(null);
    removeMember.mutate(target.memberId, {
      onSuccess: () => {
        setRemoveTarget(null);
        setActiveId(null);
        refreshRows();
        const text = `已移除成员「${target.displayName}」；账号仍保留，只是不再属于这个家庭。`;
        setFeedback({ tone: "notice", text });
        adminToast.success("成员已移除", text);
      },
      onError: (error) => fail("移除成员失败", error),
    });
  }, [removeTarget, removeMember, online, refreshRows, fail]);

  /** 停用/恢复成功后统一反馈：写清会话吊销与恢复路径。 */
  const handleLifecycleDone = useCallback(
    (result: { mode: SuspendMode; displayName: string; revokedSessions: number }) => {
      const text =
        result.mode === "suspend"
          ? `已停用「${result.displayName}」：${result.revokedSessions > 0 ? `已吊销 ${result.revokedSessions} 个会话，` : ""}账号无法登录并已通知本人。`
          : `已恢复「${result.displayName}」：可以重新登录（旧会话不会恢复），已通知本人。`;
      setFeedback({ tone: "notice", text });
      adminToast.success(result.mode === "suspend" ? "账号已停用" : "账号已恢复", text);
      void refreshRows();
      void adminUsersQuery.refetch();
    },
    [refreshRows, adminUsersQuery],
  );

  /** 显示名保存成功反馈（列表在父视图刷新）。 */
  const handleDisplayNameUpdated = useCallback(
    (user: { displayName: string; loginId: string }) => {
      const text = `显示名已更新为「${user.displayName}」，已通知本人。`;
      setFeedback({ tone: "notice", text });
      adminToast.success("显示名已更新", text);
      void adminUsersQuery.refetch();
    },
    [adminUsersQuery],
  );

  /** 用户名可点击复制（行内提示 + Toast；不把登录名做成代码样式）。 */
  const copyUsername = useCallback(async (row: MemberTableRow) => {
    if (row.loginId === null) return;
    const copied = await copyToClipboard(row.loginId);
    if (!copied) {
      adminToast.error("复制失败", "请手动选中用户名复制。");
      return;
    }
    setCopiedUserId(row.userId);
    adminToast.success("用户名已复制");
    if (copyTimer.current !== null) window.clearTimeout(copyTimer.current);
    copyTimer.current = window.setTimeout(() => setCopiedUserId(null), 1_500);
  }, []);

  const openActiveRow = useCallback(() => {
    const row = filteredRows[activeIndex] ?? filteredRows[0];
    if (!row) return;
    setDetailTarget(row);
  }, [filteredRows, activeIndex]);

  /** 详情行数据总是取自最新列表（状态/显示名变化后抽屉内自动更新）。 */
  const detailRow = detailTarget
    ? (filteredRows.find((row) => row.userId === detailTarget.userId) ?? detailTarget)
    : null;

  const personColumn: DataTableColumn<MemberTableRow> = {
    id: "person",
    header: "人员",
    minWidth: 240,
    render: (row) => (
      <span className="adm-members__member">
        <span
          className={`avatar adm-members__avatar ${styles.avatar} ${styles.avatarNeutral}`}
          aria-hidden="true"
        >
          {[...row.displayName.trim()][0] ?? "?"}
        </span>
        <span className={`adm-members__member-name ${styles.memberName}`}>
          <span className="u-clamp-1" title={row.displayName}>
            {row.displayName}
            {row.isSelf && <span className={`adm-members__self ${styles.selfText}`}>（你）</span>}
          </span>
          {/* 用户名是身份的一部分：owner 需要复制/核对账号时不再单开一列，作为副行收在人员列。 */}
          {isOwner && row.loginId !== null && (
            <button
              type="button"
              className={`adm-members__username ${styles.username} u-clamp-1`}
              title="复制用户名"
              onClick={(event) => {
                event.stopPropagation();
                void copyUsername(row);
              }}
              data-testid={`admin-member-username-${row.userId}`}
            >
              {copiedUserId === row.userId ? "已复制" : row.loginId}
            </button>
          )}
        </span>
      </span>
    ),
  };

  // 角色列只有一个徽标：角色变更与不可调整原因都在详情抽屉（§13.3/§13.5）。
  const roleColumn: DataTableColumn<MemberTableRow> = {
    id: "role",
    header: "角色",
    width: 120,
    render: (row) => <span className={roleBadgeClass(row.role)}>{ROLE_LABELS[row.role]}</span>,
  };

  const actionsColumn: DataTableColumn<MemberTableRow> = {
    id: "actions",
    header: "操作",
    pin: "right",
    // 固定列必须显式定宽（与网格模板/覆盖层同源）；行内只留「管理」，破坏性动作进详情。
    width: 120,
    render: (row) => (
      <TableRowAction
        onClick={() => setDetailTarget(row)}
        testId={`admin-member-detail-${row.userId}`}
      >
        管理
      </TableRowAction>
    ),
  };

  const columns: DataTableColumn<MemberTableRow>[] = (() => {
    if (!isOwner) return [personColumn, roleColumn, actionsColumn];
    return [
      personColumn,
      roleColumn,
      {
        id: "status",
        header: "状态",
        width: 120,
        render: (row) => {
          if (row.status === null) return <span className={styles.hint}>—</span>;
          // 状态列只留一个徽标；停用/恢复/移除的解释与动作在详情抽屉里完成。
          return (
            <span className={accountStatusClass(row.status)} data-testid={`admin-member-status-${row.userId}`}>
              {ACCOUNT_STATUS_LABELS[row.status]}
            </span>
          );
        },
      },
      {
        id: "lastLogin",
        header: "最近登录",
        width: 150,
        priority: "low",
        render: (row) => (
          <span className={`adm-members__hint ${styles.hint}`} data-testid={`admin-member-last-login-${row.userId}`}>
            {formatLastLogin(row.lastLoginAt)}
          </span>
        ),
      },
      {
        id: "joinedAt",
        header: "加入时间",
        width: 150,
        priority: "low",
        render: (row) => (
          <span className={`adm-members__hint ${styles.hint}`} data-testid={`admin-member-joined-${row.userId}`}>
            {formatMemberTime(row.joinedAt)}
          </span>
        ),
      },
      actionsColumn,
    ];
  })();

  const rowController = useMemo(
    () => ({
      rowCount: filteredRows.length,
      activeIndex: activeIndex >= 0 ? activeIndex : -1,
      activeId,
      setActiveIndex: (index: number) => {
        const row = filteredRows[index];
        setActiveId(row?.memberId ?? null);
      },
      toggleSelection: () => {
        // 成员操作没有批量端点，不提供多选。
      },
      openActive: openActiveRow,
      clearSelection: () => setActiveId(null),
    }),
    [filteredRows, activeIndex, activeId, openActiveRow],
  );
  useRegisterAdminRows(filteredRows.length > 0 ? rowController : null);

  useRegisterAdminCommands(
    useMemo(
      () => [
        ...(isOwner
          ? [
              {
                id: "add-user",
                label: "添加用户",
                group: "操作",
                icon: "plus" as const,
                keywords: "添加 用户 账号 成员",
                disabled: !online,
                hint: !online ? "离线不可添加用户" : undefined,
                run: () => setAddUserOpen(true),
              },
            ]
          : []),
        {
          id: "invite",
          label: "邀请成员",
          group: "操作",
          icon: "users" as const,
          keywords: "邀请 成员 链接 editor viewer",
          disabled: !canInviteMembers(actor) || !online,
          hint: !online ? "离线不可邀请" : undefined,
          run: () => setInviteOpen(true),
        },
        {
          id: "refresh",
          label: "刷新成员与邀请",
          group: "操作",
          icon: "history" as const,
          run: refresh,
        },
      ],
      [actor, online, refresh, isOwner],
    ),
  );

  useAdminStatus(
    useMemo(
      () => ({
        count: `${rows.length} 位成员${ownerCount > 0 ? ` · ${ownerCount} 位所有者` : ""}`,
        selectedCount: activeId ? 1 : 0,
        loading: primaryQuery.isFetching,
        sync: !online ? "offline" : undefined,
      }),
      [rows.length, ownerCount, activeId, primaryQuery.isFetching, online],
    ),
  );

  if (primaryQuery.isPending) {
    return (
      <div className="adm-view adm-members" data-testid="admin-view-members" data-admin-view="members">
        <PageState state="loading" title="正在加载家庭成员" description="读取成员与邀请记录。" />
      </div>
    );
  }

  if (primaryQuery.isError) {
    return (
      <div className="adm-view adm-members" data-testid="admin-view-members" data-admin-view="members">
        <PageState
          state="error"
          error={primaryQuery.error}
          title="成员加载失败"
          actionLabel="重试"
          onAction={() => void primaryQuery.refetch()}
        />
      </div>
    );
  }

  const searching = searchInput.trim().length > 0;

  return (
    <div className="adm-view adm-members" data-testid="admin-view-members" data-admin-view="members">
      {!online && (
        <div className="adm-inline-notice" data-testid="admin-offline">
          离线 · 只读 — 已加载的成员可以继续浏览，联网后才能添加用户/改用户名/改密码/邀请/变更角色。
        </div>
      )}

      <FilterBar
        testId="admin-filter-members"
        ariaLabel="搜索成员"
        search={{
          value: searchInput,
          onChange: setSearchInput,
          placeholder: "搜索姓名或用户名",
          label: "搜索成员",
          submitLabel: "",
        }}
        count={{
          total: filteredRows.length,
          label: searching ? `找到 ${filteredRows.length} 位` : `共 ${filteredRows.length} 位成员`,
        }}
        loading={primaryQuery.isFetching}
        actions={
          isOwner ? (
            <Button
              variant="primary"
              size="sm"
              onClick={() => setAddUserOpen(true)}
              disabled={!online}
              title={!online ? "当前离线，添加用户需要联网" : undefined}
              testId="admin-member-add-user"
            >
              <Icon name="plus" size={14} strokeWidth={2.2} />
              添加用户
            </Button>
          ) : undefined
        }
      />

      {!isOwner && (
        <p className={`adm-members__hint ${styles.hint}`} data-testid="admin-members-account-owner-only">
          用户名、账号状态与最近登录只有家庭所有者可见；你可以管理成员角色与邀请。
        </p>
      )}

      {feedback && (
        <Banner
          icon={feedback.tone === "error" ? "close" : "check"}
          title={feedback.tone === "error" ? "操作失败" : "操作结果"}
          caption={feedback.text}
          role={feedback.tone === "error" ? "alert" : "status"}
          testId="admin-members-feedback"
        />
      )}

      <section data-testid="admin-members" aria-label="成员列表">
        <DataTable
          columns={columns}
          rows={filteredRows}
          rowKey={(row) => row.memberId}
          // 4 列名义总宽 600（人员 240 + 角色/状态/操作各 120）；窗口缩放到 200%（≈720 CSS）
          // 时低于容器宽度，只在表格容器内横滚，页面本身不横向溢出（spec §13.4）。
          minWidth={600}
          wideMinWidth={1366}
          activeId={activeId}
          onRowClick={(row) => setActiveId(row.memberId)}
          onRowOpen={openActiveRow}
          testId="admin-table"
          ariaLabel="家庭成员"
          rowTestIdPrefix="admin-member-row"
          rowLabel={(row) => row.displayName}
          empty={
            searching ? (
              <EmptyState
                icon="search"
                title="没有找到这个人"
                caption="换个姓名或用户名关键词试试。"
                action={
                  <Button variant="ghost" size="sm" onClick={() => setSearchInput("")}>
                    清除搜索
                  </Button>
                }
              />
            ) : (
              <EmptyState
                icon="users"
                title="还没有成员"
                caption="家庭至少应有一位所有者；刷新后重试。"
                action={
                  <Button variant="ghost" size="sm" onClick={refresh}>
                    刷新
                  </Button>
                }
              />
            )
          }
        />
      </section>

      <InvitationsPanel
        actor={actor}
        online={online}
        onCreateInvite={() => {
          setInviteDraft(null);
          setInviteOpen(true);
        }}
        onRecreate={(invitation) => {
          setInviteDraft(inviteDraftFromInvitation(invitation));
          setInviteOpen(true);
          setFeedback({
            tone: "notice",
            text: "按原参数重新创建邀请：旧链接不会恢复，请复制新链接并重新分享。",
          });
        }}
        onFeedback={(tone, text) => setFeedback({ tone, text })}
      />

      <InviteDialog
        open={inviteOpen}
        online={online}
        initialDraft={inviteDraft}
        onClose={() => {
          setInviteOpen(false);
          setInviteDraft(null);
        }}
        onCreated={(message) => {
          // 创建成功后 `useCreateInvitationMutation` 已按 `QK.family.invitations` 前缀失效，
          // 挂载中的待处理/全部记录查询会自动重取，无需手动 refetch。
          setFeedback({ tone: "notice", text: message });
        }}
        onCopied={(message) => setFeedback({ tone: "notice", text: message })}
      />

      <AddUserDialog
        open={addUserOpen}
        online={online}
        onClose={() => setAddUserOpen(false)}
        onUseInvite={() => {
          setAddUserOpen(false);
          setInviteOpen(true);
          setFeedback({
            tone: "notice",
            text: "已切换为邀请：邀请不会新建账号，对方用原账号加入家庭。",
          });
        }}
        onCreated={(user) => {
          setAddUserOpen(false);
          setActiveId(user.memberId);
          const text = `已添加「${user.displayName}」，把用户名和密码告诉对方即可登录。`;
          setFeedback({ tone: "notice", text });
          adminToast.success("已添加用户", text);
          void adminUsersQuery.refetch();
        }}
      />

      <RenameUserDialog
        open={renameTarget !== null}
        target={renameTarget}
        online={online}
        onClose={() => setRenameTarget(null)}
        onUpdated={(user) => {
          const text = `「${user.displayName}」的用户名已更新为 ${user.loginId}。`;
          setFeedback({ tone: "notice", text });
          adminToast.success("用户名已更新", text);
          void adminUsersQuery.refetch();
        }}
      />

      <PasswordDialog
        open={passwordTarget !== null}
        target={passwordTarget}
        online={online}
        onClose={() => setPasswordTarget(null)}
        onUpdated={(displayName) => {
          const text = `「${displayName}」的密码已更新，其已登录的其他设备已退出。`;
          setFeedback({ tone: "notice", text });
          adminToast.success("密码已更新", text);
        }}
      />

      <DesktopDialog
        open={roleTarget !== null}
        title={
          roleTarget
            ? roleChangeCopy(roleTarget.member, roleTarget.role, actor).title
            : "确认角色变更"
        }
        subtitle={
          roleTarget ? roleChangeCopy(roleTarget.member, roleTarget.role, actor).subtitle : ""
        }
        onClose={() => setRoleTarget(null)}
        testId="admin-member-role-confirm"
        footer={
          <>
            <Button
              variant="ghost"
              onClick={() => setRoleTarget(null)}
              testId="admin-dialog-cancel"
            >
              取消
            </Button>
            <Button
              variant="primary"
              onClick={confirmRole}
              disabled={patchMember.isPending || !online}
              title={!online ? "当前离线，角色变更需要联网" : undefined}
              testId="admin-dialog-submit"
            >
              {patchMember.isPending ? "正在保存…" : "确认变更"}
            </Button>
          </>
        }
      >
        {roleTarget && (
          <ul className={`adm-members__confirm-lines ${styles.confirmLines}`}>
            {roleChangeCopy(roleTarget.member, roleTarget.role, actor).lines.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        )}
      </DesktopDialog>

      <DesktopDialog
        open={removeTarget !== null}
        title={removeTarget ? removeMemberCopy(removeTarget).title : "移除成员"}
        onClose={() => setRemoveTarget(null)}
        testId="admin-member-remove-confirm"
        footer={
          <>
            <Button
              variant="ghost"
              onClick={() => setRemoveTarget(null)}
              testId="admin-dialog-cancel"
            >
              取消
            </Button>
            <Button
              variant="danger"
              onClick={confirmRemove}
              disabled={removeMember.isPending || !online}
              title={!online ? "当前离线，移除成员需要联网" : undefined}
              testId="admin-dialog-submit"
            >
              {removeMember.isPending ? "正在移除…" : "确认移除"}
            </Button>
          </>
        }
      >
        {removeTarget && (
          <ul className={`adm-members__confirm-lines ${styles.confirmLines}`}>
            {removeMemberCopy(removeTarget).lines.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        )}
      </DesktopDialog>

      <DisplayNameDialog
        open={displayNameTarget !== null}
        target={displayNameTarget}
        online={online}
        onClose={() => setDisplayNameTarget(null)}
        onUpdated={handleDisplayNameUpdated}
      />

      <SuspendUserDialog
        open={statusTarget !== null}
        target={statusTarget?.row ?? null}
        mode={statusTarget?.mode ?? "suspend"}
        actor={actor}
        online={online}
        onClose={() => setStatusTarget(null)}
        onDone={handleLifecycleDone}
      />

      <MemberDetailPanel
        open={detailRow !== null}
        row={detailRow}
        actor={actor}
        online={online}
        onFeedback={(tone, text) => setFeedback({ tone, text })}
        onChangeDisplayName={() => {
          if (!detailRow) return;
          setDisplayNameTarget(detailRow);
        }}
        onRename={() => {
          if (!detailRow) return;
          setRenameTarget(detailRow);
        }}
        onPassword={() => {
          if (!detailRow) return;
          setPasswordTarget(detailRow);
        }}
        onChangeRole={(role) => {
          if (!detailRow) return;
          chooseRole(detailRow, role);
        }}
        onToggleStatus={() => {
          if (!detailRow) return;
          setStatusTarget({
            row: detailRow,
            mode: detailRow.status === "suspended" ? "resume" : "suspend",
          });
        }}
        onRemove={() => {
          if (!detailRow) return;
          setRemoveTarget(detailRow);
        }}
        onClose={() => setDetailTarget(null)}
      />
    </div>
  );
}
