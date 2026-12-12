/**
 * DEV 预览家庭成员/邀请/账号端口（仅 DEV）。
 *
 * 用途：让 `/admin/members` 成员视图在没有后端时可验证成员列表、角色变更、移除、邀请、
 * 添加用户/改用户名/改密码结果。
 * 边界：只实现管理台使用的方法；角色规则仍由页面调用共享纯函数判断，预览不做权限豁免。
 * 数据只存在于当前页面会话，刷新后回到夹具初始值。
 */
import {
  AdminMemberSecurityResponse,
  AdminRevokeResponse,
  AdminUserResponse,
  AdminUsersResponse,
  AdminUserStatusResponse,
  FamilyResponse,
  FamilySettings,
  InvitationCreatedResponse,
  type InvitationListQuery,
  InvitationListResponse,
  MemberListResponse,
  MemberResponse,
  type AdminUser,
  type ApiRole,
  type FamilySettings as FamilySettingsValue,
  type Invitation,
  type Member,
  type PatchFamilyRequest,
  type PatchMemberRequest,
} from "@guiwei/shared";

import { AppError } from "../../http/app-error";
import type { AdminApi, FamilyApi } from "../types";

const BASE_TIME = "2026-01-01T00:00:00Z";
/** 最近登录夹具：相对当前时间不稳定，取固定时间即可满足展示形态。 */
const RECENT_LOGIN = "2026-01-05T02:24:00Z";
const DAY_BEFORE = "2026-01-04T13:10:00Z";

function member(
  id: string,
  displayName: string,
  role: ApiRole,
  isSelf = false,
): Member {
  return {
    id,
    userId: `usr-${id}`,
    displayName,
    nickname: null,
    role,
    aiEnabled: true,
    isSelf,
    joinedAt: BASE_TIME,
    initial: displayName.slice(0, 1),
    color: role === "owner" ? "#C9805C" : role === "admin" ? "#7D8F72" : "#8FA2B8",
  };
}

const INITIAL_MEMBERS: Member[] = [
  member("member-preview-owner", "林owner", "owner", true),
  member("member-preview-admin", "林太", "admin"),
  member("member-preview-editor", "小满", "editor"),
  member("member-preview-viewer", "阿叔", "viewer"),
];

const INITIAL_INVITATIONS: Invitation[] = [
  {
    id: "invite-preview-active",
    role: "viewer",
    tokenPrefix: "preview",
    expiresAt: "2026-12-31T00:00:00Z",
    maxUses: 3,
    usedCount: 1,
    revokedAt: null,
    createdAt: BASE_TIME,
  },
  {
    id: "invite-preview-revoked",
    role: "editor",
    tokenPrefix: "revoked",
    expiresAt: "2026-06-30T00:00:00Z",
    maxUses: 1,
    usedCount: 0,
    revokedAt: "2026-01-02T00:00:00Z",
    createdAt: BASE_TIME,
  },
];

/** 待处理邀请判定（与后端列表默认筛选、`isPendingInvitation` 同口径）。 */
function isPendingPreviewInvitation(invitation: Invitation): boolean {
  return (
    invitation.revokedAt === null &&
    invitation.usedCount < invitation.maxUses &&
    new Date(invitation.expiresAt).getTime() > Date.now()
  );
}

let sequence = 0;

/** 预览成员关系的跨端口状态：账号安全端口用它派生 getSession。 */
export interface PreviewFamilySecurityState {
  selfRole: ApiRole;
  left: boolean;
}

/** 创建预览成员/邀请端口。 */
export function createPreviewFamilyApi(): {
  family: Pick<
    FamilyApi,
    | "get"
    | "patch"
    | "listMembers"
    | "patchMember"
    | "removeMember"
    | "listInvitations"
    | "createInvitation"
    | "revokeInvitation"
    | "leaveFamily"
    | "transferOwnership"
  >;
  /** 账号目录与账号写操作（管理台人员表的 owner-only 端点）。 */
  adminUsers: Pick<
    AdminApi,
    | "listUsers"
    | "createUser"
    | "patchUsername"
    | "patchPassword"
    | "patchDisplayName"
    | "suspendUser"
    | "resumeUser"
    | "memberSecurity"
    | "revokeMemberSession"
    | "revokeMemberSessions"
    | "revokeMemberPasskey"
    | "revokeMemberRecoveryCodes"
  >;
  security: PreviewFamilySecurityState;
} {
  let members = INITIAL_MEMBERS.map((entry) => ({ ...entry }));
  let invitations = INITIAL_INVITATIONS.map((entry) => ({ ...entry }));
  /** 账号级夹具（用户名/最近登录/创建时间）；与成员关系按 userId 关联。 */
  /** 账号级夹具：登录名/最近登录/状态（预览里“阿叔”已停用，便于验证恢复路径与状态列）。 */
  const accounts = new Map<
    string,
    { loginId: string; lastLoginAt: string | null; createdAt: string; status: "active" | "suspended" }
  >([
    ["usr-member-preview-owner", { loginId: "linowner", lastLoginAt: RECENT_LOGIN, createdAt: BASE_TIME, status: "active" }],
    ["usr-member-preview-admin", { loginId: "lintai", lastLoginAt: DAY_BEFORE, createdAt: BASE_TIME, status: "active" }],
    ["usr-member-preview-editor", { loginId: "xiaoman", lastLoginAt: null, createdAt: BASE_TIME, status: "active" }],
    ["usr-member-preview-viewer", { loginId: "ashu", lastLoginAt: null, createdAt: BASE_TIME, status: "suspended" }],
  ]);
  /** 成员安全夹具（会话/Passkey/恢复码；吊销后从数组移除，页面据此收敛）。 */
  const securityFixtures = new Map<
    string,
    {
      sessions: { id: string; deviceName: string; deviceKind: "phone" | "tablet" | "desktop" | "unknown"; authMethod: string | null; createdAt: string; lastSeenAt: string; expiresAt: string }[];
      passkeys: { id: string; deviceName: string; createdAt: string; lastUsedAt: string | null; transports: string[] }[];
      recovery: { availableCount: number; format: "none" | "legacy" | "modern" | "mixed"; expiresAt: string | null };
      passwordSet: boolean;
    }
  >([
    [
      "usr-member-preview-editor",
      {
        sessions: [
          {
            id: "sess-preview-editor-1",
            deviceName: "小满的 iPhone",
            deviceKind: "phone",
            authMethod: "passkey",
            createdAt: BASE_TIME,
            lastSeenAt: RECENT_LOGIN,
            expiresAt: "2026-02-01T00:00:00Z",
          },
        ],
        passkeys: [
          {
            id: "pk-preview-editor-1",
            deviceName: "iCloud Keychain",
            createdAt: BASE_TIME,
            lastUsedAt: RECENT_LOGIN,
            transports: ["internal", "hybrid"],
          },
        ],
        recovery: { availableCount: 4, format: "modern", expiresAt: null },
        passwordSet: true,
      },
    ],
  ]);
  const security: PreviewFamilySecurityState = { selfRole: "owner", left: false };
  let transferredKey: string | null = null;
  const now = () => new Date().toISOString();
  /** 家庭设置可变状态：`/family/settings` 的保存链路在预览中需要真实回写与版本递增。 */
  let familyState: {
    id: string;
    name: string;
    timezone: string;
    version: number;
    status: "active";
    deletionScheduledAt: string | null;
    settings: FamilySettingsValue;
    createdAt: string;
  } = {
    id: "fam-preview",
    name: "林家",
    timezone: "Asia/Shanghai",
    version: 1,
    status: "active",
    deletionScheduledAt: null,
    settings: FamilySettings.parse({}),
    createdAt: BASE_TIME,
  };

  /** 家庭设置深合并：只覆盖请求提供的子键，其余保持当前值（与 PATCH 契约一致）。 */
  const mergeSettings = (
    current: FamilySettingsValue,
    patch: NonNullable<PatchFamilyRequest["settings"]>,
  ): FamilySettingsValue => {
    const next = { ...current } as Record<string, unknown>;
    for (const [key, value] of Object.entries(patch)) {
      if (value === undefined) continue;
      if (value !== null && typeof value === "object" && !Array.isArray(value)) {
        next[key] = { ...(next[key] as Record<string, unknown> | undefined), ...(value as Record<string, unknown>) };
      } else {
        next[key] = value;
      }
    }
    return next as FamilySettingsValue;
  };

  /** 解析 If-Match（数字或 `W/"<version>"`）；缺失/非法时不拦截，交由页面状态验证。 */
  const ifMatchVersion = (ifMatch: number | string | null | undefined): number | null => {
    if (typeof ifMatch === "number") return ifMatch;
    if (typeof ifMatch !== "string") return null;
    const matched = /(\d+)/u.exec(ifMatch);
    return matched ? Number(matched[1]) : null;
  };

  const fail = (code: string, status: number, title: string): never => {
    throw new AppError({ code, status, title });
  };

  const selfMember = (): Member => {
    const self = members.find((entry) => entry.isSelf);
    if (!self) throw new AppError({ code: "NOT_FOUND", status: 404, title: "你已不在这个家庭中" });
    return self;
  };

  /** 成员关系 → 账号目录 DTO（用户名/最近登录来自账号夹具）。 */
  const toAdminUser = (entry: Member): AdminUser => {
    const account = accounts.get(entry.userId);
    return {
      id: entry.userId,
      memberId: entry.id,
      displayName: entry.displayName,
      loginId: account?.loginId ?? entry.userId,
      role: entry.role,
      status: account?.status ?? "active",
      lastLoginAt: account?.lastLoginAt ?? null,
      createdAt: account?.createdAt ?? BASE_TIME,
      joinedAt: entry.joinedAt,
      isSelf: entry.isSelf,
    };
  };

  /** 按用户 id 查成员；跨家庭按不存在（预览只有一个家庭）。 */
  const accountMember = (userId: string): Member => {
    const found = members.find((entry) => entry.userId === userId);
    if (!found) throw new AppError({ code: "NOT_FOUND", status: 404, title: "这个人已不在家庭里" });
    return found;
  };

  /** 用户名唯一性（预览按大小写不敏感判定）。 */
  const assertLoginIdFree = (loginId: string, exceptUserId?: string): void => {
    for (const [userId, account] of accounts) {
      if (userId === exceptUserId) continue;
      if (account.loginId.toLowerCase() === loginId.toLowerCase()) {
        throw new AppError({ code: "CONFLICT", status: 409, title: "这个用户名已被使用" });
      }
    }
  };

  return {
    family: {
      async get() {
        return {
          data: FamilyResponse.parse({
            family: { ...familyState, memberCount: members.length },
          }),
          etag: `W/"${familyState.version}"`,
          notModified: false as const,
        };
      },

      async patch(input: PatchFamilyRequest, options) {
        const expected = ifMatchVersion(options?.ifMatch);
        if (expected !== null && expected !== familyState.version) {
          throw new AppError({
            code: "VERSION_CONFLICT",
            status: 409,
            title: "家庭设置已被其他成员修改",
          });
        }
        if (input.name !== undefined) familyState.name = input.name.trim();
        const timezone = input.timezone ?? input.settings?.timezone;
        if (timezone !== undefined) {
          familyState.timezone = timezone;
          familyState.settings = mergeSettings(familyState.settings, { timezone });
        }
        if (input.settings !== undefined) {
          familyState.settings = mergeSettings(familyState.settings, input.settings);
        }
        familyState.version += 1;
        return {
          data: FamilyResponse.parse({
            family: { ...familyState, memberCount: members.length },
          }),
          etag: `W/"${familyState.version}"`,
          replayed: false,
        };
      },

      async listMembers() {
        return {
          data: MemberListResponse.parse({ items: members }),
          etag: null,
          notModified: false as const,
        };
      },

      async patchMember(memberId: string, input: PatchMemberRequest) {
        const current = members.find((entry) => entry.id === memberId);
        if (!current) {
          throw new Error(`预览成员 ${memberId} 不存在`);
        }
        const next: Member = {
          ...current,
          ...(input.role ? { role: input.role } : {}),
          ...(input.aiEnabled === undefined ? {} : { aiEnabled: input.aiEnabled }),
          ...(input.nickname === undefined ? {} : { nickname: input.nickname }),
        };
        members = members.map((entry) => (entry.id === memberId ? next : entry));
        return {
          data: MemberResponse.parse({ member: next }),
          etag: null,
          replayed: false,
        };
      },

      async removeMember(memberId: string) {
        members = members.filter((entry) => entry.id !== memberId);
        return { data: undefined, etag: null, replayed: false };
      },

      async listInvitations(query?: InvitationListQuery) {
        // 与后端默认筛选同口径：pending 只含未撤销、未用尽、未过期的邀请；all 含终态历史。
        const status = query?.status ?? "pending";
        const limit = Math.min(100, Math.max(1, query?.limit ?? 50));
        const pendingCount = invitations.filter(isPendingPreviewInvitation).length;
        const matched =
          status === "all" ? invitations : invitations.filter(isPendingPreviewInvitation);
        const items = [...matched]
          .sort((left, right) => right.createdAt.localeCompare(left.createdAt))
          .slice(0, limit);
        return {
          data: InvitationListResponse.parse({
            items,
            total: invitations.length,
            pendingCount,
            hasMore: matched.length > items.length,
          }),
          etag: null,
          notModified: false as const,
        };
      },

      async createInvitation(input) {
        sequence += 1;
        const invitation: Invitation = {
          id: `invite-preview-${sequence}`,
          role: input.role,
          tokenPrefix: "preview",
          expiresAt: new Date(Date.now() + input.ttlDays * 86_400_000).toISOString(),
          maxUses: input.maxUses,
          usedCount: 0,
          revokedAt: null,
          createdAt: now(),
        };
        invitations = [invitation, ...invitations];
        return {
          data: InvitationCreatedResponse.parse({
            invitation,
            token: `preview-token-${sequence}`,
          }),
          etag: null,
          replayed: false,
        };
      },

      async revokeInvitation(invitationId: string) {
        invitations = invitations.map((entry) =>
          entry.id === invitationId
            ? { ...entry, revokedAt: entry.revokedAt ?? now() }
            : entry,
        );
        return { data: undefined, etag: null, replayed: false };
      },

      async transferOwnership(input, options) {
        const key = options?.idempotencyKey ?? null;
        if (key !== null && transferredKey === key) {
          return { data: undefined, etag: null, replayed: true };
        }
        if (security.selfRole !== "owner") {
          fail("FORBIDDEN", 403, "只有家庭所有者可以转移所有权");
        }
        const target = members.find((entry) => entry.id === input.targetMemberId);
        if (!target) {
          throw new AppError({ code: "NOT_FOUND", status: 404, title: "选择的成员已不在家庭中" });
        }
        if (target.isSelf) fail("VALIDATION_FAILED", 422, "不能把所有权转移给自己");
        const self = selfMember();
        members = members.map((entry) => {
          if (entry.id === self.id) return { ...entry, role: "admin" };
          if (entry.id === target.id) return { ...entry, role: "owner" };
          return entry;
        });
        security.selfRole = "admin";
        transferredKey = key;
        return { data: undefined, etag: null, replayed: false };
      },

      async leaveFamily() {
        if (security.selfRole === "owner") {
          fail("LAST_OWNER_REQUIRED", 409, "需要先转移所有权");
        }
        const self = selfMember();
        members = members.filter((entry) => entry.id !== self.id);
        security.left = true;
        return { data: undefined, etag: null, replayed: false };
      },
    },
    adminUsers: {
      async listUsers() {
        return {
          data: AdminUsersResponse.parse({ items: members.map(toAdminUser) }),
          etag: null,
          notModified: false as const,
        };
      },

      async createUser(input) {
        const loginId = input.loginId.trim();
        if (loginId.length < 3 || /\s/u.test(loginId)) {
          throw new AppError({ code: "VALIDATION_FAILED", status: 422, title: "用户名需 3–40 个字符且不能包含空格" });
        }
        if (input.password.length < 12) {
          throw new AppError({
            code: "VALIDATION_FAILED",
            status: 422,
            title: "密码至少 12 位",
            fieldErrors: [{ path: "password", message: "密码至少 12 位" }],
          });
        }
        assertLoginIdFree(loginId);
        sequence += 1;
        const id = `member-preview-${sequence}`;
        const created = member(id, input.displayName.trim() || loginId, input.role);
        members = [...members, created];
        accounts.set(created.userId, { loginId, lastLoginAt: null, createdAt: now(), status: "active" });
        return {
          data: AdminUserResponse.parse({ user: toAdminUser(created) }),
          etag: null,
          replayed: false,
        };
      },

      async patchUsername(userId, input) {
        const target = accountMember(userId);
        const loginId = input.loginId.trim();
        assertLoginIdFree(loginId, userId);
        accounts.set(userId, {
          loginId,
          lastLoginAt: accounts.get(userId)?.lastLoginAt ?? null,
          createdAt: accounts.get(userId)?.createdAt ?? BASE_TIME,
          status: accounts.get(userId)?.status ?? "active",
        });
        return {
          data: AdminUserResponse.parse({ user: toAdminUser(target) }),
          etag: null,
          replayed: false,
        };
      },

      async patchPassword(userId, input) {
        accountMember(userId);
        if (input.password.length < 12) {
          throw new AppError({
            code: "VALIDATION_FAILED",
            status: 422,
            title: "密码至少 12 位",
            fieldErrors: [{ path: "password", message: "密码至少 12 位" }],
          });
        }
        return { data: undefined, etag: null, replayed: false };
      },

      async patchDisplayName(userId, input) {
        const target = accountMember(userId);
        const displayName = input.displayName.trim();
        if (displayName.length === 0) {
          throw new AppError({ code: "VALIDATION_FAILED", status: 422, title: "请填写显示名" });
        }
        members = members.map((entry) => (entry.id === target.id ? { ...entry, displayName } : entry));
        return {
          data: AdminUserResponse.parse({ user: toAdminUser({ ...target, displayName }) }),
          etag: null,
          replayed: false,
        };
      },

      async suspendUser(userId, input) {
        const target = accountMember(userId);
        accountMember(userId);
        accounts.set(userId, {
          loginId: accounts.get(userId)?.loginId ?? userId,
          lastLoginAt: accounts.get(userId)?.lastLoginAt ?? null,
          createdAt: accounts.get(userId)?.createdAt ?? BASE_TIME,
          status: "suspended",
        });
        securityFixtures.set(userId, {
          sessions: [],
          passkeys: securityFixtures.get(userId)?.passkeys ?? [],
          recovery: securityFixtures.get(userId)?.recovery ?? { availableCount: 0, format: "none", expiresAt: null },
          passwordSet: securityFixtures.get(userId)?.passwordSet ?? true,
        });
        void input;
        return {
          data: AdminUserStatusResponse.parse({
            user: toAdminUser({ ...target, displayName: target.displayName }),
            revokedSessions: 1,
          }),
          etag: null,
          replayed: false,
        };
      },

      async resumeUser(userId) {
        const target = accountMember(userId);
        accountMember(userId);
        accounts.set(userId, {
          loginId: accounts.get(userId)?.loginId ?? userId,
          lastLoginAt: accounts.get(userId)?.lastLoginAt ?? null,
          createdAt: accounts.get(userId)?.createdAt ?? BASE_TIME,
          status: "active",
        });
        return {
          data: AdminUserStatusResponse.parse({ user: toAdminUser(target), revokedSessions: 0 }),
          etag: null,
          replayed: false,
        };
      },

      async memberSecurity(userId) {
        const target = accountMember(userId);
        const fixture = securityFixtures.get(userId) ?? {
          sessions: [],
          passkeys: [],
          recovery: { availableCount: 0, format: "none" as const, expiresAt: null },
          passwordSet: true,
        };
        return {
          data: AdminMemberSecurityResponse.parse({
            user: toAdminUser(target),
            statusMeta: {
              changedAt: accounts.get(userId)?.status === "suspended" ? DAY_BEFORE : null,
              changedByName: accounts.get(userId)?.status === "suspended" ? "林owner" : null,
              reason: accounts.get(userId)?.status === "suspended" ? "预览：复核账号" : null,
            },
            sessions: fixture.sessions,
            passkeys: fixture.passkeys,
            recovery: fixture.recovery,
            passwordSet: fixture.passwordSet,
          }),
          etag: null,
          notModified: false as const,
        };
      },

      async revokeMemberSession(userId, sessionId) {
        const fixture = securityFixtures.get(userId);
        if (!fixture) return { data: AdminRevokeResponse.parse({ revoked: 0 }), etag: null, replayed: false };
        const before = fixture.sessions.length;
        fixture.sessions = fixture.sessions.filter((session) => session.id !== sessionId);
        return {
          data: AdminRevokeResponse.parse({ revoked: before - fixture.sessions.length }),
          etag: null,
          replayed: false,
        };
      },

      async revokeMemberSessions(userId) {
        const fixture = securityFixtures.get(userId);
        const revoked = fixture?.sessions.length ?? 0;
        if (fixture) fixture.sessions = [];
        return { data: AdminRevokeResponse.parse({ revoked }), etag: null, replayed: false };
      },

      async revokeMemberPasskey(userId, passkeyId) {
        const fixture = securityFixtures.get(userId);
        if (!fixture) return { data: AdminRevokeResponse.parse({ revoked: 0 }), etag: null, replayed: false };
        const before = fixture.passkeys.length;
        fixture.passkeys = fixture.passkeys.filter((passkey) => passkey.id !== passkeyId);
        return {
          data: AdminRevokeResponse.parse({ revoked: before - fixture.passkeys.length }),
          etag: null,
          replayed: false,
        };
      },

      async revokeMemberRecoveryCodes(userId) {
        const fixture = securityFixtures.get(userId);
        const revoked = fixture?.recovery.availableCount ?? 0;
        if (fixture) fixture.recovery = { ...fixture.recovery, availableCount: 0, format: "none" };
        return { data: AdminRevokeResponse.parse({ revoked }), etag: null, replayed: false };
      },
    } as const,
    security,
  };
}
