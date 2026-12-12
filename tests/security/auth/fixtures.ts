/**
 * 认证/家庭真实链路测试夹具（P3a 认证域用例预置）。
 *
 * 能力：
 * - 复用 `tests/helpers/api-client.ts` 的 cookie jar：密码登录创建会话后，同一 fixture 的后续请求自动带 Cookie；
 * - 双家庭 × 四角色合成身份：登录凭据由固定规则派生（测试合成值，**禁止真实密码/凭据**），
 *   每个家庭使用独立 fixture/client，天然验证「跨家庭会话隔离」；
 * - 会话响应与 Set-Cookie 安全属性解析：`__Host-guiwei_sid` 必须 HttpOnly/Secure/SameSite=Lax/Path=/；
 * - 邀请预览/接受、恢复码、家庭成员/角色、家庭设置 If-Match、个人偏好等请求构造；
 * - Passkey 边界：API 层只验证 `/auth/passkey/begin|finish` 的契约形状与不可用降级；
 *   浏览器 WebAuthn 真链路（虚拟认证器/真机）留 E2E，不在 API 夹具中伪造。
 *
 * 本模块不内置断言执行器：真实用例在 P3a 后端路由就绪后使用这些方法发请求并断言；
 * `tests/security/auth/fixtures.selftest.mjs` 用本地 mock server 验证夹具自身行为（无后端依赖）。
 */

import {
  createApiClient,
  type ApiClient,
  type ApiProblem,
  type ApiResponse,
} from '../../helpers/api-client.ts';
import {
  createIdentityFixtureSet,
  type FamilyRole,
  type IdentityFixtureSet,
  type MemberFixture,
} from '../../fixtures/identity.ts';

/** 会话 Cookie 名（ADR-107 / §6.1：`__Host-` 前缀 + Secure + HttpOnly）。 */
export const SESSION_COOKIE_NAME = '__Host-guiwei_sid';

/** 会话 Cookie 必须携带的属性（大小写不敏感匹配）。 */
export const SESSION_COOKIE_REQUIRED_ATTRIBUTES = ['HttpOnly', 'Secure', 'SameSite=Lax', 'Path=/'] as const;

/** 认证域端点常量（与 data-and-api §7.1/§7.2 一致，避免测试散落字符串）。 */
export const AUTH_ENDPOINTS = {
  passwordLogin: '/auth/login/password',
  session: '/auth/session',
  sessions: '/auth/sessions',
  sessionById: (sessionId: string) => `/auth/sessions/${encodeURIComponent(sessionId)}`,
  logout: '/auth/logout',
  passkeyBegin: '/auth/passkey/begin',
  passkeyFinish: '/auth/passkey/finish',
  recoveryChange: '/auth/recovery/change',
  recoveryCodesRotate: '/auth/recovery-codes/rotate',
  invitePreview: (token: string) => `/auth/invite/${encodeURIComponent(token)}`,
  inviteAccept: (token: string) => `/auth/invite/${encodeURIComponent(token)}/accept`,
  family: '/family',
  familyMember: (memberId: string) => `/family/members/${encodeURIComponent(memberId)}`,
  familyInvitations: '/family/invitations',
  transferOwner: '/family/transfer-owner',
  preferences: '/me/preferences',
} as const;

/** 测试合成凭据：确定性派生，仅用于测试环境；不代表任何真实账户。 */
export interface SyntheticCredentials {
  readonly loginId: string;
  readonly password: string;
}

/** SessionResponse 的最小结构（与 §7.1 schema 对齐；契约类型稳定后可换 `@guiwei/shared` 类型）。 */
export interface SessionResponseLike {
  readonly session: { readonly id: string; readonly createdAt: string; readonly expiresAt: string };
  readonly user: {
    readonly id: string;
    readonly loginId: string;
    readonly displayName: string;
    readonly timezone: string;
  };
  readonly family: {
    readonly id: string;
    readonly name: string;
    readonly role: FamilyRole;
    readonly ownerUserId: string;
  } | null;
  readonly features: {
    readonly aiEnabled: boolean;
    readonly aiAvailable: boolean;
    readonly catalogEnabled: boolean;
    readonly modelStudio: boolean;
  };
  readonly recoveryCodes?: readonly string[];
  readonly recoveryCodesRemaining?: number;
}

/** 偏好响应最小结构（§7.2：recentSearches 按成员同步）。 */
export interface PreferencesResponseLike {
  readonly preferences: {
    readonly recentSearches: readonly string[];
    readonly notificationPrefs: { readonly mutedKinds: readonly string[] };
  };
}

/** 邀请预览响应最小结构（§7.1 InvitePreviewResponse）。 */
export interface InvitePreviewResponseLike {
  readonly familyName: string;
  readonly role: 'editor' | 'viewer';
  readonly valid: boolean;
  readonly reason: 'expired' | 'exhausted' | 'revoked' | null;
  readonly expiresAt: string;
  readonly inviterName: string;
  readonly remainingUses?: number;
}

/** 单条 Set-Cookie 的解析结果。 */
export interface ParsedSetCookie {
  readonly name: string;
  readonly value: string;
  /** 属性名 → 原值（布尔属性如 HttpOnly/Secure 值为 true）。 */
  readonly attributes: Readonly<Record<string, string | true>>;
}

/** 登录成功后捕获的会话快照：响应体 + Cookie 安全属性 + 登录身份。 */
export interface SessionSnapshot {
  readonly member: MemberFixture;
  readonly role: FamilyRole;
  readonly loginId: string;
  readonly response: ApiResponse<SessionResponseLike>;
  readonly sessionCookie: ParsedSetCookie | undefined;
  readonly credential: SyntheticCredentials;
}

/** 夹具配置：测试基址与可选 fetch 实现（自测时注入本地 mock server）。 */
export interface AuthFixtureOptions {
  readonly baseUrl: string;
  readonly fetchImpl?: typeof fetch;
  readonly timeoutMs?: number;
}

/** 解析单条 Set-Cookie（兼容 `Response.headers.getSetCookie()` 与合并串）。 */
export function parseSetCookieHeader(header: string): ParsedSetCookie {
  const segments = header.split(';').map((segment) => segment.trim());
  const first = segments[0] ?? '';
  const separatorIndex = first.indexOf('=');
  if (separatorIndex <= 0) throw new Error(`无法解析 Set-Cookie：${header}`);
  const name = first.slice(0, separatorIndex).trim();
  const value = first.slice(separatorIndex + 1).trim();
  const attributes: Record<string, string | true> = {};
  for (const segment of segments.slice(1)) {
    const [rawKey = '', ...rest] = segment.split('=');
    const key = rawKey.trim();
    if (!key) continue;
    const attributeValue = rest.join('=').trim();
    attributes[key.toLowerCase()] = attributeValue.length > 0 ? attributeValue : true;
  }
  return { name, value, attributes };
}

/** 从响应头读取本次登录下发的会话 Cookie（优先 getSetCookie，回退合并串拆分）。 */
export function readSessionCookie(response: ApiResponse): ParsedSetCookie | undefined {
  const headers = response.headers as Headers & { getSetCookie?: () => string[] };
  const setCookieHeaders = typeof headers.getSetCookie === 'function' ? headers.getSetCookie() : [];
  if (setCookieHeaders.length === 0) {
    const merged = headers.get('set-cookie');
    if (!merged) return undefined;
    setCookieHeaders.push(...merged.split(/,(?=\s*[^;,=\s]+=)/u).map((part) => part.trim()));
  }
  for (const header of setCookieHeaders) {
    const parsed = parseSetCookieHeader(header);
    if (parsed.name === SESSION_COOKIE_NAME) return parsed;
  }
  return undefined;
}

/** 校验会话 Cookie 安全属性，返回缺失属性清单（空数组 = 合规）。 */
export function missingSessionCookieAttributes(cookie: ParsedSetCookie | undefined): string[] {
  if (!cookie) return [...SESSION_COOKIE_REQUIRED_ATTRIBUTES];
  if (!cookie.name.startsWith('__Host-')) return ['__Host- 前缀'];
  const missing: string[] = [];
  for (const required of SESSION_COOKIE_REQUIRED_ATTRIBUTES) {
    const [rawKey, rawValue] = required.split('=');
    const key = (rawKey ?? '').toLowerCase();
    const actual = cookie.attributes[key];
    if (rawValue === undefined) {
      if (actual === undefined) missing.push(required);
    } else if (typeof actual !== 'string' || actual.toLowerCase() !== rawValue.toLowerCase()) {
      missing.push(required);
    }
  }
  return missing;
}

/** 合成登录凭据：`<family>-<role>@fixture.test` / 固定测试口令（无真实凭据）。 */
export function syntheticCredentialsFor(familySlug: string, role: FamilyRole): SyntheticCredentials {
  return {
    loginId: `${familySlug}-${role}@fixture.test`,
    password: `fixture-only-${familySlug}-${role}-password`,
  };
}

function problemCode(response: ApiResponse): string | undefined {
  return (response.problem as ApiProblem | undefined)?.code;
}

/**
 * 单家庭认证夹具：持有独立 ApiClient 与 cookie jar。
 * 真实用例通过 `login(role)` 建立会话后调用各端点；失败场景使用原始 `attemptLogin` 断言 Problem。
 */
export class AuthFixture {
  readonly client: ApiClient;
  readonly identity: IdentityFixtureSet;
  readonly familySlug: 'alpha' | 'beta';
  private readonly credentialsByRole = new Map<FamilyRole, SyntheticCredentials>();

  constructor(options: AuthFixtureOptions, familySlug: 'alpha' | 'beta' = 'alpha', identity?: IdentityFixtureSet) {
    this.familySlug = familySlug;
    this.identity = identity ?? createIdentityFixtureSet();
    this.client = createApiClient({
      baseUrl: options.baseUrl,
      ...(options.fetchImpl ? { fetchImpl: options.fetchImpl } : {}),
      ...(options.timeoutMs !== undefined ? { defaultTimeoutMs: options.timeoutMs } : {}),
    });
  }

  /** 某角色的合成凭据（确定性，重复调用相同）。 */
  credentials(role: FamilyRole): SyntheticCredentials {
    const cached = this.credentialsByRole.get(role);
    if (cached) return cached;
    const credentials = syntheticCredentialsFor(this.familySlug, role);
    this.credentialsByRole.set(role, credentials);
    return credentials;
  }

  /** 该家庭的四种角色成员夹具。 */
  members(): Record<FamilyRole, MemberFixture> {
    return this.identity.members[this.familySlug];
  }

  /** 登录失败场景的原始请求（不抛错，便于断言 401/429 Problem）。 */
  attemptLogin(credentials: SyntheticCredentials = this.credentials('owner')): Promise<ApiResponse> {
    return this.client.post(AUTH_ENDPOINTS.passwordLogin, { body: credentials });
  }

  /** 密码登录成功并返回会话快照；非 2xx 抛错（含状态码与 Problem code）。 */
  async login(role: FamilyRole = 'owner'): Promise<SessionSnapshot> {
    const credentials = this.credentials(role);
    const response = await this.client.post<SessionResponseLike>(AUTH_ENDPOINTS.passwordLogin, {
      body: credentials,
    });
    if (!response.ok) {
      throw new Error(
        `密码登录失败：${response.status} ${problemCode(response) ?? 'UNKNOWN'}（role=${role}）`,
      );
    }
    return {
      member: this.members()[role],
      role,
      loginId: credentials.loginId,
      response,
      sessionCookie: readSessionCookie(response),
      credential: credentials,
    };
  }

  /** 当前会话（GET /auth/session）；未登录时返回 401。 */
  session(): Promise<ApiResponse<SessionResponseLike>> {
    return this.client.get<SessionResponseLike>(AUTH_ENDPOINTS.session);
  }

  /** 会话列表（GET /auth/sessions）。 */
  listSessions(): Promise<ApiResponse> {
    return this.client.get(AUTH_ENDPOINTS.sessions);
  }

  /** 吊销指定会话（仅自己；越权应 404）。 */
  revokeSession(sessionId: string): Promise<ApiResponse> {
    return this.client.delete(AUTH_ENDPOINTS.sessionById(sessionId));
  }

  /** 退出当前会话。 */
  logout(): Promise<ApiResponse> {
    return this.client.post(AUTH_ENDPOINTS.logout, { body: {} });
  }

  /** 当前 cookie jar 的 Cookie 头（断言会话是否仍在）。 */
  cookieHeader(): string | undefined {
    return this.client.cookies.toHeaderValue();
  }

  /** 清空 cookie jar（模拟登出/换身份；真实会话仍需服务端吊销）。 */
  clearCookies(): void {
    this.client.clearCookies();
  }

  /** Passkey 登录开始（API 契约形状；浏览器 WebAuthn 流程留 E2E）。 */
  beginPasskey(loginId?: string): Promise<ApiResponse> {
    return this.client.post(AUTH_ENDPOINTS.passkeyBegin, { body: loginId ? { loginId } : {} });
  }

  /** Passkey 登录完成（用于无效 challenge/凭据的契约错误断言）。 */
  finishPasskey(challengeId: string, credential: Record<string, unknown> = {}): Promise<ApiResponse> {
    return this.client.post(AUTH_ENDPOINTS.passkeyFinish, { body: { challengeId, credential } });
  }

  /** 邀请预校验（公开端点；返回 valid/reason，不接受时 410 由 accept 产生）。 */
  previewInvite(token: string): Promise<ApiResponse<InvitePreviewResponseLike>> {
    return this.client.get<InvitePreviewResponseLike>(AUTH_ENDPOINTS.invitePreview(token));
  }

  /** 接受邀请（公开端点；`Idempotency-Key` 必填，按 §7.17）。 */
  acceptInvite(
    token: string,
    body: Record<string, unknown> = {},
    idempotencyKey?: string,
  ): Promise<ApiResponse<SessionResponseLike>> {
    return this.client.post<SessionResponseLike>(AUTH_ENDPOINTS.inviteAccept(token), {
      body,
      ...(idempotencyKey ? { idempotencyKey } : {}),
    });
  }

  /** 轮换恢复码（self；需当前密码或有效恢复码；明文仅本次返回）。 */
  issueRecoveryCodes(input: Record<string, unknown> = { recoveryCode: '<recovery-code>' }): Promise<ApiResponse> {
    return this.client.post(AUTH_ENDPOINTS.recoveryCodesRotate, { body: input });
  }

  /** 用恢复码重置密码（公开端点；一次性）。 */
  changePasswordWithRecovery(
    loginId: string,
    recoveryCode: string,
    newPassword: string,
  ): Promise<ApiResponse<SessionResponseLike>> {
    return this.client.post<SessionResponseLike>(AUTH_ENDPOINTS.recoveryChange, {
      body: { loginId, recoveryCode, newPassword },
    });
  }

  /** 修改家庭成员角色/昵称/AI 开关（管理/owner 权限）。 */
  patchMember(memberId: string, patch: Record<string, unknown>): Promise<ApiResponse> {
    return this.client.patch(AUTH_ENDPOINTS.familyMember(memberId), { body: patch });
  }

  /** 转移所有权（仅 owner；目标须 admin/editor）。 */
  transferOwner(memberId: string): Promise<ApiResponse> {
    return this.client.post(AUTH_ENDPOINTS.transferOwner, { body: { memberId } });
  }

  /** 家庭设置 PATCH（If-Match 必填；缺失 428、过期 409）。 */
  patchFamilySettings(patch: Record<string, unknown>, ifMatch?: string): Promise<ApiResponse> {
    return this.client.patch(AUTH_ENDPOINTS.family, {
      body: patch,
      ...(ifMatch ? { ifMatch } : {}),
    });
  }

  /** 个人偏好 PATCH（self；recentSearches 按成员同步）。 */
  patchPreferences(patch: Record<string, unknown>): Promise<ApiResponse<PreferencesResponseLike>> {
    return this.client.patch<PreferencesResponseLike>(AUTH_ENDPOINTS.preferences, { body: patch });
  }

  /** 读取个人偏好（self）。 */
  getPreferences(): Promise<ApiResponse<PreferencesResponseLike>> {
    return this.client.get<PreferencesResponseLike>(AUTH_ENDPOINTS.preferences);
  }
}

/** 创建单家庭认证夹具。 */
export function createAuthFixture(options: AuthFixtureOptions, familySlug: 'alpha' | 'beta' = 'alpha'): AuthFixture {
  return new AuthFixture(options, familySlug);
}

/** 创建双家庭夹具：两个独立 client/cookie jar，用于跨家庭会话隔离与越权断言。 */
export function createDualFamilyFixtures(options: AuthFixtureOptions): {
  readonly alpha: AuthFixture;
  readonly beta: AuthFixture;
  readonly identity: IdentityFixtureSet;
} {
  const identity = createIdentityFixtureSet();
  return {
    alpha: new AuthFixture(options, 'alpha', identity),
    beta: new AuthFixture(options, 'beta', identity),
    identity,
  };
}
