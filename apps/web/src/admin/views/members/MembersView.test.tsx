// @vitest-environment jsdom
/**
 * 管理台成员视图组件测试：人员表（账号列/状态/最近登录）、搜索、添加用户/改用户名/改密码三个
 * 轻量对话框、邀请对话框的字段单位与范围、错误内联与 owner-only 可见性。
 *
 * 数据层用内存 DataSource 覆盖 `admin.*` 与 `family.*`，断言页面只消费 DataSource 契约；
 * 不触网、不启动浏览器。
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import {
  AdminMemberSecurityResponse,
  AdminUsersResponse,
  InvitationListResponse,
  MemberListResponse,
  type AdminUser,
  type Invitation,
  type InvitationListQuery,
  type Member,
} from "@guiwei/shared";

import { createAppQueryClient } from "../../../data/query/query-client";
import {
  createMemoryDataSource,
  createSessionFixture,
  type FixtureRole,
} from "../../../data/datasource/memory-datasource";
import { DataSourceProvider } from "../../../data/datasource/context";
import { SessionProvider } from "../../../app/providers/SessionProvider";
import { AppError } from "../../../data/http/app-error";
import type { AdminApi, FamilyApi } from "../../../data/datasource/types";
import MembersView from "./MembersView";

afterEach(() => {
  cleanup();
  document.body.innerHTML = "";
  Reflect.deleteProperty(window, "matchMedia");
});

/**
 * jsdom 不实现 matchMedia：成员表按 1366+ 宽屏断言（低优先的最近登录/加入时间列显示）。
 * 列策略本身由 DataTable 的 `wideMinWidth` 决定，这里只复现目标视口。
 */
function stubWideViewport(): void {
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    writable: true,
    value: (query: string) => ({
      matches: query.includes("min-width"),
      media: query,
      onchange: null,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
      addListener: () => undefined,
      removeListener: () => undefined,
      dispatchEvent: () => false,
    }),
  });
}

/** 账号目录夹具（owner 视角）。 */
function makeAdminUser(overrides: Partial<AdminUser> = {}): AdminUser {
  return {
    id: "user-owner",
    memberId: "member-owner",
    displayName: "林owner",
    loginId: "linowner",
    role: "owner",
    status: "active",
    lastLoginAt: null,
    createdAt: "2026-01-01T00:00:00Z",
    joinedAt: "2026-01-01T00:00:00Z",
    isSelf: true,
    ...overrides,
  };
}

/** 家庭成员夹具（非 owner 视角）。 */
function makeMember(overrides: Partial<Member> = {}): Member {
  return {
    id: "member-owner",
    userId: "user-owner",
    displayName: "林owner",
    nickname: null,
    role: "owner",
    aiEnabled: true,
    isSelf: true,
    joinedAt: "2026-01-01T00:00:00Z",
    initial: "林",
    color: "#C9805C",
    ...overrides,
  };
}

const OTHER_USER = makeAdminUser({
  id: "user-editor",
  memberId: "member-editor",
  displayName: "小满",
  loginId: "xiaoman",
  role: "editor",
  status: "suspended",
  lastLoginAt: new Date(Date.now() - 86_400_000).toISOString(),
  isSelf: false,
});

/** 邀请是否待处理（与家庭域 `isPendingInvitation` 同口径）。 */
function isPendingInvitation(invitation: Invitation): boolean {
  return (
    invitation.revokedAt === null &&
    invitation.usedCount < invitation.maxUses &&
    new Date(invitation.expiresAt).getTime() > Date.now()
  );
}

/** 按 `status` 组装与后端同口径的邀请列表响应。 */
function invitationPage(
  items: readonly Invitation[],
  status: InvitationListQuery["status"] = "pending",
): InvitationListResponse {
  const pendingItems = items.filter(isPendingInvitation);
  return InvitationListResponse.parse({
    items: status === "all" ? [...items] : pendingItems,
    total: items.length,
    pendingCount: pendingItems.length,
    hasMore: false,
  });
}

/** 渲染选项。 */
interface RenderOptions {
  role?: FixtureRole;
  users?: AdminUser[];
  members?: Member[];
  createUser?: AdminApi["createUser"];
  patchUsername?: AdminApi["patchUsername"];
  patchPassword?: AdminApi["patchPassword"];
  patchDisplayName?: AdminApi["patchDisplayName"];
  suspendUser?: AdminApi["suspendUser"];
  resumeUser?: AdminApi["resumeUser"];
  memberSecurity?: AdminApi["memberSecurity"];
  invitations?: Invitation[];
}

/** 渲染成员视图（owner 读账号目录；非 owner 读家庭成员）。 */
function renderView(options: RenderOptions = {}) {
  const users = options.users ?? [makeAdminUser(), OTHER_USER];
  const members = options.members ?? [makeMember()];
  const listUsers = vi.fn(async () => ({
    data: AdminUsersResponse.parse({ items: users }),
    etag: null,
    notModified: false as const,
  }));
  const listMembers = vi.fn(async () => ({
    data: MemberListResponse.parse({ items: members }),
    etag: null,
    notModified: false as const,
  }));
  const listInvitations = vi.fn(async (query?: InvitationListQuery) => ({
    data: invitationPage(options.invitations ?? [], query?.status),
    etag: null,
    notModified: false as const,
  }));
  const dataSource = createMemoryDataSource({
    auth: {
      getSession: async () => ({
        data: createSessionFixture(options.role ?? "owner"),
        etag: null,
        notModified: false,
      }),
    },
    admin: {
      listUsers,
      createUser: options.createUser ?? (async () => ({ data: { user: users[0]! }, etag: null, replayed: false })),
      patchUsername:
        options.patchUsername ??
        (async (_userId, input) => ({
          data: { user: { ...users[1]!, loginId: input.loginId } },
          etag: null,
          replayed: false,
        })),
      patchPassword:
        options.patchPassword ??
        (async () => ({ data: undefined, etag: null, replayed: false })),
      patchDisplayName:
        options.patchDisplayName ??
        (async (_userId, input) => ({
          data: { user: { ...users[1]!, displayName: input.displayName } },
          etag: null,
          replayed: false,
        })),
      suspendUser:
        options.suspendUser ??
        (async () => ({ data: { user: users[1]!, revokedSessions: 2 }, etag: null, replayed: false })),
      resumeUser:
        options.resumeUser ??
        (async () => ({ data: { user: users[1]!, revokedSessions: 0 }, etag: null, replayed: false })),
      memberSecurity:
        options.memberSecurity ??
        (async () => ({
          data: AdminMemberSecurityResponse.parse({
            user: users[1]!,
            statusMeta: { changedAt: null, changedByName: null, reason: null },
            sessions: [],
            passkeys: [],
            recovery: { availableCount: 0, format: "none", expiresAt: null },
            passwordSet: true,
          }),
          etag: null,
          notModified: false as const,
        })),
    } as Partial<AdminApi>,
    family: {
      listMembers,
      listInvitations,
    } as Partial<FamilyApi>,
  });
  stubWideViewport();
  const queryClient = createAppQueryClient({
    persistence: false,
    overrides: { defaultOptions: { queries: { retry: false } } },
  });
  render(
    <MemoryRouter initialEntries={["/admin/members"]}>
      <QueryClientProvider client={queryClient}>
        <DataSourceProvider dataSource={dataSource}>
          <SessionProvider source={{ load: async () => createSessionFixture(options.role ?? "owner") }}>
            <MembersView />
          </SessionProvider>
        </DataSourceProvider>
      </QueryClientProvider>
    </MemoryRouter>,
  );
  return { listUsers, listMembers, listInvitations };
}

describe("成员视图（owner）", () => {
  it("渲染 6 列表头（用户名并入人员副行）、固定操作列单表头，行内只保留「管理」", async () => {
    renderView();

    expect(screen.getByTestId("admin-view-members")).toBeTruthy();
    expect(await screen.findByText("小满")).toBeTruthy();
    for (const header of ["人员", "角色", "状态", "最近登录", "加入时间", "操作"]) {
      expect(screen.getAllByText(header).length).toBeGreaterThan(0);
    }
    // 固定操作列：真实列头保留在读屏树（表格网格里的 columnheader），视觉覆盖层
    // `aria-hidden` 只用来解决表头平移层的 sticky 对齐；行内操作单元格同样带 data-col，
    // 因此只统计列头，避免把行单元格误当第二个表头。
    const actionHeaders = Array.from(
      document.querySelectorAll('[role="columnheader"][data-col="actions"]'),
    );
    expect(actionHeaders).toHaveLength(1);
    expect(actionHeaders[0]?.getAttribute("aria-hidden")).not.toBe("true");
    expect(document.querySelector('[data-col="actions"][aria-hidden="true"]')).not.toBeNull();
    // 用户名不再单开一列：owner 在人员副行能看到/复制用户名。
    expect(screen.queryByText("用户名")).toBeNull();
    expect(screen.getByTestId("admin-member-username-user-editor").textContent).toBe("xiaoman");
    expect(screen.getByTestId("admin-member-status-user-editor").textContent).toBe("已停用");
    expect(screen.getByTestId("admin-member-status-user-owner").textContent).toBe("正常");
    expect(screen.getByTestId("admin-member-last-login-user-editor").textContent).toContain("昨天");
    expect(screen.getByTestId("admin-member-last-login-user-owner").textContent).toBe("还没有登录");
    expect(screen.getByTestId("admin-member-joined-user-editor")).toBeTruthy();
    // 行内只留「管理」；移除/停用等破坏性动作进详情抽屉，不渲染禁用危险按钮。
    expect(screen.getByTestId("admin-member-detail-user-editor")).toBeTruthy();
    expect(screen.queryByTestId("admin-member-remove-member-editor")).toBeNull();
    expect(screen.queryByTestId("admin-member-rename-user-editor")).toBeNull();
    expect(screen.queryByTestId("admin-member-password-user-editor")).toBeNull();
    expect(screen.getByTestId("admin-member-add-user")).toBeTruthy();
  });

  it("搜索按姓名或用户名即时过滤，并可清除", async () => {
    renderView();
    await screen.findByText("小满");

    fireEvent.change(screen.getByTestId("admin-filter-search"), { target: { value: "xiaoman" } });
    expect(screen.queryByText("林owner")).toBeNull();
    expect(screen.getByText("小满")).toBeTruthy();

    fireEvent.change(screen.getByTestId("admin-filter-search"), { target: { value: "查无此人" } });
    expect(screen.getByText("没有找到这个人")).toBeTruthy();
    fireEvent.click(screen.getByText("清除搜索"));
    expect(screen.getByText("小满")).toBeTruthy();
  });

  it("添加用户：对话框校验、提交、列表刷新并高亮新行", async () => {
    const users: AdminUser[] = [makeAdminUser()];
    const createUser = vi.fn(async (input: Parameters<AdminApi["createUser"]>[0]) => {
      const created = makeAdminUser({
        id: "user-new",
        memberId: "member-new",
        displayName: input.displayName,
        loginId: input.loginId,
        role: input.role,
        isSelf: false,
      });
      users.push(created);
      return {
        data: { user: created },
        etag: null,
        replayed: false,
      } as Awaited<ReturnType<AdminApi["createUser"]>>;
    });
    const { listUsers } = renderView({
      users,
      createUser: createUser as AdminApi["createUser"],
    });
    await screen.findByTestId("admin-member-add-user");

    fireEvent.click(screen.getByTestId("admin-member-add-user"));
    expect(await screen.findByTestId("admin-add-user-dialog")).toBeTruthy();
    // 空表单提交给出字段级提示。
    fireEvent.click(screen.getByTestId("admin-add-user-submit"));
    expect(screen.getByText("请填写显示名")).toBeTruthy();

    fireEvent.change(screen.getByTestId("admin-add-user-name"), {
      target: { value: "王五" },
    });
    fireEvent.change(screen.getByTestId("admin-add-user-login-id"), {
      target: { value: "wangwu" },
    });
    fireEvent.change(screen.getByTestId("admin-add-user-password"), {
      target: { value: "LongEnoughPass1" },
    });
    // 二次确认不一致时阻止提交（交付防错）。
    fireEvent.change(screen.getByTestId("admin-add-user-password-confirm"), {
      target: { value: "LongEnoughPass2" },
    });
    fireEvent.click(screen.getByTestId("admin-add-user-submit"));
    expect(screen.getByText("两次输入的密码不一致")).toBeTruthy();
    expect(createUser).not.toHaveBeenCalled();
    fireEvent.change(screen.getByTestId("admin-add-user-password-confirm"), {
      target: { value: "LongEnoughPass1" },
    });
    fireEvent.click(screen.getByTestId("admin-add-user-submit"));

    await waitFor(() => expect(createUser).toHaveBeenCalledTimes(1));
    expect(createUser.mock.calls[0]?.[0]).toMatchObject({
      displayName: "王五",
      loginId: "wangwu",
      role: "editor",
    });
    expect(await screen.findByText("王五")).toBeTruthy();
    await waitFor(() => expect(listUsers.mock.calls.length).toBeGreaterThan(1));
    expect(screen.queryByTestId("admin-add-user-dialog")).toBeNull();
  });

  it("改用户名：从成员详情打开，预填当前值，冲突内联到用户名字段", async () => {
    // 显式声明 mock 签名，`mock.calls` 才是 [userId, input] 元组而非空参数元组。
    const patchUsername = vi.fn<AdminApi["patchUsername"]>(async () => {
      throw new AppError({ code: "CONFLICT", status: 409, title: "CONFLICT" });
    });
    renderView({ patchUsername: patchUsername as AdminApi["patchUsername"] });
    await screen.findByTestId("admin-member-detail-user-editor");

    fireEvent.click(screen.getByTestId("admin-member-detail-user-editor"));
    fireEvent.click(await screen.findByTestId("admin-member-detail-rename"));
    const input = (await screen.findByTestId("admin-rename-user-login-id")) as HTMLInputElement;
    expect(input.value).toBe("xiaoman");

    fireEvent.change(input, { target: { value: "xiaoman2" } });
    fireEvent.click(screen.getByTestId("admin-rename-user-submit"));

    expect(await screen.findByText(/这个用户名已被使用/)).toBeTruthy();
    await waitFor(() => expect(patchUsername).toHaveBeenCalledTimes(1));
    expect(patchUsername.mock.calls[0]?.[1]).toEqual({ loginId: "xiaoman2" });
  });

  it("改密码：长度校验内联、二次确认防错，合法密码提交并提示结果", async () => {
    // 同上：保留真实 API 签名，断言才能按 [userId, input] 索引调用参数。
    const patchPassword = vi.fn<AdminApi["patchPassword"]>(async () => ({
      data: undefined,
      etag: null,
      replayed: false,
    }));
    renderView({ patchPassword: patchPassword as AdminApi["patchPassword"] });
    await screen.findByTestId("admin-member-detail-user-editor");

    fireEvent.click(screen.getByTestId("admin-member-detail-user-editor"));
    fireEvent.click(await screen.findByTestId("admin-member-detail-password"));
    fireEvent.change(await screen.findByTestId("admin-password-new"), {
      target: { value: "short" },
    });
    fireEvent.click(screen.getByTestId("admin-password-submit"));
    expect(screen.getByText("密码至少 12 位")).toBeTruthy();
    expect(patchPassword).not.toHaveBeenCalled();

    fireEvent.change(screen.getByTestId("admin-password-new"), {
      target: { value: "RotatedPass-24680" },
    });
    fireEvent.change(screen.getByTestId("admin-password-confirm"), {
      target: { value: "RotatedPass-24680" },
    });
    fireEvent.click(screen.getByTestId("admin-password-submit"));
    await waitFor(() => expect(patchPassword).toHaveBeenCalledTimes(1));
    expect(patchPassword.mock.calls[0]?.[1]).toEqual({ password: "RotatedPass-24680" });
    await waitFor(() => expect(screen.queryByTestId("admin-password-dialog")).toBeNull());
    expect(screen.getByTestId("admin-members-feedback").textContent).toContain("密码已更新");
  });

  it("表格状态列可直接恢复被停用账号：确认后提交并提示旧会话不恢复", async () => {
    const users: AdminUser[] = [makeAdminUser(), OTHER_USER];
    const resumeUser = vi.fn<AdminApi["resumeUser"]>(async (userId) => {
      const target = users.find((user) => user.id === userId)!;
      users[1] = { ...target, status: "active" };
      return {
        data: { user: users[1]!, revokedSessions: 0 },
        etag: null,
        replayed: false,
      };
    });
    renderView({ users, resumeUser: resumeUser as AdminApi["resumeUser"] });
    // 停用/恢复动作在详情抽屉里（行内只保留「管理」）。
    fireEvent.click(await screen.findByTestId("admin-member-detail-user-editor"));
    fireEvent.click(await screen.findByTestId("admin-member-detail-resume"));
    expect(await screen.findByTestId("admin-resume-user-dialog")).toBeTruthy();
    fireEvent.click(screen.getByTestId("admin-suspend-submit"));
    await waitFor(() => expect(resumeUser).toHaveBeenCalledTimes(1));
    expect(resumeUser.mock.calls[0]?.[0]).toBe("user-editor");
    expect(await screen.findByTestId("admin-members-feedback")).toBeTruthy();
    expect(screen.getByTestId("admin-members-feedback").textContent).toContain("旧会话不会恢复");
  });

  it("成员详情抽屉：显示名可编辑，保存时提交账号显示名并提示通知本人", async () => {
    const patchDisplayName = vi.fn<AdminApi["patchDisplayName"]>(async (_userId, input) => ({
      data: {
        user: { ...OTHER_USER, displayName: input.displayName },
        etag: null,
        replayed: false,
      },
      etag: null,
      replayed: false,
    }));
    renderView({ patchDisplayName: patchDisplayName as AdminApi["patchDisplayName"] });
    await screen.findByTestId("admin-member-detail-user-editor");
    fireEvent.click(screen.getByTestId("admin-member-detail-user-editor"));
    fireEvent.click(await screen.findByTestId("admin-member-detail-display-name"));
    const input = (await screen.findByTestId("admin-display-name-input")) as HTMLInputElement;
    expect(input.value).toBe("小满");
    fireEvent.change(input, { target: { value: "小满（新）" } });
    fireEvent.click(screen.getByTestId("admin-display-name-submit"));
    await waitFor(() => expect(patchDisplayName).toHaveBeenCalledTimes(1));
    expect(patchDisplayName.mock.calls[0]?.[1]).toEqual({ displayName: "小满（新）" });
    expect(screen.getByTestId("admin-members-feedback").textContent).toContain("已通知本人");
  });
});

describe("成员视图（非 owner admin）", () => {
  it("账号列不可用：不请求账号目录、不显示添加用户与账号操作", async () => {
    const { listUsers, listMembers } = renderView({
      role: "admin",
      members: [
        makeMember({ role: "admin", isSelf: true, displayName: "管理员本人", userId: "user-admin" }),
        makeMember({ id: "member-editor", userId: "user-editor", displayName: "小满", role: "editor", isSelf: false }),
      ],
    });

    expect(await screen.findByText("小满")).toBeTruthy();
    expect(listUsers).not.toHaveBeenCalled();
    expect(listMembers).toHaveBeenCalled();
    expect(screen.getByTestId("admin-members-account-owner-only")).toBeTruthy();
    expect(screen.queryByTestId("admin-member-add-user")).toBeNull();
    expect(screen.queryByText("用户名")).toBeNull();
    // 家庭治理仍然可用，但只在详情抽屉：行内只留「管理」与角色徽标。
    expect(screen.getByTestId("admin-member-detail-user-editor")).toBeTruthy();
    expect(screen.queryByTestId("admin-member-role-member-editor")).toBeNull();
    expect(screen.queryByTestId("admin-member-remove-member-editor")).toBeNull();
    fireEvent.click(screen.getByTestId("admin-member-detail-user-editor"));
    expect(await screen.findByTestId("admin-member-detail-role-member-editor")).toBeTruthy();
  });
});

describe("邀请记录生命周期", () => {
  it("默认只请求/展示待处理；总计与历史分开，终态只在「全部记录」按需请求", async () => {
    const invitations: Invitation[] = [
      {
        id: "invite-pending",
        role: "editor",
        tokenPrefix: "token",
        expiresAt: "2099-01-01T00:00:00Z",
        maxUses: 1,
        usedCount: 0,
        revokedAt: null,
        createdAt: "2026-01-03T00:00:00Z",
      },
      {
        id: "invite-revoked",
        role: "viewer",
        tokenPrefix: "token",
        expiresAt: "2099-01-01T00:00:00Z",
        maxUses: 1,
        usedCount: 0,
        revokedAt: "2026-01-04T00:00:00Z",
        createdAt: "2026-01-02T00:00:00Z",
      },
      {
        id: "invite-expired",
        role: "editor",
        tokenPrefix: "token",
        expiresAt: "2000-01-01T00:00:00Z",
        maxUses: 1,
        usedCount: 0,
        revokedAt: null,
        createdAt: "2026-01-01T00:00:00Z",
      },
    ];
    const { listInvitations } = renderView({ invitations });
    await screen.findByTestId("admin-view-members");

    // 标题计数 = 待处理，不再把历史记录计入。
    const heading = await screen.findByText(/邀请记录（待处理 1）/);
    const panel = heading.closest("section")!;
    expect(panel.getAttribute("data-collapsed")).toBe("1");
    expect(panel.textContent).toContain("30 天后自动清理");
    expect(
      listInvitations.mock.calls.every(
        ([query]) => (query as InvitationListQuery).status === "pending",
      ),
    ).toBe(true);

    fireEvent.click(screen.getByTestId("admin-invitations-toggle"));
    await screen.findByTestId("admin-invitation-invite-pending");
    expect(screen.queryByTestId("admin-invitation-invite-revoked")).toBeNull();
    expect(screen.getByTestId("admin-invitations-retention-note").textContent).toContain(
      "30 天后自动清理",
    );

    // 「全部记录」才请求 status=all 并展示终态历史（30 天保留期内）。
    fireEvent.click(screen.getByTestId("admin-invitations-filter-all"));
    await screen.findByTestId("admin-invitation-invite-revoked");
    expect(listInvitations).toHaveBeenCalledWith(
      { status: "all", limit: 100 },
      expect.anything(),
    );
    expect(screen.getByTestId("admin-invitation-invite-expired")).toBeTruthy();
    // 终态行提供「重新创建」而不是再次撤销。
    expect(screen.queryByTestId("admin-invitation-revoke-invite-revoked")).toBeNull();
    expect(screen.getByTestId("admin-invitation-recreate-invite-revoked")).toBeTruthy();
  });
});

describe("邀请对话框字段单位", () => {
  it("有效期/使用次数的单位在框内，范围留在提示，label 不带单位", async () => {
    renderView();
    await screen.findByTestId("admin-member-invite");
    fireEvent.click(screen.getByTestId("admin-member-invite"));
    expect(await screen.findByTestId("admin-invite-dialog")).toBeTruthy();

    const days = screen.getByRole("spinbutton", { name: "有效期" }) as HTMLInputElement;
    expect(days.getAttribute("type")).toBe("number");
    expect(days.getAttribute("min")).toBe("1");
    expect(days.getAttribute("max")).toBe("30");
    expect(days.getAttribute("aria-describedby")).toBe(
      "admin-invite-days-hint admin-invite-days-unit",
    );
    expect(document.querySelector('label[for="admin-invite-days"]')?.textContent).toBe("有效期");
    expect(days.closest(".field-affix")?.querySelector(".field-affix__suffix")?.textContent).toBe(
      "天",
    );
    expect(document.getElementById("admin-invite-days-hint")?.textContent).toBe("1–30 天");

    const uses = screen.getByRole("spinbutton", { name: "使用次数" }) as HTMLInputElement;
    expect(uses.getAttribute("type")).toBe("number");
    expect(uses.getAttribute("min")).toBe("1");
    expect(uses.getAttribute("max")).toBe("20");
    expect(uses.getAttribute("aria-describedby")).toBe(
      "admin-invite-uses-hint admin-invite-uses-unit",
    );
    expect(document.querySelector('label[for="admin-invite-uses"]')?.textContent).toBe(
      "使用次数",
    );
    expect(uses.closest(".field-affix")?.querySelector(".field-affix__suffix")?.textContent).toBe(
      "次",
    );
    expect(document.getElementById("admin-invite-uses-hint")?.textContent).toBe("1–20 次");
  });

  it("有效期/使用次数可清空与逐位输入，失焦后按范围收敛", async () => {
    renderView();
    await screen.findByTestId("admin-member-invite");
    fireEvent.click(screen.getByTestId("admin-member-invite"));
    expect(await screen.findByTestId("admin-invite-dialog")).toBeTruthy();

    const days = screen.getByRole("spinbutton", { name: "有效期" }) as HTMLInputElement;
    fireEvent.focus(days);
    fireEvent.change(days, { target: { value: "" } });
    expect(days.value).toBe("");
    fireEvent.change(days, { target: { value: "3" } });
    expect(days.value).toBe("3");
    fireEvent.change(days, { target: { value: "99" } });
    expect(days.value).toBe("99");
    fireEvent.blur(days);
    expect(days.value).toBe("30");

    const uses = screen.getByRole("spinbutton", { name: "使用次数" }) as HTMLInputElement;
    fireEvent.focus(uses);
    fireEvent.change(uses, { target: { value: "25" } });
    expect(uses.value).toBe("25");
    fireEvent.blur(uses);
    expect(uses.value).toBe("20");
  });
});
