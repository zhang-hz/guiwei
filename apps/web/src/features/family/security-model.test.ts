import { describe, expect, it } from "vitest";

import { AppError } from "../../data/http/app-error";
import {
  isMissingAuthFactorError,
  leaveFamilyError,
  passkeyBackupLabel,
  passkeyRevokeError,
  passkeyTransportLabel,
  passwordChangeError,
  recoveryRotateError,
  toChangePasswordRequest,
  toRotateRecoveryCodesRequest,
  transferOwnershipError,
  validateChangePasswordDraft,
  validateRotateRecoveryCodesDraft,
  type ChangePasswordDraft,
} from "./security-model";

const PASSWORD_DRAFT: ChangePasswordDraft = {
  method: "current",
  currentPassword: "old-password",
  recoveryCode: "",
  newPassword: "new-password-123",
  confirmPassword: "new-password-123",
};

describe("修改密码校验与请求映射", () => {
  it("当前密码 + 新密码 + 确认一致时通过", () => {
    expect(validateChangePasswordDraft(PASSWORD_DRAFT)).toEqual({ ok: true });
  });

  it("恢复码方式校验 ≥8 位并在提交时归一化", () => {
    const draft = { ...PASSWORD_DRAFT, method: "recovery" as const, recoveryCode: "abcd efgh" };
    expect(validateChangePasswordDraft(draft)).toEqual({ ok: true });
    expect(toChangePasswordRequest(draft)).toEqual({
      recoveryCode: "ABCDEFGH",
      newPassword: "new-password-123",
    });
  });

  it("新密码 ≥12、确认一致、验证字段非空", () => {
    const short = validateChangePasswordDraft({ ...PASSWORD_DRAFT, newPassword: "12345678901" });
    expect(short.ok).toBe(false);
    const mismatch = validateChangePasswordDraft({
      ...PASSWORD_DRAFT,
      confirmPassword: "another-password",
    });
    expect(mismatch.ok).toBe(false);
    const empty = validateChangePasswordDraft({
      ...PASSWORD_DRAFT,
      currentPassword: "",
    });
    expect(empty.ok).toBe(false);
    const badCode = validateChangePasswordDraft({
      ...PASSWORD_DRAFT,
      method: "recovery",
      recoveryCode: "short",
    });
    expect(badCode.ok).toBe(false);
  });
});

describe("恢复码轮换校验", () => {
  it("密码或恢复码二选一，提交时归一化恢复码", () => {
    expect(validateRotateRecoveryCodesDraft({ method: "current", password: "old", recoveryCode: "" })).toEqual({
      ok: true,
    });
    expect(
      toRotateRecoveryCodesRequest({ method: "recovery", password: "", recoveryCode: "ab-cd efgh" }),
    ).toEqual({ recoveryCode: "ABCDEFGH" });
    expect(
      validateRotateRecoveryCodesDraft({ method: "current", password: "", recoveryCode: "" }).ok,
    ).toBe(false);
  });
});

describe("Passkey 展示与错误文案", () => {
  it("传输方式与备份能力映射", () => {
    expect(passkeyTransportLabel(["internal"])).toContain("面容");
    expect(passkeyTransportLabel(["hybrid"])).toContain("跨设备");
    expect(passkeyTransportLabel(["usb"])).toContain("USB");
    expect(passkeyTransportLabel([])).toBe("Passkey");
    expect(passkeyBackupLabel(true)).toBe("可跨设备使用");
    expect(passkeyBackupLabel(false)).toBe("仅本设备");
  });

  it("最后认证因子 422、404、401 文案可读", () => {
    expect(
      isMissingAuthFactorError(
        new AppError({ code: "VALIDATION_FAILED", status: 422, title: "需要恢复码" }),
      ),
    ).toBe(true);
    expect(isMissingAuthFactorError(new AppError({ code: "NOT_FOUND", status: 404, title: "x" }))).toBe(false);
    expect(
      passkeyRevokeError(new AppError({ code: "NOT_FOUND", status: 404, title: "x" })),
    ).toContain("不存在或已被撤销");
    expect(
      passkeyRevokeError(new AppError({ code: "INVALID_CREDENTIALS", status: 401, title: "x" })),
    ).toContain("恢复码不正确");
  });

  it("密码/恢复码/家庭错误映射", () => {
    expect(
      passwordChangeError(new AppError({ code: "INVALID_CREDENTIALS", status: 401, title: "x" })),
    ).toContain("当前密码或恢复码不正确");
    expect(
      recoveryRotateError(new AppError({ code: "INVALID_CREDENTIALS", status: 401, title: "x" })),
    ).toContain("当前密码或恢复码不正确");
    expect(
      leaveFamilyError(new AppError({ code: "LAST_OWNER_REQUIRED", status: 409, title: "x" })),
    ).toContain("先转移所有权");
    expect(
      transferOwnershipError(new AppError({ code: "NOT_FOUND", status: 404, title: "x" })),
    ).toContain("已不在这个家庭");
  });
});
