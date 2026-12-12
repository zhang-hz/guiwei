import { createHash, randomBytes, randomUUID } from 'node:crypto';

/**
 * 认证与家庭域的行类型、凭据摘要工具与会话 Cookie 常量。
 *
 * 职责：集中定义仓储返回形状与纯函数（token/恢复码生成、摘要、Cookie 属性、WebAuthn 挑战编码），
 * 供 service/repository/API 共用，避免各处重复实现安全相关算法。
 *
 * 边界：本文件不执行 IO；不含业务规则（规则在 service）；所有比较使用摘要而不回存明文。
 */

/** 会话 Cookie 名：`__Host-` 前缀强制 Secure + Path=/ 且无 Domain（host-only）。 */
export const SESSION_COOKIE_NAME = '__Host-guiwei_sid';

/**
 * 非 HTTPS 本机开发用 Cookie 名。
 *
 * 仅在 `SESSION_COOKIE_SECURE=false` 时使用：浏览器拒绝在 HTTP 下保存 `Secure` Cookie，
 * 而 `__Host-` 前缀又强制 Secure，两者无法同时满足。该模式只允许本机回环开发，
 * 不进入 HTTPS 部署；HTTPS 环境必须保持默认的 `__Host-` Cookie。
 */
export const INSECURE_SESSION_COOKIE_NAME = 'guiwei_sid';

/** 恢复码数量（每次生成 10 个，一次性使用）。 */
export const RECOVERY_CODE_COUNT = 10;

/**
 * 新恢复码的 secret 长度（Base32 字符）。
 *
 * 26 × 5 bit = 130 bit，高于“≥128 bit”要求；分组展示只在渲染层插入连字符，
 * 规范化后统一比较。旧 8 位码（40 bit）继续兼容校验但由迁移设置过期时间。
 */
export const RECOVERY_CODE_LENGTH = 26;

/** 恢复码哈希类型：历史 SHA-256 仅用于兼容，新码一律 Argon2id。 */
export type RecoveryCodeHashKind = 'sha256' | 'argon2id';

/** 用户码字母表（Base32，去掉 I/L/O/U 等易混字符）；32 个字符可被字节模 32 无偏映射。 */
export const USER_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

/** 用户码长度（8 × 5 bit = 40 bit，仅用于两端比对，不是 bearer token）。 */
export const USER_CODE_LENGTH = 8;

/** 配对票据有效期（毫秒）：短 TTL 是 QR 转发/QRLJacking 的主要时间边界。 */
export const PAIR_TTL_MS = 5 * 60 * 1000;

/** 配对 step-up 挑战有效期（毫秒）：手机批准只允许一次新鲜生物识别。 */
export const PAIR_CHALLENGE_TTL_MS = 60 * 1000;

/** PC 轮询建议间隔（秒）。 */
export const PAIR_POLL_INTERVAL_SECONDS = 5;

/** PC 每 IP 同时待批准票据上限（防止票据表被单来源刷爆）。 */
export const PAIR_MAX_PENDING_PER_IP = 3;

/** 注册/登录挑战有效期（毫秒）。 */
export const CHALLENGE_TTL_MS = 5 * 60 * 1000;

/** step-up 有效期（毫秒）：添加 Passkey/设置密码等敏感操作要求 5 分钟内新鲜验证。 */
export const STEP_UP_TTL_MS = 5 * 60 * 1000;

/** 用户行（`users`）。 */
export interface UserRow {
  id: string;
  login_id: string;
  display_name: string;
  timezone: string;
  status: 'active' | 'suspended' | 'deleted';
  /** 账号创建时间（账号页展示）。 */
  created_at: Date;
  /** 最近登录时间；从未登录为 null。 */
  last_login_at: Date | null;
}

/** 家庭行（`families`，settings 以松散 JSON 读取）。 */
export interface FamilyRow {
  id: string;
  name: string;
  owner_user_id: string;
  status: 'active' | 'pending_deletion' | 'deleted';
  deletion_scheduled_at: Date | null;
  settings: Record<string, unknown>;
  version: number;
  created_at: Date;
}

/** 家庭成员行（`family_members`）。 */
export interface FamilyMemberRow {
  id: string;
  family_id: string;
  user_id: string;
  role: 'owner' | 'admin' | 'editor' | 'viewer' | 'child';
  ai_enabled: boolean;
  nickname: string | null;
  joined_at: Date;
}

/** 会话行（`sessions`）。 */
export interface SessionRow {
  id: string;
  user_id: string;
  active_family_id: string | null;
  user_agent: string | null;
  ip: string | null;
  created_at: Date;
  last_seen_at: Date;
  expires_at: Date;
  revoked_at: Date | null;
  /** 登录方式（passkey/password/recovery/pair/ops_recovery/register/invite）；旧会话为 null。 */
  auth_method: string | null;
  /** 最近一次 Passkey step-up 时间；null 表示从未/已过期。 */
  step_up_at: Date | null;
  /** step-up 方式（当前仅 passkey）。 */
  step_up_method: string | null;
  /** 设备标签（UA 摘要/用户标签）；旧会话为 null。 */
  device_label: string | null;
  /** 吊销原因（登出/改密/恢复/运维恢复等）；未吊销为 null。 */
  revoked_reason: string | null;
}

/** 挑战行（`auth_challenges`）。 */
export interface ChallengeRow {
  id: string;
  challenge_hash: Buffer;
  purpose: 'register' | 'login' | 'recovery' | 'device_approve' | 'step_up' | 'passkey_add';
  user_id: string | null;
  /** 绑定上下文（配对票据 id）；登录/注册/恢复挑战为 null。 */
  context_id: string | null;
  /** 注册 begin 生成的稳定 userHandle（finish 时持久化到 users）；其它用途为 null。 */
  user_handle: Buffer | null;
  expires_at: Date;
  consumed_at: Date | null;
}

/** Passkey 行（`passkeys`）。 */
export interface PasskeyRow {
  id: string;
  user_id: string;
  credential_id: Buffer;
  public_key: Buffer;
  counter: string;
  transports: string[];
  device_name: string | null;
  /** 用户可读标签（重命名后生效）；未设置为 null。 */
  label: string | null;
  /** 凭据来源（registration/recovery/device_add/unknown）。 */
  created_via: string;
  /** 软删除时间；null 表示仍可用于登录。 */
  revoked_at: Date | null;
}

/** 邀请行（invitations，token 只存摘要）。 */
export interface InvitationRow {
  id: string;
  family_id: string;
  token_prefix: string;
  role: 'editor' | 'viewer';
  created_by: string;
  expires_at: Date;
  max_uses: number;
  used_count: number;
  revoked_at: Date | null;
  created_at: Date;
}

/** 会话上下文（由仓储 join 得到；解析器与认证服务共用）。 */
export interface AuthenticatedSession {
  sessionId: string;
  userId: string;
  familyId: string | null;
  memberId: string | null;
  role: 'owner' | 'admin' | 'editor' | 'viewer' | 'child' | null;
  /** 登录方式（旧会话为 null）。 */
  authMethod?: string | null;
  /** 最近一次 Passkey step-up 时间；null 表示从未/不可用。 */
  stepUpAt?: Date | null;
  /** step-up 方式。 */
  stepUpMethod?: string | null;
}

/** 请求元信息（审计/会话记录用）。 */
export interface RequestMeta {
  readonly ip?: string | undefined;
  readonly userAgent?: string | undefined;
  readonly requestId?: string | undefined;
}

/** 生成 URL 安全的随机 token（默认 32 字节 → 43 字符 base64url）。 */
export function generateToken(bytes = 32): string {
  return randomBytes(bytes).toString('base64url');
}

/** 计算凭据摘要（会话 token/二维码 secret/历史 SHA-256 恢复码只存摘要，不存明文）。 */
export function hashSecret(value: string): Buffer {
  return createHash('sha256').update(value, 'utf8').digest();
}

/**
 * 生成恢复码：26 位 Base32（约 130 bit）按 4 位分组，规范化后不区分大小写。
 *
 * 使用 `randomBytes(26)` 逐字节取模：字母表长度 32 整除 256，不存在模偏置。
 */
export function generateRecoveryCode(): string {
  const bytes = randomBytes(RECOVERY_CODE_LENGTH);
  let code = '';
  for (let index = 0; index < RECOVERY_CODE_LENGTH; index += 1) {
    code += USER_CODE_ALPHABET[bytes[index]! % USER_CODE_ALPHABET.length];
    if (index % 4 === 3 && index !== RECOVERY_CODE_LENGTH - 1) {
      code += '-';
    }
  }
  return code;
}

/**
 * 生成 8 位 Base32 用户码，形如 `ABCD-EFGH`。
 *
 * 用户码只用于 PC/手机两端人工比对与手机手动输入，不是 bearer token；
 * 安全边界由 5 分钟 TTL、限流和手机 UV step-up 提供。
 */
export function generateUserCode(): string {
  const bytes = randomBytes(USER_CODE_LENGTH);
  let code = '';
  for (let index = 0; index < USER_CODE_LENGTH; index += 1) {
    code += USER_CODE_ALPHABET[bytes[index]! % USER_CODE_ALPHABET.length];
    if (index === 3) {
      code += '-';
    }
  }
  return code;
}

/** 用户码规范化：去连字符/空白并转大写（手机输入与比对共用）。 */
export function normalizeUserCode(code: string): string {
  return code.replace(/[\s-]/gu, '').toUpperCase();
}

/**
 * 用户码展示格式：8 位规范码插入连字符（`ABCD-EFGH`）。
 *
 * @param code 已规范化或带分隔符的用户码。
 * @returns 4-4 分组；长度不为 8 时原样返回规范化结果，交由 schema 拒绝。
 */
export function formatUserCode(code: string): string {
  const normalized = normalizeUserCode(code);
  return normalized.length === USER_CODE_LENGTH
    ? `${normalized.slice(0, 4)}-${normalized.slice(4)}`
    : normalized;
}

/**
 * 生成稳定 WebAuthn userHandle（16 字节）。
 *
 * 在注册 begin 时生成并写入 challenge，finish 时持久化到 users；同一账号后续新增 Passkey
 * 复用该值，使系统凭据选择器把多个凭据归到同一个账号。不得从 loginId/user id 推导。
 */
export function generateUserHandle(): Buffer {
  return randomBytes(16);
}

/** 恢复码规范化：去连字符/空白并转大写，作为摘要输入。 */
export function normalizeRecoveryCode(code: string): string {
  return code.replace(/[\s-]/gu, '').toUpperCase();
}

/** 生成新的 UUID 主键（挑战/会话等）。 */
export function newId(): string {
  return randomUUID();
}

/** 挑战的 WebAuthn challenge 值：由挑战 id 的 16 字节派生并 base64url 编码。 */
export function challengeFromId(challengeId: string): string {
  const hex = challengeId.replace(/-/gu, '');
  return Buffer.from(hex, 'hex').toString('base64url');
}

/** 会话 Cookie 安全选项。 */
export interface SessionCookieOptions {
  /** 是否使用 Secure + `__Host-` 前缀；默认 true，仅本机 HTTP 开发显式关闭。 */
  readonly secure?: boolean;
}

/** 按安全模式选择会话 Cookie 名。 */
export function sessionCookieName(secure = true): string {
  return secure ? SESSION_COOKIE_NAME : INSECURE_SESSION_COOKIE_NAME;
}

/**
 * 会话过期时间。
 *
 * @param now 续期时刻（创建会话时等于创建时间）。
 * @param ttlDays 闲置/滑动有效期（天）。
 * @param absoluteDays 绝对有效期（天）；提供时与 `createdAt + absoluteDays` 取较早者。
 * @param createdAt 会话创建时间；省略时等于 `now`（仅用于纯滑动场景）。
 * @returns 下次过期时间；绝对上限当前已过时不晚于绝对上限。
 */
export function sessionExpiresAt(
  now: Date,
  ttlDays: number,
  absoluteDays?: number,
  createdAt: Date = now,
): Date {
  const sliding = now.getTime() + ttlDays * 24 * 60 * 60 * 1000;
  if (absoluteDays === undefined) {
    return new Date(sliding);
  }
  const absolute = createdAt.getTime() + absoluteDays * 24 * 60 * 60 * 1000;
  return new Date(Math.min(sliding, absolute));
}

/**
 * 构造 Set-Cookie 头。
 *
 * @param token 会话令牌明文（只在 Cookie 中出现）。
 * @param expiresAt 过期时间（绝对上限已在签发/续期时计入）。
 * @param options 安全模式；默认 Secure + `__Host-` 前缀，仅本机 HTTP 开发传 `secure:false`。
 * @returns `Set-Cookie` 头值；包含 HttpOnly、SameSite=Lax、Path=/，Secure 模式无 Domain。
 */
export function buildSessionCookie(
  token: string,
  expiresAt: Date,
  options: SessionCookieOptions = {},
): string {
  const secure = options.secure !== false;
  const attributes = [
    `${sessionCookieName(secure)}=${token}`,
    'Path=/',
    'HttpOnly',
    ...(secure ? ['Secure'] : []),
    'SameSite=Lax',
    `Expires=${expiresAt.toUTCString()}`,
    `Max-Age=${Math.max(0, Math.floor((expiresAt.getTime() - Date.now()) / 1000))}`,
  ];
  return attributes.join('; ');
}

/**
 * 构造清除会话 Cookie 的头（登出/吊销）。
 *
 * @param options 安全模式；必须与签发时一致，否则不会清除实际 Cookie。
 * @returns `Set-Cookie` 头值，`Max-Age=0`。
 */
export function buildClearSessionCookie(options: SessionCookieOptions = {}): string {
  const secure = options.secure !== false;
  return `${sessionCookieName(secure)}=; Path=/; HttpOnly;${secure ? ' Secure;' : ''} SameSite=Lax; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT`;
}

/**
 * 从 Cookie 头解析会话 token。
 *
 * @param cookieHeader 原始 Cookie 头。
 * @param options 安全模式；默认只接受 `__Host-guiwei_sid`，避免子域注入的非前缀 Cookie
 *   在 HTTPS 部署中被当作会话。
 * @returns 会话令牌；缺失/空值/格式异常返回 undefined。
 */
export function readSessionCookie(
  cookieHeader: string | undefined,
  options: SessionCookieOptions = {},
): string | undefined {
  if (cookieHeader === undefined) {
    return undefined;
  }
  const expected = sessionCookieName(options.secure !== false);
  for (const part of cookieHeader.split(';')) {
    const index = part.indexOf('=');
    if (index < 0) {
      continue;
    }
    if (part.slice(0, index).trim() === expected) {
      const value = part.slice(index + 1).trim();
      return value.length > 0 ? value : undefined;
    }
  }
  return undefined;
}

/** 展示名的稳定派生色（成员头像/颜色不在表中单独存列）。 */
export function deriveMemberColor(displayName: string): string {
  const palette = ['#8C6A4F', '#4F6A8C', '#6A8C4F', '#8C4F6A', '#4F8C7A', '#7A4F8C'];
  let hash = 0;
  for (const char of displayName) {
    hash = (hash * 31 + char.codePointAt(0)!) >>> 0;
  }
  return palette[hash % palette.length]!;
}

/** 展示名首字符（用于头像占位，支持 CJK/emoji 不截断码点）。 */
export function deriveMemberInitial(displayName: string): string {
  return [...displayName.trim()][0] ?? '?';
}
