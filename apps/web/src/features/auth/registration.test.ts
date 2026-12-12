import { describe, expect, it, vi } from "vitest";
import type { RegisterBeginResponse, SessionResponse } from "@guiwei/shared";

import { AppError } from "../../data/http/app-error";
import { createSessionFixture } from "../../data/datasource/memory-datasource";
import {
  BootstrapFamilyStepError,
  createFirstFamily,
  isBootstrapFamilyStepError,
  runBootstrapRegistration,
  type BootstrapRegistrationDeps,
} from "./registration";
import type { AuthChallenge } from "./challenge";
import { PasskeyVerificationError, describePasskeyFailure } from "./webauthn";

const NOW = Date.now();

function begin(challengeId = "challenge-1"): RegisterBeginResponse {
  return {
    challengeId,
    bootstrap: true,
    expiresAt: new Date(Date.now() + 5 * 60_000).toISOString(),
    options: { challenge: "AAECAwQ" },
  };
}

function challenge(challengeId = "challenge-1", fetchedAt = NOW): AuthChallenge {
  return {
    challengeId,
    options: { challenge: "AAECAwQ" },
    expiresAt: new Date(fetchedAt + 5 * 60_000).toISOString(),
    fetchedAt,
  };
}

const SESSION = createSessionFixture();

function createDeps(overrides: Partial<BootstrapRegistrationDeps> = {}): BootstrapRegistrationDeps {
  return {
    beginRegistration: vi.fn(async () => begin()),
    finishRegistration: vi.fn(async () => SESSION),
    createCredential: vi.fn(async () => ({ id: "credential" })),
    createFamily: vi.fn(async () => undefined),
    refreshSession: vi.fn(async () => SESSION),
    ...overrides,
  };
}

const DRAFT = {
  familyName: "林家的小窝",
  displayName: " 林太 ",
  loginId: "lintai",
  password: "ValidPass-12345",
};

describe("首次部署注册编排", () => {
  it("复用预取挑战与手势内启动的凭据，不再重复 begin", async () => {
    const deps = createDeps();
    const credential = Promise.resolve({ id: "prefetched" });
    const result = await runBootstrapRegistration(deps, {
      draft: DRAFT,
      prefetched: { challenge: challenge(), credential },
    });

    expect(deps.beginRegistration).not.toHaveBeenCalled();
    expect(deps.createCredential).not.toHaveBeenCalled();
    expect(deps.finishRegistration).toHaveBeenCalledWith({
      challengeId: "challenge-1",
      credential: { id: "prefetched" },
      displayName: "林太",
      loginId: "lintai",
      password: "ValidPass-12345",
    });
    expect(result.session).toBe(SESSION);
    expect(result.retriedChallenge).toBe(false);
  });

  it("无预取挑战时按需 begin 并同步启动认证器", async () => {
    const deps = createDeps({ beginRegistration: vi.fn(async () => begin("challenge-new")) });
    await runBootstrapRegistration(deps, { draft: DRAFT, prefetched: null });

    expect(deps.beginRegistration).toHaveBeenCalledWith("林太", "lintai");
    expect(deps.createCredential).toHaveBeenCalledWith({ challenge: "AAECAwQ" });
    expect(deps.finishRegistration).toHaveBeenCalledWith(
      expect.objectContaining({ challengeId: "challenge-new" }),
    );
  });

  it("finish 返回 AUTH_CHALLENGE_INVALID 时自动重新 begin + 重新注册，只重试一次", async () => {
    const deps = createDeps({
      beginRegistration: vi
        .fn()
        .mockResolvedValueOnce(begin("challenge-1"))
        .mockResolvedValueOnce(begin("challenge-2")),
      finishRegistration: vi
        .fn()
        .mockRejectedValueOnce(
          new AppError({ code: "AUTH_CHALLENGE_INVALID", status: 401, title: "挑战失效" }),
        )
        .mockResolvedValueOnce(SESSION),
    });

    const result = await runBootstrapRegistration(deps, { draft: DRAFT });

    expect(deps.beginRegistration).toHaveBeenCalledTimes(2);
    expect(deps.createCredential).toHaveBeenCalledTimes(2);
    expect(deps.finishRegistration).toHaveBeenCalledTimes(2);
    expect(result.retriedChallenge).toBe(true);
    expect(deps.finishRegistration).toHaveBeenLastCalledWith(
      expect.objectContaining({ challengeId: "challenge-2" }),
    );
  });

  it("重试后仍失效时抛错，不会无限重试", async () => {
    const invalid = () =>
      new AppError({ code: "AUTH_CHALLENGE_INVALID", status: 401, title: "挑战失效" });
    const deps = createDeps({
      finishRegistration: vi.fn(async () => Promise.reject(invalid())),
    });

    await expect(runBootstrapRegistration(deps, { draft: DRAFT })).rejects.toMatchObject({
      code: "AUTH_CHALLENGE_INVALID",
    });
    expect(deps.finishRegistration).toHaveBeenCalledTimes(2);
  });

  it("确定性校验失败（verify_failed）不自动重试", async () => {
    const deps = createDeps({
      finishRegistration: vi.fn(async () =>
        Promise.reject(
          new AppError({
            code: "AUTH_CHALLENGE_INVALID",
            status: 401,
            title: "挑战失效",
            challengeState: "verify_failed",
          }),
        ),
      ),
    });

    await expect(runBootstrapRegistration(deps, { draft: DRAFT })).rejects.toMatchObject({
      code: "AUTH_CHALLENGE_INVALID",
    });
    expect(deps.beginRegistration).toHaveBeenCalledTimes(1);
    expect(deps.finishRegistration).toHaveBeenCalledTimes(1);
  });

  it("页面连续失败达到上限后传 allowAutoRetry=false：不再自动重新 begin", async () => {
    const deps = createDeps({
      finishRegistration: vi.fn(async () =>
        Promise.reject(
          new AppError({
            code: "AUTH_CHALLENGE_INVALID",
            status: 401,
            title: "挑战失效",
            challengeState: "expired",
          }),
        ),
      ),
    });

    await expect(
      runBootstrapRegistration(deps, { draft: DRAFT, allowAutoRetry: false }),
    ).rejects.toMatchObject({ code: "AUTH_CHALLENGE_INVALID" });
    expect(deps.beginRegistration).toHaveBeenCalledTimes(1);
    expect(deps.finishRegistration).toHaveBeenCalledTimes(1);
  });

  it("自动重新发起前回调 onRetryChallenge，页面可区分「已重新发起仍失败」", async () => {
    const onRetryChallenge = vi.fn();
    const deps = createDeps({
      finishRegistration: vi
        .fn()
        .mockRejectedValueOnce(
          new AppError({
            code: "AUTH_CHALLENGE_INVALID",
            status: 401,
            title: "挑战失效",
            challengeState: "expired",
          }),
        )
        .mockResolvedValueOnce(SESSION),
    });

    const result = await runBootstrapRegistration(deps, {
      draft: DRAFT,
      onRetryChallenge,
    });

    expect(onRetryChallenge).toHaveBeenCalledTimes(1);
    expect(result.retriedChallenge).toBe(true);
  });

  it("用户取消认证器不重试", async () => {
    const deps = createDeps({
      createCredential: vi.fn(async () => {
        throw new PasskeyVerificationError(
          describePasskeyFailure(new DOMException("cancel", "NotAllowedError")),
        );
      }),
    });

    await expect(runBootstrapRegistration(deps, { draft: DRAFT })).rejects.toBeInstanceOf(
      PasskeyVerificationError,
    );
    expect(deps.finishRegistration).not.toHaveBeenCalled();
    expect(deps.beginRegistration).toHaveBeenCalledTimes(1);
  });

  it("注册成功后创建首个家庭并重取会话", async () => {
    const withoutFamily: SessionResponse = { ...SESSION, family: null };
    const refreshed: SessionResponse = { ...SESSION, family: { ...SESSION.family!, role: "owner" } };
    const deps = createDeps({
      finishRegistration: vi.fn(async () => withoutFamily),
      refreshSession: vi.fn(async () => refreshed),
    });

    const result = await runBootstrapRegistration(deps, { draft: DRAFT });
    expect(deps.createFamily).toHaveBeenCalledWith("林家的小窝", undefined);
    expect(result.session).toBe(refreshed);
  });

  it("建房失败不重放注册（凭据已注册），并把会话/恢复码/幂等键留给恢复入口", async () => {
    const withoutFamily: SessionResponse = {
      ...SESSION,
      family: null,
      recoveryCodes: ["CODE-1", "CODE-2"],
    };
    const applySession = vi.fn();
    const deps = createDeps({
      finishRegistration: vi.fn(async () => withoutFamily),
      createFamily: vi.fn(async () => {
        throw new Error("网络连接失败");
      }),
    });

    const failure = await runBootstrapRegistration(deps, {
      draft: DRAFT,
      familyIdempotencyKey: "FAMILY_KEY_0000000001",
      onSessionEstablished: applySession,
    }).catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(BootstrapFamilyStepError);
    expect(isBootstrapFamilyStepError(failure)).toBe(true);
    const stepError = failure as BootstrapFamilyStepError;
    expect(stepError.familyName).toBe("林家的小窝");
    expect(stepError.idempotencyKey).toBe("FAMILY_KEY_0000000001");
    expect(stepError.recoveryCodes).toEqual(["CODE-1", "CODE-2"]);
    expect(stepError.cause).toBeInstanceOf(Error);
    // finish 成功即注入会话，失败发生在建房步骤；不得重新 begin/注册。
    expect(applySession).toHaveBeenCalledTimes(1);
    expect(applySession).toHaveBeenCalledWith(withoutFamily);
    expect(deps.beginRegistration).toHaveBeenCalledTimes(1);
    expect(deps.finishRegistration).toHaveBeenCalledTimes(1);
    expect(deps.createFamily).toHaveBeenCalledWith("林家的小窝", "FAMILY_KEY_0000000001");
  });

  it("家庭已存在（重试首次请求已提交）：按成功刷新会话，不抛 409", async () => {
    const withoutFamily: SessionResponse = { ...SESSION, family: null };
    const refreshed: SessionResponse = { ...SESSION, family: { ...SESSION.family!, role: "owner" } };
    const deps = createDeps({
      finishRegistration: vi.fn(async () => withoutFamily),
      createFamily: vi.fn(async () => {
        throw new AppError({ code: "FAMILY_EXISTS", status: 409, title: "已是家庭成员" });
      }),
      refreshSession: vi.fn(async () => refreshed),
    });

    const result = await runBootstrapRegistration(deps, { draft: DRAFT });
    expect(result.session).toBe(refreshed);
  });

  it("createFirstFamily 同键重试：FAMILY_EXISTS 视为已建好并刷新会话", async () => {
    const refreshed: SessionResponse = {
      ...SESSION,
      family: { ...SESSION.family!, role: "owner" },
    };
    const createFamily = vi.fn(async () => {
      throw new AppError({ code: "FAMILY_EXISTS", status: 409, title: "已是家庭成员" });
    });
    const session = await createFirstFamily(
      { createFamily, refreshSession: vi.fn(async () => refreshed) },
      { familyName: " 林家的小窝 ", idempotencyKey: "FAMILY_KEY_0000000001" },
    );

    expect(createFamily).toHaveBeenCalledWith("林家的小窝", "FAMILY_KEY_0000000001");
    expect(session).toBe(refreshed);
  });

  it("createFirstFamily 其它错误原样抛出，不伪造成功", async () => {
    const conflict = new AppError({
      code: "IDEMPOTENCY_KEY_REUSED",
      status: 409,
      title: "同一幂等键提交了不同请求体",
    });
    await expect(
      createFirstFamily(
        {
          createFamily: vi.fn(async () => {
            throw conflict;
          }),
          refreshSession: vi.fn(async () => SESSION),
        },
        { familyName: "林家的小窝" },
      ),
    ).rejects.toBe(conflict);
  });
});
