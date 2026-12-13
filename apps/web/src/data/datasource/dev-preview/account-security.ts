/**
 * DEV 预览账号安全端口（仅 DEV）。
 *
 * 用途：无后端开发预览下，/family 的密码、Passkey、登出全部设备、退出家庭与所有权转移
 * 可以走通。状态只存在内存（每个 DataSource 实例一份）。
 *
 * 边界：
 * - 本模块只被 `dev-preview.tsx` 引用，后者在 `import.meta.env.DEV` 分支动态加载；
 * - 家庭成员读写委托给 `dev-preview/family.ts` 的夹具，避免出现两份成员状态；
 * - 不模拟真实 WebAuthn 与密码哈希；`?lastFactor=1` 表示「1 个 Passkey 且没有密码」，
 *   用于手工验证撤销最后认证因子时的恢复码二次确认。
 */
import {
  AccountResponse,
  PasskeyListResponse,
  PasskeyResponse,
  SessionListResponse,
  SessionRevokeAllResponse,
  StepUpFinishResponse,
  type AddPasskeyBeginResponse,
  type PasskeySummary,
  type SessionListResponse as SessionList,
  type StepUpBeginResponse,
} from "@guiwei/shared";

import { AppError } from "../../http/app-error";
import { createSessionFixture } from "../memory-datasource";
import type { AuthApi } from "../types";
import type { PreviewFamilySecurityState } from "./family";

function writeOk<T>(data: T) {
  return { data, etag: null, replayed: false as const };
}

function fail(code: string, status: number, title: string): never {
  throw new AppError({ code, status, title });
}

/** 预览恢复码状态形态；通过 `?codes=legacy|expired|none` 切换账号页状态矩阵。 */
type PreviewRecoveryMode = "modern" | "legacy" | "expired" | "none";

interface PreviewSecurityState {
  passkeys: PasskeySummary[];
  sessions: SessionList["items"];
  passwordSet: boolean;
  recoveryRotation: number;
  recoveryMode: PreviewRecoveryMode;
  /** 账号摘要读取失败（用于错误态截图与组件测试）。 */
  failAccount: boolean;
}

/** 相对当前时间的 ISO 时间（负值表示未来）；让相对时间文案在预览中真实可读。 */
function ago(ms: number): string {
  return new Date(Date.now() - ms).toISOString();
}

/** 日/时/分毫秒常量，避免预览夹具出现魔法数。 */
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** 读取预览查询参数（仅 DEV 预览生效）。 */
function previewParam(name: string): string | null {
  if (typeof window === "undefined") return null;
  return new URLSearchParams(window.location.search).get(name);
}

/** 读取布尔预览开关（值必须为 "1"）。 */
function previewFlag(name: string): boolean {
  return previewParam(name) === "1";
}

/** 会话夹具：设备名与类型走契约新增字段，模拟真实摘要（不直出 UA）。 */
function previewSession(input: {
  id: string;
  current: boolean;
  userAgent: string;
  deviceName: string;
  deviceKind: "phone" | "tablet" | "desktop" | "unknown";
  authMethod: string | null;
  createdAt: string;
  lastSeenAt: string;
  expiresAt: string;
}): SessionList["items"][number] {
  return {
    id: input.id,
    current: input.current,
    userAgent: input.userAgent,
    ipSummary: null,
    deviceName: input.deviceName,
    deviceKind: input.deviceKind,
    authMethod: input.authMethod,
    deviceLabel: input.deviceName,
    createdAt: input.createdAt,
    lastSeenAt: input.lastSeenAt,
    expiresAt: input.expiresAt,
  };
}

function initialState(): PreviewSecurityState {
  const lastFactor = previewFlag("lastFactor");
  const localOnly = previewFlag("localOnly");
  const recoveryMode = ((): PreviewRecoveryMode => {
    const raw = previewParam("codes");
    return raw === "legacy" || raw === "expired" || raw === "none" ? raw : "modern";
  })();
  const multiSessions = previewParam("sessions") === "multi";
  const baseSessions: SessionList["items"] = [
    previewSession({
      id: "ses-preview-current",
      current: true,
      userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Safari/604.1",
      deviceName: "Safari · iOS",
      deviceKind: "phone",
      authMethod: "passkey",
      createdAt: ago(2 * HOUR),
      lastSeenAt: ago(2 * MINUTE),
      expiresAt: ago(-30 * DAY),
    }),
    previewSession({
      id: "ses-preview-ipad",
      current: false,
      userAgent: "Mozilla/5.0 (iPad; CPU OS 18_0 like Mac OS X) Safari/604.1",
      deviceName: "Safari · iPadOS",
      deviceKind: "tablet",
      authMethod: "password",
      createdAt: ago(10 * DAY),
      lastSeenAt: ago(2 * DAY),
      expiresAt: ago(-21 * DAY),
    }),
    previewSession({
      id: "ses-preview-mac",
      current: false,
      userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Chrome/131.0",
      deviceName: "Chrome · macOS",
      deviceKind: "desktop",
      authMethod: "pair",
      createdAt: ago(8 * DAY),
      lastSeenAt: ago(3 * HOUR),
      expiresAt: ago(-22 * DAY),
    }),
  ];
  // 同设备多会话（同 UA）：用于验证「设备分组 + 会话可区分」；
  // 其中一条是旧会话（authMethod=null），用于验证「较早创建的会话」文案。
  const multiSessionsFixture: SessionList["items"] = [
    baseSessions[0]!,
    previewSession({
      id: "ses-preview-win-a",
      current: false,
      userAgent:
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
      deviceName: "Chrome · Windows",
      deviceKind: "desktop",
      authMethod: "password",
      createdAt: ago(30 * DAY),
      lastSeenAt: ago(5 * HOUR),
      expiresAt: ago(-20 * DAY),
    }),
    previewSession({
      id: "ses-preview-win-b",
      current: false,
      userAgent:
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
      deviceName: "Chrome · Windows",
      deviceKind: "desktop",
      authMethod: "pair",
      createdAt: ago(20 * DAY),
      lastSeenAt: ago(2 * DAY),
      expiresAt: ago(-20 * DAY),
    }),
    previewSession({
      id: "ses-preview-legacy",
      current: false,
      userAgent: "Mozilla/5.0 (Windows NT 6.1) Chrome/90.0",
      deviceName: "Chrome · Windows",
      deviceKind: "desktop",
      authMethod: null,
      createdAt: ago(400 * DAY),
      lastSeenAt: ago(399 * DAY),
      expiresAt: ago(-20 * DAY),
    }),
  ];
  const passkeyBase: PasskeySummary = {
    id: "pk-preview-phone",
    deviceName: "iPhone · 本机面容",
    label: null,
    createdVia: "registration",
    createdAt: ago(10 * DAY),
    lastUsedAt: ago(2 * DAY),
    transports: ["internal", "hybrid"],
    backupEligible: true,
  };
  const passkeyKey: PasskeySummary = {
    id: "pk-preview-key",
    deviceName: "USB 安全密钥",
    label: null,
    createdVia: "device_add",
    createdAt: ago(8 * DAY),
    lastUsedAt: null,
    transports: ["usb"],
    backupEligible: false,
  };
  const onlyLocalPasskey: PasskeySummary = {
    ...passkeyBase,
    id: "pk-preview-local",
    backupEligible: false,
    transports: ["internal"],
  };
  return {
    passkeys: localOnly ? [onlyLocalPasskey] : lastFactor ? [passkeyBase] : [passkeyBase, passkeyKey],
    sessions: multiSessions ? multiSessionsFixture : baseSessions,
    // `?lastFactor=1`：没有密码 + 仅 1 个 Passkey，用于验证恢复码二次确认；
    // `?localOnly=1`：没有密码 + 仅本机 Passkey + 无可用恢复码，用于最高风险态。
    passwordSet: localOnly ? false : !lastFactor,
    recoveryRotation: 1,
    recoveryMode: localOnly ? "none" : recoveryMode,
    failAccount: previewFlag("accountError"),
  };
}

/** 创建预览账号安全端口（auth 覆盖）；家庭成员关系由 `family.ts` 夹具持有。 */
export function createPreviewAccountSecurity(
  security: PreviewFamilySecurityState,
): Partial<AuthApi> {
  const state = initialState();

  const verifyIdentity = (input: unknown): void => {
    if (typeof input !== "object" || input === null) {
      fail("VALIDATION_FAILED", 422, "请填写验证信息");
    }
    const record = input as Record<string, unknown>;
    if (typeof record.currentPassword === "string") {
      if (!state.passwordSet || record.currentPassword === "wrong") {
        fail("INVALID_CREDENTIALS", 401, "当前密码不正确");
      }
      return;
    }
    if (typeof record.password === "string") {
      if (!state.passwordSet || record.password === "wrong") {
        fail("INVALID_CREDENTIALS", 401, "当前密码不正确");
      }
      return;
    }
    if (typeof record.recoveryCode === "string") {
      if (record.recoveryCode === "BAD-CODE") fail("INVALID_CREDENTIALS", 401, "恢复码无效");
      return;
    }
    fail("VALIDATION_FAILED", 422, "请选择一种验证方式");
  };

  /** 恢复码状态夹具：默认 9 组新格式；`?codes=` 切换旧格式/已失效/为空。 */
  const recoveryFixture = (): AccountResponse["recovery"] => {
    const legacyExpiry = new Date(Date.now() + 60 * 24 * 60 * 60 * 1000).toISOString();
    switch (state.recoveryMode) {
      case "legacy":
        return {
          codesRemaining: 10,
          legacyCodesRemaining: 10,
          availableCount: 10,
          legacyAvailableCount: 10,
          modernAvailableCount: 0,
          format: "legacy",
          expiresAt: legacyExpiry,
          legacyExpiresAt: legacyExpiry,
        };
      case "expired":
        return {
          codesRemaining: 10,
          legacyCodesRemaining: 10,
          availableCount: 0,
          legacyAvailableCount: 0,
          modernAvailableCount: 0,
          format: "none",
          expiresAt: null,
          legacyExpiresAt: null,
        };
      case "none":
        return {
          codesRemaining: 0,
          legacyCodesRemaining: 0,
          availableCount: 0,
          legacyAvailableCount: 0,
          modernAvailableCount: 0,
          format: "none",
          expiresAt: null,
          legacyExpiresAt: null,
        };
      default:
        return {
          codesRemaining: 9,
          legacyCodesRemaining: 0,
          availableCount: 9,
          legacyAvailableCount: 0,
          modernAvailableCount: 9,
          format: "modern",
          expiresAt: null,
          legacyExpiresAt: null,
        };
    }
  };

  const auth: Partial<AuthApi> = {
    async getAccount() {
      if (state.failAccount) {
        fail("INTERNAL", 503, "服务暂时不可用");
      }
      const session = createSessionFixture(security.selfRole === "owner" ? "owner" : "admin");
      return {
        data: AccountResponse.parse({
          user: {
            id: session.user.id,
            loginId: session.user.loginId,
            displayName: session.user.displayName,
            createdAt: "2026-01-01T00:00:00Z",
            lastLoginAt: ago(2 * DAY),
            status: "active",
          },
          family: session.family,
          timezone: "Asia/Shanghai",
          passwordSet: state.passwordSet,
          passkeys: state.passkeys,
          sessions: state.sessions.map((entry) => ({
            id: entry.id,
            current: entry.current,
            authMethod: entry.authMethod ?? null,
            deviceLabel: entry.deviceLabel ?? entry.userAgent,
            deviceName: entry.deviceName,
            deviceKind: entry.deviceKind,
            createdAt: entry.createdAt,
            lastSeenAt: entry.lastSeenAt,
            expiresAt: entry.expiresAt,
          })),
          recovery: recoveryFixture(),
          stepUp: { active: false, at: null },
        }),
        etag: null,
        notModified: false as const,
      };
    },

    async beginStepUp() {
      return {
        data: {
          challengeId: "preview-stepup",
          options: {},
          expiresAt: new Date(Date.now() + 300_000).toISOString(),
        } satisfies StepUpBeginResponse,
        etag: null,
        replayed: false as const,
      };
    },

    async finishStepUp() {
      return {
        data: StepUpFinishResponse.parse({ stepUpAt: new Date().toISOString() }),
        etag: null,
        replayed: false as const,
      };
    },

    async beginAddPasskey() {
      return {
        data: {
          challengeId: "preview-add-passkey",
          options: {},
          expiresAt: new Date(Date.now() + 300_000).toISOString(),
        } satisfies AddPasskeyBeginResponse,
        etag: null,
        replayed: false as const,
      };
    },

    async finishAddPasskey(input) {
      const passkey: PasskeySummary = {
        id: `pk-preview-${state.passkeys.length + 1}`,
        deviceName: input.label ?? "新设备",
        label: input.label ?? null,
        createdVia: "device_add",
        createdAt: new Date().toISOString(),
        lastUsedAt: null,
        transports: ["internal"],
        backupEligible: false,
      };
      state.passkeys = [...state.passkeys, passkey];
      return {
        data: PasskeyResponse.parse({ passkey }),
        etag: null,
        replayed: false as const,
      };
    },

    async renamePasskey(passkeyId, input) {
      const target = state.passkeys.find((passkey) => passkey.id === passkeyId);
      if (!target) fail("NOT_FOUND", 404, "Passkey 不存在");
      target.label = input.label;
      target.deviceName = input.label;
      return {
        data: PasskeyResponse.parse({ passkey: target }),
        etag: null,
        replayed: false as const,
      };
    },

    async getSession() {
      if (security.left) fail("AUTH_REQUIRED", 401, "请先登录");
      return {
        data: createSessionFixture(security.selfRole === "owner" ? "owner" : "admin"),
        etag: null,
        notModified: false as const,
      };
    },

    async listSessions() {
      return {
        data: SessionListResponse.parse({ items: state.sessions }),
        etag: null,
        notModified: false as const,
      };
    },

    async revokeSession(sessionId) {
      state.sessions = state.sessions.filter(
        (session) => session.id !== sessionId || session.current,
      );
      return writeOk(undefined);
    },

    async logout() {
      return writeOk(undefined);
    },

    async beginRecoveryPasskey() {
      return {
        data: {
          challengeId: "preview-recovery-passkey",
          options: {},
          expiresAt: new Date(Date.now() + 300_000).toISOString(),
        },
        etag: null,
        replayed: false as const,
      };
    },

    async changePassword(input) {
      verifyIdentity(input);
      if (input.newPassword.length < 12) fail("VALIDATION_FAILED", 422, "密码至少 12 位");
      state.passwordSet = true;
      // 与真实后端一致：修改密码吊销除当前会话外的全部会话。
      state.sessions = state.sessions.filter((session) => session.current);
      return writeOk(undefined);
    },

    async listPasskeys() {
      return {
        data: PasskeyListResponse.parse({ passkeys: state.passkeys }),
        etag: null,
        notModified: false as const,
      };
    },

    async deletePasskey(passkeyId, query) {
      const index = state.passkeys.findIndex((passkey) => passkey.id === passkeyId);
      if (index < 0) fail("NOT_FOUND", 404, "Passkey 不存在");
      const remaining = state.passkeys.length - 1;
      if (remaining <= 0 && !state.passwordSet && !query?.recoveryCode) {
        fail("VALIDATION_FAILED", 422, "撤销后将无可用认证因子，请携带恢复码二次验证");
      }
      if (query?.recoveryCode && query.recoveryCode === "BAD-CODE") {
        fail("INVALID_CREDENTIALS", 401, "恢复码无效");
      }
      state.passkeys.splice(index, 1);
      return writeOk(undefined);
    },

    async revokeAllSessions(input) {
      const revoked = input.keepCurrent
        ? state.sessions.filter((session) => !session.current).length
        : state.sessions.length;
      state.sessions = input.keepCurrent
        ? state.sessions.filter((session) => session.current)
        : [];
      return {
        data: SessionRevokeAllResponse.parse({ revoked }),
        etag: null,
        replayed: false as const,
      };
    },

    async rotateRecoveryCodes(input) {
      verifyIdentity(input);
      state.recoveryRotation += 1;
      const codes = Array.from({ length: 10 }, (_, index) =>
        `GUIWEI-${String(state.recoveryRotation)}${String(index + 1).padStart(2, "0")}`,
      );
      return { data: { codes }, etag: null, replayed: false as const };
    },
  };

  return auth;
}
