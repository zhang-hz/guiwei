// @vitest-environment jsdom
/**
 * 家庭首页 `/family` 的行为契约。
 *
 * 覆盖：三块信息架构与顺序（身份卡内含空间摘要）、零值摘要、成员管理卡的
 * 权限/角色/移除、邀请入口唯一性、账号就绪提示已从家庭页移除、空态与错误态。
 * 设置页的保存/页签行为在 `FamilySettings.test.tsx` 单独覆盖。
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClientProvider } from "@tanstack/react-query";
import {
  FamilyResponse,
  FamilySettings,
  HomeSummaryResponse,
  InvitationListResponse,
  MemberListResponse,
  type Invitation,
  type InvitationListQuery,
  MemberResponse,
  type Member,
} from "@guiwei/shared";

import { createAppQueryClient } from "../data/query/query-client";
import {
  createMemoryDataSource,
  createSessionFixture,
  type FixtureRole,
  type MemoryDataSourceOverrides,
} from "../data/datasource/memory-datasource";
import { DataSourceProvider, type DataSource } from "../data/index";
import { PlatformProvider } from "../platform/PlatformContext";
import { SessionProvider } from "../app/providers/SessionProvider";
import { ToastProvider } from "../app/providers/ToastProvider";
import { AppError } from "../data/http/app-error";
import { FamilyScreen } from "./Family";

afterEach(() => {
  cleanup();
  document.body.innerHTML = "";
});

const MEMBERS: Member[] = [
  member("m-owner", "林owner", "owner", true),
  member("m-admin", "林太", "admin"),
  member("m-editor", "小满", "editor"),
  member("m-viewer", "阿叔", "viewer"),
];

function member(id: string, displayName: string, role: Member["role"], isSelf = false): Member {
  return {
    id,
    userId: `usr-${id}`,
    displayName,
    nickname: null,
    role,
    aiEnabled: true,
    isSelf,
    joinedAt: "2026-01-01T00:00:00Z",
    initial: displayName.slice(0, 1),
    color: "#bc6034",
  };
}

function familyFixture(name = "林家", version = 1): FamilyResponse {
  return FamilyResponse.parse({
    family: {
      id: "fam-1",
      name,
      timezone: "Asia/Shanghai",
      version,
      status: "active",
      deletionScheduledAt: null,
      settings: FamilySettings.parse({}),
      memberCount: MEMBERS.length,
      createdAt: "2026-11-24T00:00:00Z",
    },
  });
}

const HOME_SUMMARY = HomeSummaryResponse.parse({
  recentItems: [],
  counts: {
    rooms: 3,
    cabinets: 6,
    items: 9,
    inboxItems: 1,
    inboxContainers: 0,
    lowStock: 0,
    expiring: 0,
  },
  reminders: [],
  notifications: { unreadCount: 0 },
  ai: { enabled: true, memberAvailable: true, usedThisMonth: 0, quota: 0 },
});

/** 待处理邀请夹具（未撤销、未用尽、未过期）。 */
const PENDING_INVITATION: Invitation = {
  id: "invite-1",
  role: "editor",
  tokenPrefix: "token",
  expiresAt: "2099-12-31T00:00:00Z",
  maxUses: 1,
  usedCount: 0,
  revokedAt: null,
  createdAt: "2026-11-24T00:00:00Z",
};

/** 邀请是否待处理（与 `isPendingInvitation` 同口径，测试内推导服务端筛选结果）。 */
function isPendingInvitation(invitation: Invitation): boolean {
  return (
    invitation.revokedAt === null &&
    invitation.usedCount < invitation.maxUses &&
    new Date(invitation.expiresAt).getTime() > Date.now()
  );
}

/** 按 `status` 组装与后端同口径的邀请列表响应（total=全部记录、pendingCount=待处理）。 */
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

const READ = <T,>(data: T) => ({ data, etag: null, notModified: false as const });
const WRITTEN = <T,>(data: T) => ({ data, etag: null, replayed: false });

interface RenderResult {
  patchMember: ReturnType<typeof vi.fn>;
  removeMember: ReturnType<typeof vi.fn>;
  revokeInvitation: ReturnType<typeof vi.fn>;
}

/** 渲染家庭首页：内存 DataSource + 稳定会话角色，不触网。 */
function renderFamily(
  role: FixtureRole = "owner",
  overrides: MemoryDataSourceOverrides = {},
): RenderResult {
  const patchMember = vi.fn(async (memberId: string, patchInput: Partial<Member>) => {
    const target = MEMBERS.find((entry) => entry.id === memberId)!;
    return WRITTEN(MemberResponse.parse({ member: { ...target, ...patchInput } }));
  });
  const removeMember = vi.fn(async () => WRITTEN(undefined));
  const revokeInvitation = vi.fn(async () => WRITTEN(undefined));
  const dataSource = createMemoryDataSource({
    family: {
      get: async () => READ(familyFixture()),
      listMembers: async () => READ(MemberListResponse.parse({ items: MEMBERS })),
      listInvitations: async (query?: InvitationListQuery) =>
        READ(invitationPage([PENDING_INVITATION], query?.status)),
      patch: (async () => WRITTEN(familyFixture())) as never,
      patchMember: patchMember as never,
      removeMember: removeMember as never,
      revokeInvitation: revokeInvitation as never,
      ...overrides.family,
    },
    home: { summary: async () => READ(HOME_SUMMARY), ...overrides.home },
    auth: {
      getSession: async () => READ(createSessionFixture(role)),
      ...overrides.auth,
    },
  });
  const queryClient = createAppQueryClient({
    persistence: false,
    overrides: { defaultOptions: { queries: { retry: false } } },
  });
  const app = document.createElement("div");
  app.className = "app";
  document.body.appendChild(app);

  render(
    <MemoryRouter initialEntries={["/family"]}>
      <QueryClientProvider client={queryClient}>
        <DataSourceProvider dataSource={dataSource as DataSource}>
          <PlatformProvider kind="iphone">
            <ToastProvider>
              <SessionProvider source={{ load: async () => createSessionFixture(role) }}>
                <FamilyScreen />
              </SessionProvider>
            </ToastProvider>
          </PlatformProvider>
        </DataSourceProvider>
      </QueryClientProvider>
    </MemoryRouter>,
    { container: app },
  );

  return { patchMember, removeMember, revokeInvitation };
}

function expectBefore(first: HTMLElement, second: HTMLElement) {
  expect(first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0);
}

describe("家庭首页信息架构", () => {
  it("只保留家庭卡/成员管理卡/设置入口三块，统计不再是独立区块", async () => {
    renderFamily();
    const identity = await screen.findByTestId("family-identity");
    const members = screen.getByTestId("family-members");
    const entries = screen.getByTestId("family-settings-entry");

    expectBefore(identity, members);
    expectBefore(members, entries);

    // 无标题裸统计卡已删除；同一事实不在本页主展示两次。
    expect(screen.queryByTestId("family-stats-card")).toBeNull();
    expect(screen.queryByTestId("family-stats")).toBeNull();

    expect(screen.getByTestId("family-name").textContent).toBe("林家");
    // 时区显示中文名，不出现存储原文。
    expect(document.body.textContent).not.toContain("Asia/Shanghai");
    expect(document.body.textContent).toContain("中国标准时间（北京）");
    expect(document.body.textContent).toContain("创建于 2026年11月24日");

    // 空间摘要合并在身份卡内：只展示有值数字，成员数不在这里重复。
    const spaces = screen.getByTestId("family-spaces-summary");
    const spacesText = spaces.textContent ?? "";
    expect(spacesText).toContain("3 房间");
    expect(spacesText).toContain("6 柜子");
    expect(spacesText).toContain("9 物品");
    expect(spacesText).not.toContain("成员");
    expect(spaces.getAttribute("aria-label")).toContain("打开空间");

    // 成员数只在成员卡头与标题成组出现一次。
    expect(screen.getAllByText("4 位成员")).toHaveLength(1);

    // 首页不再出现任何设置表单。
    expect(screen.queryByLabelText("家庭名")).toBeNull();
    expect(screen.queryByLabelText("家庭时区")).toBeNull();
    expect(screen.queryByRole("switch", { name: "家庭 AI 开关" })).toBeNull();
  });

  it("空间全零时给行动文案，不显示四个 0 死数字", async () => {
    const zeroSummary = HomeSummaryResponse.parse({
      ...HOME_SUMMARY,
      counts: {
        rooms: 0,
        cabinets: 0,
        items: 0,
        inboxItems: 0,
        inboxContainers: 0,
        lowStock: 0,
        expiring: 0,
      },
    });
    renderFamily("owner", { home: { summary: async () => ({ data: zeroSummary, etag: null, notModified: false as const }) } });
    const spaces = await screen.findByTestId("family-spaces-summary");
    const text = spaces.textContent ?? "";
    expect(text).toContain("还没有房间和柜子");
    expect(text).not.toContain("0 房间");
    expect(text).not.toContain("0 柜子");
    expect(text).not.toContain("0 物品");
  });

  it("邀请入口整页只有一处；账号就绪提示不再出现在家庭页", async () => {
    renderFamily();
    await screen.findByTestId("family-identity");

    expect(screen.getAllByText("邀请家人")).toHaveLength(1);
    expect(screen.getByTestId("family-invite-primary").getAttribute("data-variant")).toBe(
      "primary",
    );
    expect(screen.queryByTestId("family-account-readiness")).toBeNull();
    expect(document.body.textContent).not.toContain("账号还没设置密码");
    expect(document.body.textContent).not.toContain("只有一把 Passkey");
  });

  it("成员行展示角色徽标与加入时间，不是表格堆叠", async () => {
    renderFamily();
    const members = await screen.findByTestId("family-members");
    expect(within(members).queryByRole("table")).toBeNull();
    const editorRow = screen.getByTestId("family-member-m-editor");
    expect(editorRow.textContent).toContain("小满");
    expect(editorRow.textContent).toContain("可编辑");
    expect(editorRow.textContent).toContain("加入于 2026年1月1日");
    // 桌面行尾「管理」提示与手机 chevron 由同一行提供，行内只有一个打开动作。
    expect(editorRow.querySelector(".list-row__manage-hint")?.textContent).toBe("管理");
    expect(editorRow.querySelector(".list-row__chevron--compact-only")).toBeTruthy();
  });

  it("邀请记录默认折叠为一行计数；展开后才渲染待处理记录", async () => {
    renderFamily();
    await screen.findByTestId("family-identity");
    const invitations = await screen.findByTestId("family-invitations");

    // 默认折叠：只保留标题与摘要，记录行不挂载（历史记录不占成员卡首屏）。
    expect(invitations.getAttribute("data-collapsible")).toBe("1");
    expect(invitations.getAttribute("data-open")).toBe("0");
    expect(invitations.textContent).toContain("邀请记录（1）");
    expect(invitations.textContent).toContain("1 条待处理");
    expect(screen.queryByTestId("family-invitation-invite-1")).toBeNull();

    fireEvent.click(within(invitations).getByRole("button", { name: /邀请记录/ }));
    await screen.findByTestId("family-invitation-invite-1");
    expect(invitations.textContent).toContain("可编辑邀请");
    expect(invitations.textContent).toContain("待使用");
  });

  it("默认只请求待处理；终态历史只在「全部记录」里按需请求并可回看", async () => {
    const historyItems: Invitation[] = [
      {
        id: "invite-pending",
        role: "editor",
        tokenPrefix: "token",
        expiresAt: "2099-01-01T00:00:00Z",
        maxUses: 1,
        usedCount: 0,
        revokedAt: null,
        createdAt: "2026-11-24T00:00:00Z",
      },
      {
        id: "invite-revoked",
        role: "viewer",
        tokenPrefix: "token",
        expiresAt: "2099-01-01T00:00:00Z",
        maxUses: 1,
        usedCount: 0,
        revokedAt: "2026-11-25T00:00:00Z",
        createdAt: "2026-11-23T00:00:00Z",
      },
      {
        id: "invite-expired",
        role: "editor",
        tokenPrefix: "token",
        expiresAt: "2000-01-01T00:00:00Z",
        maxUses: 1,
        usedCount: 0,
        revokedAt: null,
        createdAt: "2026-11-22T00:00:00Z",
      },
      {
        id: "invite-exhausted",
        role: "viewer",
        tokenPrefix: "token",
        expiresAt: "2099-01-01T00:00:00Z",
        maxUses: 1,
        usedCount: 1,
        revokedAt: null,
        createdAt: "2026-11-21T00:00:00Z",
      },
    ];
    const listInvitations = vi.fn(async (query?: InvitationListQuery) =>
      READ(invitationPage(historyItems, query?.status)),
    );
    renderFamily("owner", { family: { listInvitations } });
    await screen.findByTestId("family-identity");
    const section = await screen.findByTestId("family-invitations");
    // 标题/摘要只显示待处理数，历史作为单独计数，不再被计入「待处理」。
    expect(section.textContent).toContain("邀请记录（1）");
    expect(section.textContent).toContain("待处理 1 条 · 历史 3 条");
    // 默认只请求 pending：终态历史没有进入首屏请求。
    expect(listInvitations.mock.calls.length).toBeGreaterThan(0);
    expect(
      listInvitations.mock.calls.every(([query]) => (query as InvitationListQuery).status === "pending"),
    ).toBe(true);

    fireEvent.click(within(section).getByRole("button", { name: /邀请记录/ }));
    await screen.findByTestId("family-invitation-invite-pending");
    // 默认「待处理」：历史记录不渲染。
    expect(screen.queryByTestId("family-invitation-invite-revoked")).toBeNull();
    expect(screen.queryByTestId("family-invitation-invite-expired")).toBeNull();
    expect(screen.queryByTestId("family-invitation-invite-exhausted")).toBeNull();
    // 保留期文案：邀请 7 天有效、终态 30 天后自动清理。
    expect(screen.getByTestId("family-invitations-retention-note").textContent).toContain(
      "30 天后自动清理",
    );

    // 切「全部记录」才向服务端请求 status=all，并展示 30 天保留期内的终态历史。
    fireEvent.click(screen.getByTestId("family-invitations-filter-all"));
    await screen.findByTestId("family-invitation-invite-revoked");
    expect(listInvitations).toHaveBeenCalledWith(
      { status: "all", limit: 100 },
      expect.anything(),
    );
    expect(screen.getByTestId("family-invitation-terminal-invite-revoked").textContent).toContain(
      "已撤销",
    );
    expect(screen.getByTestId("family-invitation-terminal-invite-expired").textContent).toContain(
      "已过期",
    );
    expect(screen.getByTestId("family-invitation-terminal-invite-exhausted").textContent).toContain(
      "已用尽",
    );
    // 终态行不能再次撤销；历史说明包含 30 天清理口径。
    expect(screen.queryByTestId("family-invitation-revoke-invite-revoked")).toBeNull();
    expect(screen.getByTestId("family-invitations-history-note").textContent).toContain(
      "30 天后自动清理",
    );
    // 不伪造「清理/删除记录」动作：清理由服务端保留期自动执行。
    expect(within(section).queryByRole("button", { name: /删除|清理/ })).toBeNull();

    fireEvent.click(screen.getByTestId("family-invitations-filter-pending"));
    await waitFor(() =>
      expect(screen.queryByTestId("family-invitation-invite-revoked")).toBeNull(),
    );
    expect(screen.getByTestId("family-invitation-invite-pending")).toBeTruthy();
  });

  it("无邀请时不写「还没有邀请」占位", async () => {
    renderFamily("owner", {
      family: {
        listInvitations: async () => READ(invitationPage([])),
      },
    });
    await screen.findByTestId("family-identity");
    expect(screen.queryByTestId("family-invitations")).toBeNull();
    expect(document.body.textContent).not.toContain("还没有邀请");
  });
});

describe("成员管理卡交互", () => {
  it("管理员在 Sheet 内改角色：即时保存、行内反馈、Sheet 保持打开", async () => {
    const { patchMember } = renderFamily();
    await screen.findByTestId("family-identity");
    fireEvent.click(screen.getByTestId("family-member-m-admin"));

    const sheet = await screen.findByTestId("family-member-sheet");
    expect(sheet.textContent).toContain("管理员");
    fireEvent.click(screen.getByTestId("family-member-role-editor"));

    await waitFor(() => expect(patchMember).toHaveBeenCalledWith("m-admin", { role: "editor" }));
    await screen.findByTestId("family-member-sheet-feedback");
    expect(screen.getByTestId("family-member-sheet-feedback").textContent).toContain("角色已更新");
    expect(screen.getByTestId("family-member-sheet")).toBeTruthy();
  });

  it("移除成员走共享确认层，成功后关闭 Sheet 并给页内反馈", async () => {
    const { removeMember } = renderFamily();
    await screen.findByTestId("family-identity");
    fireEvent.click(screen.getByTestId("family-member-m-editor"));
    const remove = await screen.findByTestId("family-member-remove");

    fireEvent.click(remove);
    expect(removeMember).not.toHaveBeenCalled();
    expect(screen.getByTestId("family-member-remove-confirm-description").textContent).toContain(
      "立即失去家庭访问权限",
    );
    fireEvent.click(screen.getByTestId("family-member-remove-confirm-confirm"));

    await waitFor(() => expect(removeMember).toHaveBeenCalledWith("m-editor"));
    await waitFor(() => expect(screen.queryByTestId("family-member-sheet")).toBeNull());
    expect(screen.getByTestId("family-feedback").textContent).toContain("成员已移除");
  });

  it("owner 不能被降级或移除，原因写在 Sheet 内", async () => {
    renderFamily();
    await screen.findByTestId("family-identity");
    fireEvent.click(screen.getByTestId("family-member-m-owner"));

    expect(await screen.findByTestId("family-member-role-readonly")).toBeTruthy();
    expect(screen.queryByTestId("family-member-remove")).toBeNull();
    expect(screen.getByTestId("family-member-remove-reason").textContent).toContain("不能移除自己");
  });

  it("邀请可在成员卡撤销：可逆动作一次点击即调用撤销", async () => {
    const { revokeInvitation } = renderFamily();
    await screen.findByTestId("family-identity");
    const section = await screen.findByTestId("family-invitations");
    fireEvent.click(within(section).getByRole("button", { name: /邀请记录/ }));
    const revoke = await screen.findByTestId("family-invitation-revoke-invite-1");
    fireEvent.click(revoke);
    await waitFor(() => expect(revokeInvitation).toHaveBeenCalledWith("invite-1"));
    await waitFor(() =>
      expect(screen.getByTestId("family-feedback").textContent).toContain("邀请已撤销"),
    );
  });
});

describe("家庭页权限语义", () => {
  it("viewer：邀请禁用并给原因，成员行仍可打开查看但写控件禁用", async () => {
    renderFamily("viewer");
    await screen.findByTestId("family-identity");

    const invite = screen.getByTestId("family-invite-primary") as HTMLButtonElement;
    expect(invite.disabled).toBe(true);
    expect(invite.getAttribute("title")).toContain("只有家庭管理员可以邀请成员。");
    expect(screen.getByTestId("family-invite-permission").textContent).toContain(
      "只有家庭管理员可以邀请成员。",
    );

    fireEvent.click(screen.getByTestId("family-member-m-editor"));
    expect(await screen.findByTestId("family-member-role-readonly")).toBeTruthy();
    expect(screen.queryByTestId("family-member-remove")).toBeNull();
    expect(screen.getByTestId("family-member-remove-reason").textContent).toContain(
      "只有家庭管理员可以移除成员。",
    );
  });

  it("editor/admin 的邀请入口可用，owner 打开无 owner 专属写操作", async () => {
    renderFamily("admin");
    await screen.findByTestId("family-identity");
    expect((screen.getByTestId("family-invite-primary") as HTMLButtonElement).disabled).toBe(false);

    fireEvent.click(screen.getByTestId("family-member-m-owner"));
    await screen.findByTestId("family-member-sheet");
    expect(screen.queryByTestId("family-member-remove")).toBeNull();
  });
});

describe("家庭页加载与失败态", () => {
  it("读取家庭失败时给错误态与重试，不渲染半可用内容", async () => {
    renderFamily("owner", {
      family: {
        ...createMemoryDataSource().family,
        get: async () => {
          throw new AppError({ code: "INTERNAL", status: 500, title: "服务暂时不可用" });
        },
      },
    });
    await waitFor(() => expect(screen.getByText("重试")).toBeTruthy());
    expect(screen.queryByTestId("family-identity")).toBeNull();
  });
});
