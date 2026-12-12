import { describe, expect, it } from "vitest";

import { AppError } from "../../data/http/app-error";
import { describeRegistrationFailure, isRetryableChallengeError } from "./bootstrap";
import {
  CHALLENGE_REUSE_WINDOW_MS,
  isAuthChallengeReusable,
  toAuthChallenge,
} from "./challenge";
import { PasskeyVerificationError, describePasskeyFailure } from "./webauthn";

const NOW = Date.parse("2026-11-10T00:00:00.000Z");

function beginResponse(overrides: Partial<{ expiresAt: string }> = {}) {
  return {
    challengeId: "0f8fad5b-d9cb-469f-a165-70867728950e",
    options: { challenge: "AAECAwQ" },
    bootstrap: true,
    expiresAt: overrides.expiresAt ?? new Date(NOW + 5 * 60_000).toISOString(),
  };
}

describe("首次部署预取挑战", () => {
  it("新鲜挑战可复用，并保留服务端过期时间", () => {
    const challenge = toAuthChallenge(beginResponse(), NOW);
    expect(challenge.challengeId).toBe("0f8fad5b-d9cb-469f-a165-70867728950e");
    expect(challenge.options).toEqual({ challenge: "AAECAwQ" });
    expect(isAuthChallengeReusable(challenge, NOW + 60_000)).toBe(true);
  });

  it("表单停留超过 4 分钟后丢弃预取挑战，提交前重新 begin", () => {
    const challenge = toAuthChallenge(beginResponse(), NOW);
    expect(
      isAuthChallengeReusable(challenge, NOW + CHALLENGE_REUSE_WINDOW_MS + 1),
    ).toBe(false);
  });

  it("临近服务端过期或时间非法时不可复用", () => {
    const nearExpiry = toAuthChallenge(
      beginResponse({ expiresAt: new Date(NOW + 20_000).toISOString() }),
      NOW,
    );
    expect(isAuthChallengeReusable(nearExpiry, NOW)).toBe(false);
    const invalid = toAuthChallenge(beginResponse({ expiresAt: "not-a-date" }), NOW);
    expect(isAuthChallengeReusable(invalid, NOW)).toBe(false);
    expect(isAuthChallengeReusable(null, NOW)).toBe(false);
  });
});

describe("首次部署失败文案", () => {
  it("可重试挑战失败：区分首次失败、已自动重新发起仍失败与多次失败", () => {
    const base = {
      code: "AUTH_CHALLENGE_INVALID",
      status: 401,
      title: "挑战无效",
      requestId: "req_abc123",
      challengeState: "expired" as const,
    };
    const first = describeRegistrationFailure(new AppError(base));
    expect(first.message).toBe("验证已失效，请手动重试");
    expect(first.code).toBe("AUTH_CHALLENGE_INVALID");
    expect(first.requestId).toBe("req_abc123");

    const retried = describeRegistrationFailure(new AppError(base), {
      autoRetried: true,
      failures: 1,
    });
    expect(retried.message).toContain("已自动重新发起一次");
    expect(retried.message).toContain("仍然失败");

    const repeated = describeRegistrationFailure(new AppError(base), { failures: 2 });
    expect(repeated.message).toContain("已多次重新发起");
    expect(repeated.message).toContain("联系管理员");
  });

  it("确定性失败不再自动重试：参数不匹配与凭证重复有独立出口文案", () => {
    const verifyFailed = new AppError({
      code: "AUTH_CHALLENGE_INVALID",
      status: 401,
      title: "挑战无效",
      challengeState: "verify_failed",
    });
    expect(isRetryableChallengeError(verifyFailed)).toBe(false);
    expect(describeRegistrationFailure(verifyFailed, { autoRetried: true, failures: 1 }).message).toBe(
      "验证没有通过，请复制问题编号联系管理员",
    );

    const duplicate = new AppError({
      code: "AUTH_CHALLENGE_INVALID",
      status: 401,
      title: "挑战无效",
      challengeState: "credential_duplicate",
    });
    expect(isRetryableChallengeError(duplicate)).toBe(false);
    expect(describeRegistrationFailure(duplicate).message).toContain("已注册过 Face ID");
  });

  it("旧服务端未返回 challengeState 时按可重试处理，由页面失败上限兜底", () => {
    const legacy = new AppError({
      code: "AUTH_CHALLENGE_INVALID",
      status: 401,
      title: "挑战无效",
    });
    expect(isRetryableChallengeError(legacy)).toBe(true);
    expect(isRetryableChallengeError(new AppError({ code: "INTERNAL", status: 500, title: "x" }))).toBe(
      false,
    );
  });

  it("认证器取消/不支持不暴露 DOM 异常名", () => {
    expect(describeRegistrationFailure(passkeyError("NotAllowedError")).message).toBe(
      "已取消或此设备不支持 Face ID，请重试或改用密码",
    );
    expect(describeRegistrationFailure(passkeyError("NotSupportedError")).message).toBe(
      "已取消或此设备不支持 Face ID，请重试或改用密码",
    );
    expect(describeRegistrationFailure(passkeyError("AbortError")).message).toBe(
      "已取消或此设备不支持 Face ID，请重试或改用密码",
    );
  });

  it("超时与地址受限有独立文案", () => {
    expect(describeRegistrationFailure(passkeyError("TimeoutError")).message).toBe(
      "验证超时，请再试一次",
    );
    expect(describeRegistrationFailure(passkeyError("SecurityError")).message).toContain(
      "访问地址",
    );
  });

  it("已初始化家庭空间与普通 4xx 保留问题编号", () => {
    const closed = describeRegistrationFailure(
      new AppError({ code: "BOOTSTRAP_CLOSED", status: 403, title: "已初始化" }),
    );
    expect(closed.message).toContain("家庭空间已经创建");
    expect(closed.code).toBe("BOOTSTRAP_CLOSED");
    const internal = describeRegistrationFailure(
      new AppError({ code: "INTERNAL", status: 500, title: "服务异常", requestId: "req_x" }),
    );
    expect(internal.message).toBe("服务暂时不可用，请稍后重试");
    expect(internal.requestId).toBe("req_x");
  });
});

function passkeyError(name: string): PasskeyVerificationError {
  return new PasskeyVerificationError(
    describePasskeyFailure(new DOMException("mock", name)),
  );
}
