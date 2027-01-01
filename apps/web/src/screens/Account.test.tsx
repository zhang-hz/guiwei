// @vitest-environment jsdom
/**
 * 账号页 `/account` 的行为契约。
 *
 * 覆盖：新信息架构顺序与页头、就绪风险与同屏事实一致、原始值不可见、
 * 设备分组与当前设备置顶、破坏性动作确认、离线禁用、旧格式恢复码到期提示。
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClientProvider } from "@tanstack/react-query";
import { AccountResponse, type PasskeySummary } from "@guiwei/shared";

import { createAppQueryClient } from "../data/query/query-client";
import { createMemoryDataSource, createSessionFixture } from "../data/datasource/memory-datasource";
import { DataSourceProvider, type DataSource } from "../data/index";
import { PlatformProvider } from "../platform/PlatformContext";
import { SessionProvider } from "../app/providers/SessionProvider";
import { ToastProvider } from "../app/providers/ToastProvider";
import { AccountScreen } from "./Account";

// 固定账号页的时间参照，避免跨年日期文案随真实时钟年份漂移。
vi.mock("../lib/use-now", () => ({
  useNow: () => Date.parse("2026-11-26T12:30:00Z"),
}));

afterEach(() => {
  cleanup();
  document.body.innerHTML = "";
});

/** 构造 Passkey 摘要。 */
function passkey(overrides: Partial<PasskeySummary> = {}): PasskeySummary {
  return {
    id: "pk-1",
    deviceName: "本机 Passkey（面容或指纹）",
    createdAt: "2026-11-02T08:00:00Z",
    lastUsedAt: "2026-11-26T11:00:00Z",
    transports: ["internal"],
    backupEligible: false,
    label: null,
    createdVia: "registration",
    ...overrides,
  };
}

/** 健康账号：密码 + 2 个 Passkey + 9 组新格式恢复码 + 当前设备。 */
function accountFixture(overrides: Partial<AccountResponse> = {}): AccountResponse {
  return AccountResponse.parse({
    user: {
      id: "usr-fixture",
      loginId: "fixture",
      displayName: "测试成员",
      createdAt: "2026-01-01T00:00:00Z",
      lastLoginAt: "2026-11-24T13:25:01Z",
      status: "active",
    },
    family: {
      id: "fam_fixture",
      name: "测试家庭",
      role: "owner",
      ownerUserId: "usr-fixture",
    },
    timezone: "Asia/Shanghai",
    passwordSet: true,
    passkeys: [
      passkey({ id: "pk-phone", backupEligible: true, transports: ["internal", "hybrid"] }),
      passkey({ id: "pk-key", deviceName: "USB 安全密钥", transports: ["usb"] }),
    ],
    sessions: [
      {
        id: "ses-mac",
        current: false,
        authMethod: "pair",
        deviceLabel: "Chrome · macOS",
        deviceName: "Chrome · macOS",
        deviceKind: "desktop",
        createdAt: "2025-11-24T13:34:14Z",
        lastSeenAt: "2026-11-25T06:17:36Z",
        expiresAt: "2026-12-24T00:00:00Z",
      },
      {
        id: "ses-current",
        current: true,
        authMethod: "password",
        deviceLabel: "Safari · iOS",
        deviceName: "Safari · iOS",
        deviceKind: "phone",
        createdAt: "2026-11-26T12:00:00Z",
        lastSeenAt: "2026-11-26T12:10:00Z",
        expiresAt: "2026-12-26T12:00:00Z",
      },
    ],
    recovery: {
      codesRemaining: 9,
      legacyCodesRemaining: 0,
      availableCount: 9,
      legacyAvailableCount: 0,
      modernAvailableCount: 9,
      format: "modern",
      expiresAt: null,
      legacyExpiresAt: null,
    },
    stepUp: { active: false, at: null },
    ...overrides,
  });
}

/** 渲染账号页（内存数据源，不触网）。 */
function renderAccount(options: {
  account?: AccountResponse;
  revokeSession?: () => Promise<unknown>;
  logout?: () => Promise<unknown>;
  online?: boolean;
} = {}): { logout: ReturnType<typeof vi.fn>; revokeSession: ReturnType<typeof vi.fn> } {
  // 每个用例都显式设置在线状态，避免上一个离线用例污染后续用例。
  Object.defineProperty(window.navigator, "onLine", {
    value: options.online ?? true,
    configurable: true,
  });
  const logout = vi.fn(options.logout ?? (async () => ({ data: undefined, etag: null, replayed: false })));
  const revokeSession = vi.fn(
    options.revokeSession ?? (async () => ({ data: undefined, etag: null, replayed: false })),
  );
  const fixture = options.account ?? accountFixture();
  const dataSource = createMemoryDataSource({
    auth: {
      getSession: async () => ({
        data: createSessionFixture(),
        etag: null,
        notModified: false,
      }),
      getAccount: async () => ({ data: fixture, etag: null, notModified: false }),
      logout: logout as never,
      revokeSession: revokeSession as never,
      revokeAllSessions: (async () => ({
        data: { revoked: 1 },
        etag: null,
        replayed: false,
      })) as never,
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
    <MemoryRouter initialEntries={["/account"]}>
      <QueryClientProvider client={queryClient}>
        <DataSourceProvider dataSource={dataSource as DataSource}>
          <PlatformProvider kind="iphone">
            <ToastProvider>
              <SessionProvider source={{ load: async () => createSessionFixture() }}>
                <AccountScreen />
              </SessionProvider>
            </ToastProvider>
          </PlatformProvider>
        </DataSourceProvider>
      </QueryClientProvider>
    </MemoryRouter>,
    { container: app },
  );
  return { logout, revokeSession };
}

describe("账号页信息架构", () => {
  it("页头是推入页导航（标题 + 返回），加载/就绪后都在", async () => {
    renderAccount();
    await screen.findByTestId("account-identity");
    const screenRoot = screen.getByTestId("account-screen");
    expect(screenRoot.getAttribute("data-scaffold")).toBe("pushed");
    expect(within(screenRoot).getByText("账号与安全")).toBeTruthy();
    expect(within(screenRoot).getByRole("button", { name: "返回" })).toBeTruthy();
    // 不再有「返回家庭」内容流按钮。
    expect(screen.queryByRole("button", { name: "返回家庭" })).toBeNull();
  });

  it("区块顺序：账号 → 登录方式 → 登录设备 → 恢复码 → 危险区", async () => {
    renderAccount();
    await screen.findByTestId("account-identity");
    const identity = screen.getByTestId("account-identity");
    const methods = screen.getByTestId("account-methods");
    const sessions = screen.getByTestId("account-sessions");
    const recovery = screen.getByTestId("account-recovery");
    const danger = screen.getByTestId("account-danger");
    for (const [first, second] of [
      [identity, methods],
      [methods, sessions],
      [sessions, recovery],
      [recovery, danger],
    ] as const) {
      expect(first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0);
    }
  });

  it("健康账号不显示风险横幅，且不直出原始枚举/UA", async () => {
    renderAccount();
    await screen.findByTestId("account-identity");
    expect(screen.queryByTestId("account-readiness")).toBeNull();
    const text = screen.getByTestId("account-screen").textContent ?? "";
    expect(text).not.toMatch(/Mozilla\/|password|\bpair\b|internal|hybrid|未命名设备/u);
    expect(text).toContain("Safari · iOS");
    expect(text).toContain("Chrome · macOS");
  });

  it("登录方式只有一个「添加 Passkey」入口；未命名 Passkey 用类型描述", async () => {
    renderAccount();
    await screen.findByTestId("account-passkeys");
    expect(screen.getAllByRole("button", { name: "添加 Passkey" })).toHaveLength(1);
    const passkeys = screen.getByTestId("account-passkeys");
    expect(passkeys.textContent).toContain("本机面容 / 指纹");
    expect(passkeys.textContent).toContain("可跨设备使用");
    expect(passkeys.textContent).not.toContain("未命名设备");
  });

  it("登录设备：当前设备组置顶、无原始 UA、无「未命名」", async () => {
    renderAccount();
    await screen.findByTestId("account-sessions");
    const sessions = screen.getByTestId("account-sessions");
    const rows = sessions.querySelectorAll(".list-row");
    expect(rows).toHaveLength(2);
    expect(rows[0]?.textContent).toContain("当前设备");
    expect(sessions.textContent).toContain("Safari · iOS");
    expect(sessions.textContent).toContain("扫码登录（手机批准）");
    expect(sessions.textContent).not.toContain("pair");
  });
});

describe("账号页状态与安全动作", () => {
  it("旧格式恢复码：横幅只给一个动作，事实含到期日", async () => {
    renderAccount({
      account: accountFixture({
        recovery: {
          codesRemaining: 10,
          legacyCodesRemaining: 10,
          availableCount: 10,
          legacyAvailableCount: 10,
          modernAvailableCount: 0,
          format: "legacy",
          expiresAt: "2027-02-20T00:00:00Z",
          legacyExpiresAt: "2027-02-20T00:00:00Z",
        },
      }),
    });
    const banner = await screen.findByTestId("account-readiness");
    expect(banner.textContent).toContain("2027年2月20日");
    const buttons = within(banner).getAllByRole("button");
    expect(buttons).toHaveLength(1);
    expect(buttons[0]?.textContent).toBe("生成新恢复码");
    expect(screen.queryByRole("button", { name: "添加 Passkey" })).toBeTruthy();
  });

  it("退出登录需要二次确认：确认前不调用登出，确认后才调用", async () => {
    const { logout } = renderAccount();
    await screen.findByTestId("account-danger");
    fireEvent.click(screen.getByTestId("account-logout"));
    const dialog = await screen.findByRole("dialog");
    expect(dialog.textContent).toContain("退出登录？");
    expect(logout).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByTestId("account-confirm-logout-confirm"));
    await waitFor(() => expect(logout).toHaveBeenCalledTimes(1));
  });

  it("离线时退出登录与批量登出禁用并给出原因", async () => {
    renderAccount({ online: false });
    await screen.findByTestId("account-danger");
    const logout = screen.getByTestId("account-logout");
    expect((logout as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByTestId("account-offline").textContent).toContain("需要联网");
    expect(screen.getByTestId("account-logout-row").textContent).toContain("当前离线");
    const revokeAll = screen.getByTestId("account-revoke-others");
    expect((revokeAll as HTMLButtonElement).disabled).toBe(true);
    expect(revokeAll.getAttribute("aria-label")).toContain("需要联网");
  });

  it("登出其他设备前有数量确认，成功后给出数量反馈", async () => {
    renderAccount({
      account: accountFixture({
        sessions: [
          accountFixture().sessions[1]!,
          accountFixture().sessions[0]!,
          {
            id: "ses-ipad",
            current: false,
            authMethod: "password",
            deviceLabel: "Safari · iPadOS",
            deviceName: "Safari · iPadOS",
            deviceKind: "tablet",
            createdAt: "2026-11-01T00:00:00Z",
            lastSeenAt: "2026-11-20T00:00:00Z",
            expiresAt: "2026-12-01T00:00:00Z",
          },
        ],
      }),
    });
    await screen.findByTestId("account-sessions");
    fireEvent.click(screen.getByTestId("account-revoke-others"));
    const dialog = await screen.findByRole("dialog");
    expect(dialog.textContent).toContain("登出其他 2 个会话");
    fireEvent.click(within(dialog).getByTestId("account-confirm-others-confirm"));
    await waitFor(() =>
      expect(screen.getByTestId("account-feedback").textContent).toContain("已登出其他 1 台设备"),
    );
  });
});
