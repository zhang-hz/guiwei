// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { QueryClientProvider, onlineManager } from "@tanstack/react-query";
import type { InvitePreviewResponse } from "@guiwei/shared";

import { createAppQueryClient } from "../data/query/query-client";
import { createMemoryDataSource, createSessionFixture as createSession } from "../data/datasource/memory-datasource";
import { DataSourceProvider } from "../data/datasource/context";
import type { DataSource } from "../data/datasource/types";
import type { ReadResult, WriteResult } from "../data/http/types";
import type { SessionSnapshot } from "../features/session/model";
import { AppError } from "../data/http/app-error";
import { PlatformProvider } from "../platform/PlatformContext";
import { SessionProvider } from "../app/providers/SessionProvider";
import { startPasskeyRegistration } from "../features/auth/webauthn";
import { JoinScreen } from "./Join";

vi.mock("../features/auth/webauthn", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../features/auth/webauthn")>();
  return { ...actual, startPasskeyRegistration: vi.fn() };
});

const startRegistration = vi.mocked(startPasskeyRegistration);

function readResult<T>(data: T): ReadResult<T> {
  return { data, etag: null, notModified: false };
}

function writeResult<T>(data: T): WriteResult<T> {
  return { data, etag: null, replayed: false };
}

function validPreview(overrides: Partial<InvitePreviewResponse> = {}): InvitePreviewResponse {
  return {
    familyName: "林家",
    role: "editor",
    valid: true,
    reason: null,
    expiresAt: "2026-12-31T00:00:00Z",
    inviterName: "林太",
    ...overrides,
  };
}

function joinDataSource(overrides: Partial<DataSource["auth"]> = {}): DataSource {
  return createMemoryDataSource({ auth: overrides });
}

function renderJoin(
  dataSource: DataSource,
  token = "preview-token",
  initialSession?: SessionSnapshot | null,
) {
  // jsdom 默认 onlineManager 可能处于离线：查询会被挂起，页面永远停在 loading。
  onlineManager.setOnline(true);
  const queryClient = createAppQueryClient({ persistence: false });
  const source =
    initialSession === undefined ? undefined : { load: async () => initialSession };
  return render(
    <MemoryRouter initialEntries={[`/join/${token}`]}>
      <QueryClientProvider client={queryClient}>
        <DataSourceProvider dataSource={dataSource}>
          <PlatformProvider kind="iphone">
            <SessionProvider source={source}>
              <Routes>
                <Route path="/join/:token" element={<JoinScreen />} />
              </Routes>
            </SessionProvider>
          </PlatformProvider>
        </DataSourceProvider>
      </QueryClientProvider>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  startRegistration.mockReset();
  startRegistration.mockResolvedValue({ id: "credential" });
  // jsdom 不实现 WebAuthn；显式提供安全上下文与 PublicKeyCredential，模拟 HTTPS 浏览器。
  Object.defineProperty(window, "isSecureContext", { configurable: true, value: true });
  Object.defineProperty(window, "PublicKeyCredential", {
    configurable: true,
    value: class PublicKeyCredential {},
  });
});

afterEach(() => {
  cleanup();
  document.body.innerHTML = "";
  delete (window as { PublicKeyCredential?: unknown }).PublicKeyCredential;
  delete (window as { isSecureContext?: boolean }).isSecureContext;
});

function inviteBegin(overrides: { challengeId?: string; expiresAt?: string } = {}) {
  return {
    challengeId: overrides.challengeId ?? "invite-1",
    bootstrap: false,
    expiresAt: overrides.expiresAt ?? new Date(Date.now() + 5 * 60_000).toISOString(),
    options: { challenge: "INVITE-CHALLENGE" },
  };
}

function fillInviteForm() {
  fireEvent.change(screen.getByLabelText(/你的称呼/), { target: { value: "林太" } });
  fireEvent.change(screen.getByLabelText(/用户名/), { target: { value: "lintai" } });
  fireEvent.change(screen.getByLabelText(/^密码/), { target: { value: "ValidPass-12345" } });
}

describe("邀请预览态", () => {
  it("有效邀请展示家庭/角色/邀请人，并渲染 auth 脚手架的加入表单", async () => {
    const dataSource = joinDataSource({
      previewInvitation: vi.fn(async () => readResult(validPreview())),
    });
    renderJoin(dataSource);

    const preview = await screen.findByTestId("join-invite-preview");
    expect(preview.textContent).toContain("林家");
    expect(preview.textContent).toContain("可编辑物品与空间");
    expect(preview.textContent).toContain("林太");
    expect(screen.getByText("加入家庭")).toBeTruthy();
    expect(document.querySelector('[data-scaffold="auth"]')).toBeTruthy();
    expect(document.querySelector('[data-testid="join-screen"]')).toBeTruthy();
    // 邀请页与登录页共用 auth 布局，但不再共用同一个页面根 testid。
    expect(document.querySelector('[data-testid="onboarding-screen"]')).toBeNull();
  });

  it("过期/用尽/撤销的预览返回对应原因，不渲染加入表单", async () => {
    for (const [reason, copy] of [
      ["expired", "这个邀请已过期，请联系家庭管理员重新生成邀请"],
      ["exhausted", "这个邀请的使用次数已用完"],
      ["revoked", "邀请已被家庭管理员撤销"],
    ] as const) {
      const dataSource = joinDataSource({
        previewInvitation: vi.fn(async () =>
          readResult(validPreview({ valid: false, reason })),
        ),
      });
      const view = renderJoin(dataSource);
      expect(await screen.findByTestId("join-invalid")).toBeTruthy();
      expect(screen.getByText(copy)).toBeTruthy();
      expect(screen.queryByTestId("join-invite-preview")).toBeNull();
      view.unmount();
    }
  });
});

describe("邀请错误态", () => {
  it("410 失效响应展示服务端原因，并给出返回登录与重新邀请的说明", async () => {
    const dataSource = joinDataSource({
      previewInvitation: vi.fn(async () => {
        throw new AppError({
          code: "INVITE_INVALID",
          status: 410,
          title: "这个邀请已过期，请联系家庭管理员重新生成邀请",
        });
      }),
    });
    renderJoin(dataSource);

    expect(await screen.findByTestId("join-invalid")).toBeTruthy();
    expect(screen.getByText("这个邀请已过期，请联系家庭管理员重新生成邀请")).toBeTruthy();
    expect(screen.getByRole("button", { name: "返回登录" })).toBeTruthy();
    expect(screen.getByTestId("join-invalid-hint").textContent).toContain("重新");
    expect(document.querySelector('[data-scaffold="auth"]')).toBeTruthy();
  });

  it("限流响应给出稍后再试文案", async () => {
    const dataSource = joinDataSource({
      previewInvitation: vi.fn(async () => {
        throw new AppError({ code: "RATE_LIMITED", status: 429, title: "请求过于频繁" });
      }),
    });
    renderJoin(dataSource);

    expect(await screen.findByTestId("join-invalid")).toBeTruthy();
    expect(screen.getByText("尝试过于频繁，请稍后再试")).toBeTruthy();
  });
});

describe("已登录无家庭接受邀请", () => {
  it("确认后只发空 body 接受邀请，不再要求密码或注册 Passkey", async () => {
    const session = createSession();
    const acceptInvitation = vi.fn(async () => ({
      data: session,
      etag: null,
      replayed: false,
    }));
    const dataSource = joinDataSource({
      previewInvitation: vi.fn(async () => readResult(validPreview())),
      acceptInvitation,
    });
    renderJoin(dataSource, "preview-token", { ...session, family: null });

    fireEvent.click(await screen.findByRole("button", { name: "加入家庭" }));

    await waitFor(() => expect(acceptInvitation).toHaveBeenCalledTimes(1));
    expect(acceptInvitation).toHaveBeenCalledWith(
      "preview-token",
      {},
      expect.objectContaining({ idempotencyKey: expect.any(String) }),
    );
    // 已登录会话不渲染注册字段。
    expect(screen.queryByLabelText(/你的称呼/)).toBeNull();
    expect(screen.queryByLabelText(/密码（可选）/)).toBeNull();
  });

  it("网络失败后重试：复用同一幂等键，首次已加入时由服务端重放", async () => {
    const session = createSession();
    const acceptInvitation = vi
      .fn()
      .mockRejectedValueOnce(
        new AppError({ code: "NETWORK", status: 0, title: "网络连接失败" }),
      )
      .mockResolvedValueOnce({ data: session, etag: null, replayed: false });
    const dataSource = joinDataSource({
      previewInvitation: vi.fn(async () => readResult(validPreview())),
      acceptInvitation,
    });
    renderJoin(dataSource, "preview-token", { ...session, family: null });

    fireEvent.click(await screen.findByRole("button", { name: "加入家庭" }));
    await waitFor(() => expect(acceptInvitation).toHaveBeenCalledTimes(1));
    fireEvent.click(await screen.findByRole("button", { name: "加入家庭" }));
    await waitFor(() => expect(acceptInvitation).toHaveBeenCalledTimes(2));

    const firstKey = acceptInvitation.mock.calls[0]?.[2]?.idempotencyKey as string | undefined;
    const secondKey = acceptInvitation.mock.calls[1]?.[2]?.idempotencyKey as string | undefined;
    expect(firstKey).toBeTruthy();
    expect(secondKey).toBe(firstKey);
  });
});

describe("受邀注册手势与环境预检", () => {
  it("页面就绪预取注册挑战，提交时在手势内启动认证器并以同一 challengeId 接受邀请", async () => {
    const session = createSession();
    const beginRegistration = vi.fn(async () => writeResult(inviteBegin()));
    const acceptInvitation = vi.fn(async () => ({
      data: session,
      etag: null,
      replayed: false,
    }));
    const dataSource = joinDataSource({
      previewInvitation: vi.fn(async () => readResult(validPreview())),
      beginRegistration,
      acceptInvitation,
    });
    renderJoin(dataSource);

    await screen.findByTestId("join-invite-preview");
    await waitFor(() => expect(beginRegistration).toHaveBeenCalledTimes(1));
    fillInviteForm();
    fireEvent.click(screen.getByRole("button", { name: /注册 Face ID 并加入/ }));

    // 认证器在点击处理器内同步启动，不等 begin。
    expect(startRegistration).toHaveBeenCalledWith({ challenge: "INVITE-CHALLENGE" });
    await waitFor(() => expect(acceptInvitation).toHaveBeenCalledTimes(1));
    const acceptCall = (acceptInvitation.mock.calls as unknown[][])[0];
    expect(acceptCall?.[1]).toEqual(
      expect.objectContaining({
        challengeId: "invite-1",
        credential: { id: "credential" },
        displayName: "林太",
        loginId: "lintai",
      }),
    );
    expect(beginRegistration).toHaveBeenCalledTimes(1);
  });

  it("预取挑战已过期：提交不自动 begin，提示重新发起", async () => {
    const beginRegistration = vi.fn(async () =>
      writeResult(inviteBegin({ expiresAt: new Date(Date.now() - 1_000).toISOString() })),
    );
    const acceptInvitation = vi.fn();
    const dataSource = joinDataSource({
      previewInvitation: vi.fn(async () => readResult(validPreview())),
      beginRegistration,
      acceptInvitation,
    });
    renderJoin(dataSource);

    await screen.findByTestId("join-invite-preview");
    await waitFor(() => expect(beginRegistration).toHaveBeenCalledTimes(1));
    fillInviteForm();
    fireEvent.click(screen.getByRole("button", { name: /注册 Face ID 并加入/ }));

    expect(
      await screen.findByText("验证已失效，请点击「重新发起验证」后再试"),
    ).toBeTruthy();
    expect(startRegistration).not.toHaveBeenCalled();
    expect(acceptInvitation).not.toHaveBeenCalled();
    expect(beginRegistration).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId("join-retry-challenge")).toBeTruthy();
  });

  it("缺少 PublicKeyCredential：不渲染注册表单，给出可操作说明", async () => {
    delete (window as { PublicKeyCredential?: unknown }).PublicKeyCredential;
    const dataSource = joinDataSource({
      previewInvitation: vi.fn(async () => readResult(validPreview())),
    });
    renderJoin(dataSource);

    expect(await screen.findByText("当前设备无法注册 Face ID")).toBeTruthy();
    expect(screen.getByText(/请用支持 Passkey 的浏览器、通过正式网址/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /注册 Face ID 并加入/ })).toBeNull();
  });
});
