// @vitest-environment node
/**
 * 账号页展示模型测试（纯函数，无网络/无 DOM）。
 *
 * 覆盖：登录方式中文化、Passkey 命名回退链、设备分组与当前设备置顶、
 * 恢复码「可用/格式/到期」语义与就绪风险（P0-01/P0-03 的回归围栏）。
 */
import { describe, expect, it } from "vitest";

import type { AccountResponse, PasskeySummary } from "@guiwei/shared";

import {
  accountRisk,
  accountStatusNotice,
  authMethodLabel,
  groupSessions,
  otherSessionCount,
  passkeyView,
  recoveryView,
  recoveryAvailableCount,
} from "./model";

const NOW = Date.parse("2026-11-26T12:00:00Z");
const OPTIONS = { now: NOW, timeZone: "Asia/Shanghai" };

/** 构造 Passkey 摘要。 */
function passkey(overrides: Partial<PasskeySummary> = {}): PasskeySummary {
  return {
    id: "pk-1",
    deviceName: "本机 Passkey（面容或指纹）",
    createdAt: "2026-11-01T00:00:00Z",
    lastUsedAt: null,
    transports: ["internal"],
    backupEligible: false,
    label: null,
    ...overrides,
  };
}

/** 构造恢复状态（默认：9 组可用新格式）。 */
function recovery(overrides: Partial<AccountResponse["recovery"]> = {}): AccountResponse["recovery"] {
  return {
    codesRemaining: 9,
    legacyCodesRemaining: 0,
    availableCount: 9,
    legacyAvailableCount: 0,
    modernAvailableCount: 9,
    format: "modern",
    expiresAt: null,
    legacyExpiresAt: null,
    ...overrides,
  };
}

/** 构造成员会话。 */
function session(
  overrides: Partial<AccountResponse["sessions"][number]> = {},
): AccountResponse["sessions"][number] {
  return {
    id: "ses-1",
    current: false,
    authMethod: "password",
    deviceLabel: null,
    deviceName: "Chrome · Windows",
    deviceKind: "desktop",
    createdAt: "2026-11-20T00:00:00Z",
    lastSeenAt: "2026-11-26T11:30:00Z",
    expiresAt: "2026-12-20T00:00:00Z",
    ...overrides,
  };
}

describe("登录方式文案", () => {
  it('原始 authMethod 永远不直出，"未知"改成可解释文案', () => {
    expect(authMethodLabel("password")).toBe("密码登录");
    expect(authMethodLabel("pair")).toBe("扫码登录（手机批准）");
    expect(authMethodLabel("passkey")).toBe("Passkey 登录");
    expect(authMethodLabel("recovery")).toBe("恢复码登录");
    expect(authMethodLabel(null)).toBe("较早创建的会话（无法识别登录方式）");
    expect(authMethodLabel(undefined)).not.toMatch(/password|pair|unknown/iu);
  });
});

describe("Passkey 展示", () => {
  it("未命名时用类型描述兜底，禁止「未命名设备」标题", () => {
    const view = passkeyView(passkey(), OPTIONS);
    expect(view.title).toBe("本机 Passkey（面容或指纹）");
    expect(view.needsName).toBe(true);
    expect(view.title).not.toBe("未命名设备");
    expect(view.syncLabel).toBe("仅本设备");
  });

  it("用户命名优先；同步型 Passkey 标为可跨设备", () => {
    const view = passkeyView(
      passkey({ label: "书房的钥匙", deviceName: "Chrome", backupEligible: true }),
      OPTIONS,
    );
    expect(view.title).toBe("书房的钥匙");
    expect(view.needsName).toBe(false);
    expect(view.syncLabel).toBe("可跨设备使用");
  });

  it("最近使用用相对时间，不显示秒", () => {
    const view = passkeyView(
      passkey({ lastUsedAt: "2026-11-26T11:30:00Z" }),
      OPTIONS,
    );
    expect(view.lastUsedLabel).toBe("30 分钟前");
    expect(view.lastUsedLabel).not.toMatch(/:\d{2}:\d{2}/u);
  });
});

describe("登录设备分组", () => {
  it("当前设备组置顶；同设备多会话合并并按最近活跃排序", () => {
    const groups = groupSessions(
      [
        session({ id: "a", deviceName: "Chrome · Windows" }),
        session({ id: "b", current: true, deviceName: "Safari · iOS", deviceKind: "phone" }),
        session({
          id: "c",
          deviceName: "Chrome · Windows",
          lastSeenAt: "2026-11-26T11:50:00Z",
        }),
      ],
      OPTIONS,
    );
    expect(groups[0]?.deviceName).toBe("Safari · iOS");
    expect(groups[0]?.current).toBe(true);
    expect(groups[1]?.deviceName).toBe("Chrome · Windows");
    expect(groups[1]?.sessions.map((entry) => entry.id)).toEqual(["c", "a"]);
  });

  it("历史 deviceLabel 是原始 UA 时不直出，回退为 UA 摘要", () => {
    const groups = groupSessions(
      [
        session({
          deviceName: undefined,
          deviceLabel:
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0",
        }),
      ],
      OPTIONS,
    );
    expect(groups[0]?.deviceName).toBe("Chrome · Windows");
    expect(groups[0]?.deviceName).not.toContain("Mozilla");
  });

  it("其他会话计数不含当前会话", () => {
    expect(
      otherSessionCount([
        session({ id: "a", current: true }),
        session({ id: "b" }),
        session({ id: "c" }),
      ]),
    ).toBe(2);
  });
});

describe("恢复码语义", () => {
  it("新格式：可用数与用途各一句，不把旧格式与总数并排相加", () => {
    const view = recoveryView(recovery(), OPTIONS);
    expect(view.available).toBe(9);
    expect(view.title).toBe("可用 9 组");
    expect(view.warning).toBeNull();
    expect(view.description).toContain("恢复码");
  });

  it("旧格式是子集：给出到期日与失效说明，而不是第二个可相加数字", () => {
    const view = recoveryView(
      recovery({
        codesRemaining: 10,
        legacyCodesRemaining: 10,
        availableCount: 10,
        legacyAvailableCount: 10,
        modernAvailableCount: 0,
        format: "legacy",
        legacyExpiresAt: "2027-02-20T00:00:00Z",
        expiresAt: "2027-02-20T00:00:00Z",
      }),
      OPTIONS,
    );
    expect(view.available).toBe(10);
    expect(view.legacyAvailable).toBe(10);
    expect(view.format).toBe("legacy");
    expect(view.warning?.text).toContain("2027年2月20日");
    expect(view.description).toContain("旧格式");
    expect(view.description).not.toContain("还有 10 组旧格式恢复码");
  });

  it("混合格式说明旧格式是子集", () => {
    const view = recoveryView(
      recovery({
        codesRemaining: 10,
        legacyCodesRemaining: 4,
        availableCount: 10,
        legacyAvailableCount: 4,
        modernAvailableCount: 6,
        format: "mixed",
        legacyExpiresAt: "2027-01-01T00:00:00Z",
      }),
      OPTIONS,
    );
    expect(view.description).toContain("子集");
    expect(view.warning?.tone).toBe("warning");
  });

  it("已全部失效时 available=0，并说明另有 N 组不可用；计数不虚报", () => {
    const view = recoveryView(
      recovery({
        codesRemaining: 10,
        legacyCodesRemaining: 10,
        availableCount: 0,
        legacyAvailableCount: 0,
        modernAvailableCount: 0,
        format: "none",
      }),
      OPTIONS,
    );
    expect(view.available).toBe(0);
    expect(view.title).toBe("没有可用恢复码");
    expect(view.warning?.tone).toBe("danger");
    expect(view.description).toContain("另有 10 组已失效");
  });

  it("旧服务端缺新增字段时退回兼容计数（不崩溃）", () => {
    const view = recoveryView(
      { codesRemaining: 3, legacyCodesRemaining: 3 },
      OPTIONS,
    );
    expect(recoveryAvailableCount({ codesRemaining: 3, legacyCodesRemaining: 3 })).toBe(3);
    expect(view.available).toBe(3);
    expect(view.format).toBe("legacy");
  });
});

describe("就绪风险（与同屏事实一致）", () => {
  const base = { passwordSet: true, passkeys: [passkey()], recovery: recovery() };

  it("密码 + Passkey + 可用恢复码：不显示风险横幅", () => {
    expect(accountRisk(base, OPTIONS)).toBeNull();
  });

  it("P0 回归：同步型 Passkey 视为跨设备方式，不得声称换设备无法登录", () => {
    const risk = accountRisk(
      {
        passwordSet: false,
        passkeys: [passkey({ backupEligible: true, transports: ["internal", "hybrid"] })],
        recovery: recovery({ availableCount: 0, modernAvailableCount: 0, codesRemaining: 0, format: "none" }),
      },
      OPTIONS,
    );
    // 无密码、无恢复码，但存在可跨设备 Passkey：不报「无法登录」。
    expect(risk).toBeNull();
  });

  it("旧格式恢复码：风险横幅给出到期日与唯一动作", () => {
    const risk = accountRisk(
      {
        passwordSet: true,
        passkeys: [passkey()],
        recovery: recovery({
          codesRemaining: 10,
          legacyCodesRemaining: 10,
          availableCount: 10,
          legacyAvailableCount: 10,
          modernAvailableCount: 0,
          format: "legacy",
          legacyExpiresAt: "2027-02-20T00:00:00Z",
        }),
      },
      OPTIONS,
    );
    expect(risk?.id).toBe("legacy-recovery");
    expect(risk?.title).toContain("2027年2月20日");
    expect(risk?.action).toBe("recovery");
    expect(risk?.actionLabel).toBe("生成新恢复码");
  });

  it("无密码 + 仅本机 Passkey + 无可用恢复码：最高风险且动作可完成", () => {
    const risk = accountRisk(
      {
        passwordSet: false,
        passkeys: [passkey({ backupEligible: false })],
        recovery: recovery({
          codesRemaining: 10,
          availableCount: 0,
          modernAvailableCount: 0,
          format: "none",
        }),
      },
      OPTIONS,
    );
    expect(risk?.id).toBe("no-recovery-path");
    expect(risk?.tone).toBe("danger");
    expect(risk?.action).toBe("password");
    expect(risk?.description).toContain("丢失");
  });

  it("无密码/无 Passkey/无恢复码：不提供不可完成的 CTA，指明管理员恢复路径", () => {
    const risk = accountRisk(
      {
        passwordSet: false,
        passkeys: [],
        recovery: recovery({ codesRemaining: 0, availableCount: 0, format: "none" }),
      },
      OPTIONS,
    );
    expect(risk?.action).toBeNull();
    expect(risk?.description).toContain("管理员");
  });

  it("有密码但没有可用恢复码：提示兜底缺失", () => {
    const risk = accountRisk(
      {
        passwordSet: true,
        passkeys: [passkey()],
        recovery: recovery({ codesRemaining: 0, availableCount: 0, format: "none" }),
      },
      OPTIONS,
    );
    expect(risk?.id).toBe("no-recovery-codes");
    expect(risk?.action).toBe("recovery");
  });

  it("停用/删除账号给出页面级说明，活跃账号不显示", () => {
    expect(accountStatusNotice("active")).toBeNull();
    expect(accountStatusNotice("suspended")?.tone).toBe("warning");
    expect(accountStatusNotice("deleted")?.tone).toBe("danger");
  });
});
