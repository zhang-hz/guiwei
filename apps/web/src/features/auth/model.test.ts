import { describe, expect, it } from "vitest";

import { AppError } from "../../data/http/app-error";
import {
  describeAuthError,
  fieldErrorOf,
  normalizeRecoveryCode,
  rateLimitMessage,
  retryAfterOf,
  validateBootstrap,
  validateInvite,
  validatePasswordLogin,
  validateRecovery,
} from "./model";

describe("认证表单校验", () => {
  it("密码登录要求登录标识与密码", () => {
    const result = validatePasswordLogin({ loginId: "", password: "" });
    expect(result.ok).toBe(false);
    expect(fieldErrorOf(result, "loginId")).toContain("至少");
    expect(fieldErrorOf(result, "password")).toBe("请输入密码");
    expect(validatePasswordLogin({ loginId: "lin", password: "x" }).ok).toBe(true);
  });

  it("恢复码流程要求恢复码与新密码 ≥12 位", () => {
    const short = validateRecovery({ loginId: "lin", recoveryCode: "ABCD", newPassword: "short" });
    expect(fieldErrorOf(short, "recoveryCode")).toBeTruthy();
    expect(fieldErrorOf(short, "newPassword")).toContain("12");
    expect(
      validateRecovery({ loginId: "lin", recoveryCode: "ABCD-EFGH", newPassword: "123456789012" }).ok,
    ).toBe(true);
  });

  it("恢复码归一化忽略空格/连字符并转大写", () => {
    expect(normalizeRecoveryCode(" abcd-efgh 1234 ")).toBe("ABCDEFGH1234");
  });

  it("首次部署要求家庭名/称呼/登录标识", () => {
    const result = validateBootstrap({ familyName: "", displayName: "", loginId: "", password: "" });
    expect(result.ok).toBe(false);
    const errors = result.ok ? [] : result.errors.map((entry) => entry.path);
    expect(errors).toEqual(expect.arrayContaining(["familyName", "displayName", "loginId"]));
    expect(
      validateBootstrap({ familyName: "林家", displayName: "林太", loginId: "lintai", password: "ValidPass-12345" }).ok,
    ).toBe(true);
  });

  it("受邀加入必须设置密码", () => {
    expect(validateInvite({ displayName: "小满", loginId: "xiaoman", password: "" }).ok).toBe(false);
    const short = validateInvite({ displayName: "小满", loginId: "xiaoman", password: "short" });
    expect(fieldErrorOf(short, "password")).toContain("12");
    expect(
      validateInvite({ displayName: "小满", loginId: "xiaoman", password: "ValidPass-12345" }).ok,
    ).toBe(true);
  });

  it("登录标识不允许空格", () => {
    const result = validateBootstrap({ familyName: "林家", displayName: "林太", loginId: "lin tai", password: "ValidPass-12345" });
    expect(fieldErrorOf(result, "loginId")).toContain("空格");
  });
});

describe("认证错误文案", () => {
  it("按稳定错误码映射，不解析 detail", () => {
    expect(describeAuthError(new AppError({ code: "INVALID_CREDENTIALS", status: 401, title: "x" }))).toBe(
      "登录标识或密码不正确",
    );
    expect(describeAuthError(new AppError({ code: "BOOTSTRAP_CLOSED", status: 403, title: "x" }))).toContain(
      "家庭空间已经创建",
    );
    expect(describeAuthError(new AppError({ code: "RECOVERY_CODE_INVALID", status: 401, title: "x" }))).toBe(
      "恢复码不正确或已使用",
    );
  });

  it("网络错误与限流有独立文案", () => {
    expect(describeAuthError(new AppError({ code: "INTERNAL", status: 0, title: "x" }))).toContain("网络");
    expect(rateLimitMessage(30)).toContain("30 秒");
    expect(rateLimitMessage(120)).toContain("2 分钟");
    expect(rateLimitMessage(undefined)).toContain("稍后");
  });

  it("429 的 retryAfter 可被倒计时复用", () => {
    const error = new AppError({ code: "RATE_LIMITED", status: 429, title: "x", retryAfter: 45 });
    expect(retryAfterOf(error)).toBe(45);
    expect(retryAfterOf(new Error("x"))).toBeNull();
  });
});
