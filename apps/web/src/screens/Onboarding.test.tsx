// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClientProvider } from "@tanstack/react-query";
import type { FamilyResponse } from "@guiwei/shared";

import { createAppQueryClient } from "../data/query/query-client";
import { createMemoryDataSource, createSessionFixture } from "../data/datasource/memory-datasource";
import { DataSourceProvider } from "../data/datasource/context";
import type { DataSource } from "../data/datasource/types";
import type { ReadResult, WriteResult } from "../data/http/types";
import { AppError } from "../data/http/app-error";
import { PlatformProvider } from "../platform/PlatformContext";
import { SessionProvider } from "../app/providers/SessionProvider";
import type { SessionSnapshot } from "../features/session/model";
import {
  PasskeyVerificationError,
  describePasskeyFailure,
  startPasskeyAuthentication,
  startPasskeyRegistration,
} from "../features/auth/webauthn";
import { OnboardingScreen } from "./Onboarding";

vi.mock("../features/auth/webauthn", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../features/auth/webauthn")>();
  return {
    ...actual,
    startPasskeyRegistration: vi.fn(),
    startPasskeyAuthentication: vi.fn(),
  };
});

const startRegistration = vi.mocked(startPasskeyRegistration);
const startAuthentication = vi.mocked(startPasskeyAuthentication);
const SESSION = createSessionFixture();

function writeResult<T>(data: T): WriteResult<T> {
  return { data, etag: null, replayed: false };
}

function readResult<T>(data: T): ReadResult<T> {
  return { data, etag: null, notModified: false };
}

function beginResponse(challengeId = "challenge-1") {
  return {
    challengeId,
    bootstrap: true,
    expiresAt: new Date(Date.now() + 5 * 60_000).toISOString(),
    options: { challenge: "AAECAwQ" },
  };
}

function bootstrapDataSource(
  overrides: {
    auth?: Partial<DataSource["auth"]>;
    family?: Partial<DataSource["family"]>;
  } = {},
): DataSource {
  return createMemoryDataSource({
    auth: {
      beginRegistration: vi.fn(async () => writeResult(beginResponse())),
      finishRegistration: vi.fn(async () => writeResult(SESSION)),
      getSession: vi.fn(async () => readResult(SESSION)),
      ...overrides.auth,
    },
    family: {
      create: vi.fn(async () => writeResult({} as FamilyResponse)),
      ...overrides.family,
    },
  });
}

function renderOnboarding(
  dataSource: DataSource,
  initialSession?: SessionSnapshot | null,
) {
  const queryClient = createAppQueryClient({ persistence: false });
  const source =
    initialSession === undefined
      ? undefined
      : { load: async () => initialSession };
  return render(
    <MemoryRouter initialEntries={["/onboarding"]}>
      <QueryClientProvider client={queryClient}>
        <DataSourceProvider dataSource={dataSource}>
          <PlatformProvider kind="iphone">
            <SessionProvider source={source}>
              <OnboardingScreen />
            </SessionProvider>
          </PlatformProvider>
        </DataSourceProvider>
      </QueryClientProvider>
    </MemoryRouter>,
  );
}

/** 半注册用户：已登录但 family=null。 */
function withoutFamilySession(): SessionSnapshot {
  return { ...SESSION, family: null };
}

async function fillAndSubmitBootstrapForm() {
  fireEvent.change(screen.getByLabelText(/家庭名/), { target: { value: "林家的小窝" } });
  fireEvent.change(screen.getByLabelText(/你的称呼/), { target: { value: "林太" } });
  fireEvent.change(screen.getByLabelText(/用户名/), { target: { value: "lintai" } });
  fireEvent.change(screen.getByLabelText(/^密码/), { target: { value: "ValidPass-12345" } });
  fireEvent.change(screen.getByLabelText(/确认密码/), { target: { value: "ValidPass-12345" } });
  fireEvent.click(screen.getByRole("button", { name: /创建家庭并注册 Face ID/ }));
}

beforeEach(() => {
  startRegistration.mockReset();
  startRegistration.mockResolvedValue({ id: "credential" });
  startAuthentication.mockReset();
  startAuthentication.mockResolvedValue({ id: "assertion" });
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

describe("首次部署探测（welcome）", () => {
  it("bootstrap=true 只显示创建入口，不引导用户做无凭据的 Face ID 登录", async () => {
    renderOnboarding(bootstrapDataSource());
    expect(await screen.findByText("创建首个家庭（注册 Face ID）")).toBeTruthy();
    expect(screen.queryByText("使用本设备的 Passkey 登录")).toBeNull();
    expect(screen.queryByLabelText("用户名")).toBeNull();
    expect(screen.queryByText(/第一次使用？创建首个家庭/)).toBeNull();
  });

  it("bootstrap=false 首屏直接显示密码登录与小链接入口", async () => {
    const beginRegistration = vi.fn(async () =>
      Promise.reject(
        new AppError({ code: "BOOTSTRAP_CLOSED", status: 403, title: "实例已初始化" }),
      ),
    );
    renderOnboarding(bootstrapDataSource({ auth: { beginRegistration } }));

    // 紧凑登录页：品牌 + 标题/副标题 + 首屏可见的用户名/密码与登录按钮。
    expect(await screen.findByText("登录归位")).toBeTruthy();
    expect(screen.getByText("输入用户名和密码")).toBeTruthy();
    expect(await screen.findByLabelText("用户名")).toBeTruthy();
    expect(screen.getByLabelText("密码")).toBeTruthy();
    expect(screen.getByTestId("auth-submit")).toBeTruthy();
    // 兼容既有登录流程锚点：密码表单本身就是首屏入口（不再是折叠后的展开动作）。
    expect(screen.getByTestId("onboarding-password-entry")).toBeTruthy();

    // 次要入口收成小链接，保留稳定锚点。
    expect(await screen.findByTestId("onboarding-passkey")).toBeTruthy();
    expect(screen.getByTestId("onboarding-pair-entry").textContent).toContain("手机扫码登录");
    expect(screen.getByTestId("onboarding-recovery-entry").textContent).toContain("恢复码");
    expect(screen.getByTestId("onboarding-invite-entry")).toBeTruthy();

    // 不再有营销舞台/折叠密码入口/重复的分隔说明。
    expect(screen.queryByText("改用用户名和密码登录")).toBeNull();
    expect(screen.queryByText("或使用手机扫码登录")).toBeNull();
    expect(screen.queryByText(/第一次使用？创建首个家庭/)).toBeNull();
  });

  it("探测失败时保留手动创建入口", async () => {
    const beginRegistration = vi.fn(async () =>
      Promise.reject(new AppError({ code: "INTERNAL", status: 500, title: "服务异常" })),
    );
    renderOnboarding(bootstrapDataSource({ auth: { beginRegistration } }));

    expect(await screen.findByText("使用本设备的 Passkey 登录")).toBeTruthy();
    expect(screen.getByText("第一次使用？创建首个家庭")).toBeTruthy();
  });
});

describe("首次部署注册提交", () => {
  it("复用预取挑战：提交时不再 begin，并用同一 challengeId finish", async () => {
    const beginRegistration = vi.fn(async () => writeResult(beginResponse("prefetch-1")));
    const finishRegistration = vi.fn(async () => writeResult(SESSION));
    renderOnboarding(
      bootstrapDataSource({ auth: { beginRegistration, finishRegistration } }),
    );

    fireEvent.click(await screen.findByText("创建首个家庭（注册 Face ID）"));
    await fillAndSubmitBootstrapForm();

    await waitFor(() => expect(finishRegistration).toHaveBeenCalledTimes(1));
    expect(beginRegistration).toHaveBeenCalledTimes(1);
    expect(startRegistration).toHaveBeenCalledWith({ challenge: "AAECAwQ" });
    expect(finishRegistration).toHaveBeenCalledWith(
      expect.objectContaining({
        challengeId: "prefetch-1",
        credential: { id: "credential" },
        displayName: "林太",
        loginId: "lintai",
      }),
    );
  });

  it("预取挑战已过期：提交前重新 begin，且不显示过期错误", async () => {
    const beginRegistration = vi
      .fn()
      .mockResolvedValueOnce(
        writeResult({
          ...beginResponse("stale"),
          expiresAt: new Date(Date.now() + 10_000).toISOString(),
        }),
      )
      .mockResolvedValueOnce(writeResult(beginResponse("fresh")));
    const finishRegistration = vi.fn(async () => writeResult(SESSION));
    renderOnboarding(
      bootstrapDataSource({ auth: { beginRegistration, finishRegistration } }),
    );

    fireEvent.click(await screen.findByText("创建首个家庭（注册 Face ID）"));
    await fillAndSubmitBootstrapForm();

    await waitFor(() => expect(finishRegistration).toHaveBeenCalledTimes(1));
    expect(beginRegistration).toHaveBeenCalledTimes(2);
    expect(startRegistration).toHaveBeenCalledTimes(1);
    expect(finishRegistration).toHaveBeenCalledWith(
      expect.objectContaining({ challengeId: "fresh" }),
    );
    expect(screen.queryByText(/验证已过期/)).toBeNull();
  });

  it("finish 返回 AUTH_CHALLENGE_INVALID 时自动重新发起一次", async () => {
    const beginRegistration = vi
      .fn()
      .mockResolvedValueOnce(writeResult(beginResponse("first")))
      .mockResolvedValueOnce(writeResult(beginResponse("second")));
    const finishRegistration = vi
      .fn()
      .mockRejectedValueOnce(
        new AppError({ code: "AUTH_CHALLENGE_INVALID", status: 401, title: "挑战失效" }),
      )
      .mockResolvedValueOnce(writeResult(SESSION));
    renderOnboarding(
      bootstrapDataSource({ auth: { beginRegistration, finishRegistration } }),
    );

    fireEvent.click(await screen.findByText("创建首个家庭（注册 Face ID）"));
    await fillAndSubmitBootstrapForm();

    await waitFor(() => expect(finishRegistration).toHaveBeenCalledTimes(2));
    expect(beginRegistration).toHaveBeenCalledTimes(2);
    expect(startRegistration).toHaveBeenCalledTimes(2);
    expect(finishRegistration).toHaveBeenLastCalledWith(
      expect.objectContaining({ challengeId: "second" }),
    );
  });

  it("重试后仍失效：展示已重新发起的说明，并带错误码与请求 ID", async () => {
    const beginRegistration = vi.fn(async () => writeResult(beginResponse()));
    const finishRegistration = vi.fn(async () =>
      Promise.reject(
        new AppError({
          code: "AUTH_CHALLENGE_INVALID",
          status: 401,
          title: "挑战失效",
          requestId: "req_abc123",
        }),
      ),
    );
    renderOnboarding(
      bootstrapDataSource({ auth: { beginRegistration, finishRegistration } }),
    );

    fireEvent.click(await screen.findByText("创建首个家庭（注册 Face ID）"));
    await fillAndSubmitBootstrapForm();

    expect(
      await screen.findByText("验证已失效，已自动重新发起一次但仍然失败；请手动重试或返回登录"),
    ).toBeTruthy();
    expect(screen.getByText(/AUTH_CHALLENGE_INVALID/)).toBeTruthy();
    expect(screen.getByText(/req_abc123/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "复制" })).toBeTruthy();
    // 失败后不自动 re-begin：只保留显式「重新发起验证」按钮。
    expect(screen.getByRole("button", { name: "重新发起验证" })).toBeTruthy();
    // 预取一次 + 自动重试一次；finish 恰好两次，证明只重试一次。
    expect(finishRegistration).toHaveBeenCalledTimes(2);
    expect(beginRegistration).toHaveBeenCalledTimes(2);
  });

  it("finish 成功但建房失败：保持已登录、进入创建/加入家庭分支，重试只建房且复用幂等键", async () => {
    const finishRegistration = vi.fn(async () => writeResult(withoutFamilySession()));
    const create = vi
      .fn()
      .mockRejectedValueOnce(new AppError({ code: "INTERNAL", status: 500, title: "服务异常" }))
      .mockResolvedValueOnce(writeResult({} as FamilyResponse));
    const getSession = vi.fn(async () => readResult(SESSION));
    renderOnboarding(
      bootstrapDataSource({
        auth: { finishRegistration, getSession },
        family: { create },
      }),
    );

    fireEvent.click(await screen.findByText("创建首个家庭（注册 Face ID）"));
    await fillAndSubmitBootstrapForm();

    expect(
      await screen.findByText("账号已创建，但家庭还没建好。请重试创建家庭，或用邀请链接加入家庭。"),
    ).toBeTruthy();
    expect(screen.getByText("创建或加入家庭")).toBeTruthy();
    // 家庭名沿用失败时的草稿；没有重新注册入口。
    expect(screen.getByLabelText(/家庭名/)).toHaveProperty("value", "林家的小窝");
    expect(screen.queryByText("创建首个家庭（注册 Face ID）")).toBeNull();
    expect(create).toHaveBeenCalledTimes(1);
    const firstKey = create.mock.calls[0]?.[1]?.idempotencyKey as string | undefined;
    expect(firstKey).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: /^创建家庭$/ }));

    await waitFor(() => expect(create).toHaveBeenCalledTimes(2));
    const secondKey = create.mock.calls[1]?.[1]?.idempotencyKey as string | undefined;
    expect(secondKey).toBe(firstKey);
    // 不重新 begin/注册：finish 只有第一次的半注册提交。
    expect(finishRegistration).toHaveBeenCalledTimes(1);
    expect(getSession).toHaveBeenCalledTimes(1);
  });
  it("用户取消认证器：展示可重试/改用密码的文案，不误报为服务端过期", async () => {
    startRegistration.mockRejectedValue(
      new PasskeyVerificationError(
        describePasskeyFailure(new DOMException("cancel", "NotAllowedError")),
      ),
    );
    const finishRegistration = vi.fn(async () => writeResult(SESSION));
    renderOnboarding(bootstrapDataSource({ auth: { finishRegistration } }));

    fireEvent.click(await screen.findByText("创建首个家庭（注册 Face ID）"));
    await fillAndSubmitBootstrapForm();

    expect(
      await screen.findByText("已取消或此设备不支持 Face ID，请重试或改用密码"),
    ).toBeTruthy();
    expect(finishRegistration).not.toHaveBeenCalled();
  });
});

describe("已登录无家庭入口", () => {
  it("直接访问 onboarding：提供创建家庭与接受邀请，不再展示注册/密码分支", async () => {
    renderOnboarding(bootstrapDataSource(), withoutFamilySession());

    expect(await screen.findByText("创建或加入家庭")).toBeTruthy();
    expect(screen.getByRole("button", { name: /^创建家庭$/ })).toBeTruthy();
    expect(screen.getByText("使用邀请链接加入家庭")).toBeTruthy();
    expect(screen.queryByText("创建首个家庭（注册 Face ID）")).toBeNull();
    expect(screen.queryByText("使用本设备的 Passkey 登录")).toBeNull();
    expect(screen.queryByLabelText("用户名")).toBeNull();
  });

  it("实例已初始化（BOOTSTRAP_CLOSED）：只保留邀请入口，不引导再建家庭", async () => {
    const beginRegistration = vi.fn(async () =>
      Promise.reject(
        new AppError({ code: "BOOTSTRAP_CLOSED", status: 403, title: "实例已初始化" }),
      ),
    );
    renderOnboarding(
      bootstrapDataSource({ auth: { beginRegistration } }),
      withoutFamilySession(),
    );

    expect(
      await screen.findByText("这个家庭空间已初始化。请让家庭管理员发送邀请，再用下方入口加入。"),
    ).toBeTruthy();
    expect(screen.getByText("使用邀请链接加入家庭")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^创建家庭$/ })).toBeNull();
  });

});

describe("Passkey 登录手势与环境预检", () => {
  function loginBegin(overrides: { challengeId?: string; expiresAt?: string } = {}) {
    return {
      challengeId: overrides.challengeId ?? "login-1",
      expiresAt: overrides.expiresAt ?? new Date(Date.now() + 5 * 60_000).toISOString(),
      options: { challenge: "LOGIN-CHALLENGE" },
    };
  }

  function loginDataSource(
    overrides: {
      beginPasskeyLogin?: DataSource["auth"]["beginPasskeyLogin"];
      finishPasskeyLogin?: DataSource["auth"]["finishPasskeyLogin"];
    } = {},
  ) {
    const beginRegistration = vi.fn(async () =>
      Promise.reject(
        new AppError({ code: "BOOTSTRAP_CLOSED", status: 403, title: "实例已初始化" }),
      ),
    );
    return bootstrapDataSource({
      auth: {
        beginRegistration,
        beginPasskeyLogin: overrides.beginPasskeyLogin ?? vi.fn(async () => writeResult(loginBegin())),
        finishPasskeyLogin: overrides.finishPasskeyLogin ?? vi.fn(async () => writeResult(SESSION)),
      },
    });
  }

  it("页面就绪预取登录挑战，点击时同步启动认证器并以同一 challengeId finish", async () => {
    const beginPasskeyLogin = vi.fn(async () => writeResult(loginBegin()));
    const finishPasskeyLogin = vi.fn(async () => writeResult(SESSION));
    renderOnboarding(loginDataSource({ beginPasskeyLogin, finishPasskeyLogin }));

    await screen.findByText("使用本设备的 Passkey 登录");
    await waitFor(() => expect(beginPasskeyLogin).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByText("使用本设备的 Passkey 登录"));

    expect(startAuthentication).toHaveBeenCalledWith({ challenge: "LOGIN-CHALLENGE" });
    await waitFor(() =>
      expect(finishPasskeyLogin).toHaveBeenCalledWith(
        expect.objectContaining({ challengeId: "login-1", credential: { id: "assertion" } }),
      ),
    );
    // 点击内不再发 begin：证明认证器调用没有等待网络。
    expect(beginPasskeyLogin).toHaveBeenCalledTimes(1);
  });

  it("预取挑战已过期：点击不自动 begin，提示用户重新发起验证", async () => {
    const beginPasskeyLogin = vi.fn(async () =>
      writeResult(loginBegin({ expiresAt: new Date(Date.now() - 1_000).toISOString() })),
    );
    const finishPasskeyLogin = vi.fn(async () => writeResult(SESSION));
    renderOnboarding(loginDataSource({ beginPasskeyLogin, finishPasskeyLogin }));

    await screen.findByText("使用本设备的 Passkey 登录");
    await waitFor(() => expect(beginPasskeyLogin).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByText("使用本设备的 Passkey 登录"));

    expect(
      await screen.findByText("验证已失效，请点击「重新发起验证」后再试"),
    ).toBeTruthy();
    expect(startAuthentication).not.toHaveBeenCalled();
    expect(finishPasskeyLogin).not.toHaveBeenCalled();
    expect(beginPasskeyLogin).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId("onboarding-retry-challenge")).toBeTruthy();
  });

  it("缺少 PublicKeyCredential：展示可操作文案且不进入登录流程", async () => {
    delete (window as { PublicKeyCredential?: unknown }).PublicKeyCredential;
    const beginPasskeyLogin = vi.fn(async () => writeResult(loginBegin()));
    renderOnboarding(loginDataSource({ beginPasskeyLogin }));

    expect(await screen.findByTestId("onboarding-passkey-unavailable")).toBeTruthy();
    expect(screen.getByTestId("onboarding-passkey-unavailable").textContent).toContain(
      "不支持 Passkey",
    );
    expect(screen.queryByTestId("onboarding-passkey")).toBeNull();
    expect(screen.getByLabelText("用户名")).toBeTruthy();
    expect(screen.getByLabelText("密码")).toBeTruthy();
    expect(beginPasskeyLogin).not.toHaveBeenCalled();
  });
});
