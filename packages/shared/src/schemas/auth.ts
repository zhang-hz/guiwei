/**
 * 认证域 DTO（data-and-api §7.1）。
 *
 * 职责：Passkey 优先 + 密码兜底 + 恢复码的注册/登录/邀请接受/会话契约；
 * 请求体一律严格对象（未知字段 422），响应体只由服务端产生。
 *
 * 权威文档：`docs/architecture/implementation/data-and-api.md` §7.1（认证端点）、§6.1（校验约定）、
 * §6.3（幂等：邀请接受与恢复码变更必填 Idempotency-Key）；`docs/architecture/backend/auth-and-security.md` §5。
 *
 * 约束：`WebAuthnOptions`/`credential` 为 @simplewebauthn 的 JSON 透传，服务端校验签名后才可信；
 * 会话 Cookie 永不进入响应体；恢复码明文只在注册/邀请接受时返回一次。
 */
import { z } from 'zod';

import '../zod-config.js';

import { ApiRole } from '../enums.js';
import { Timestamp } from './common.js';

/** 注册开始请求；`inviteToken` 存在时走受邀路径，否则在部署尚无家庭时进入 bootstrap。 */
export const RegisterBeginRequest = z.strictObject({
  /** 邀请 token（受邀加入时必填，≥16 字符）。 */
  inviteToken: z.string().min(16).optional(),
  /** 初始展示名（可选；受邀路径可在 finish/accept 再补）。 */
  displayName: z.string().trim().min(1).max(40).optional(),
  /**
   * 用户名（可选）：仅用于认证器选择器展示可读账号名，不参与本次挑战的账号绑定；
   * 真正持久化与唯一性校验在 finish/accept。
   */
  loginId: z.string().trim().min(3).max(40).optional(),
});
/** {@link RegisterBeginRequest} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type RegisterBeginRequest = z.infer<typeof RegisterBeginRequest>;

/** WebAuthn 选项 JSON 透传（PublicKeyCredentialCreationOptionsJSON / RequestOptionsJSON）。 */
export const WebAuthnOptions = z.record(z.string(), z.unknown());
/** {@link WebAuthnOptions} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type WebAuthnOptions = z.infer<typeof WebAuthnOptions>;

/** 注册开始响应；`bootstrap=true` 表示首家庭初始化路径。 */
export const RegisterBeginResponse = z.object({
  /** 挑战 id（对应 `auth_challenges`，一次一用）。 */
  challengeId: z.string(),
  /** WebAuthn 创建选项 JSON。 */
  options: WebAuthnOptions,
  /** `true` = 部署首家庭初始化（无邀请）；`false` = 受邀加入路径。 */
  bootstrap: z.boolean(),
  /** 挑战过期时间（UTC）。 */
  expiresAt: Timestamp,
});
/** {@link RegisterBeginResponse} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type RegisterBeginResponse = z.infer<typeof RegisterBeginResponse>;

/** 注册完成请求（Passkey 凭证 + 账号信息）。 */
export const RegisterFinishRequest = z.strictObject({
  /** 注册开始返回的挑战 id。 */
  challengeId: z.string(),
  /** WebAuthn 注册凭据 JSON。 */
  credential: z.record(z.string(), z.unknown()),
  /** 展示名（1–40 字符）。 */
  displayName: z.string().trim().min(1).max(40),
  /** 登录标识（3–40 字符，实例内唯一，大小写不敏感；创建后不可自助修改）。 */
  loginId: z.string().trim().min(3).max(40),
  /**
   * 登录密码（12–128 字符）。
   *
   * 首次部署注册必须设置：用户名+密码是唯一不依赖设备生态的跨客户端凭据；
   * 服务端使用 Argon2id 保存，并拒绝常见密码/纯重复字符。旧客户端缺少该字段时 422。
   */
  password: z.string().min(12).max(128),
});
/** {@link RegisterFinishRequest} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type RegisterFinishRequest = z.infer<typeof RegisterFinishRequest>;

/** 受邀接受请求：合并注册、凭证、成员与会话；新用户必须提供 Passkey 凭证。 */
export const InviteAcceptRequest = z.strictObject({
  /** 展示名（可选，缺省用邀请信息）。 */
  displayName: z.string().trim().min(1).max(40).optional(),
  /** 登录标识（新用户可选）。 */
  loginId: z.string().trim().min(3).max(40).optional(),
  /**
   * 密码兜底（12–128 字符）。
   *
   * 新用户接受邀请必须设置；已登录用户用会话身份加入时可省略（密码字段被忽略）。
   * 服务层按分支强制，schema 保持可选以兼容旧客户端的空提交形状。
   */
  password: z.string().min(12).max(128).optional(),
  /** Passkey 挑战 id（新用户必填）。 */
  challengeId: z.string().optional(),
  /** WebAuthn 注册凭据 JSON（新用户必填）。 */
  credential: z.record(z.string(), z.unknown()).optional(),
});
/** {@link InviteAcceptRequest} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type InviteAcceptRequest = z.infer<typeof InviteAcceptRequest>;

/** Passkey 登录开始请求；`loginId` 缺省时由认证器发现式登录。 */
export const PasskeyBeginRequest = z.strictObject({
  /** 登录标识（可选）。 */
  loginId: z.string().trim().optional(),
});
/** {@link PasskeyBeginRequest} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type PasskeyBeginRequest = z.infer<typeof PasskeyBeginRequest>;

/** Passkey 登录开始响应。 */
export const PasskeyBeginResponse = z.object({
  /** 挑战 id。 */
  challengeId: z.string(),
  /** WebAuthn 请求选项 JSON。 */
  options: WebAuthnOptions,
  /** 挑战过期时间（UTC）。 */
  expiresAt: Timestamp,
});
/** {@link PasskeyBeginResponse} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type PasskeyBeginResponse = z.infer<typeof PasskeyBeginResponse>;

/** Passkey 登录完成请求。 */
export const PasskeyFinishRequest = z.strictObject({
  /** 挑战 id。 */
  challengeId: z.string(),
  /** WebAuthn 断言凭据 JSON。 */
  credential: z.record(z.string(), z.unknown()),
});
/** {@link PasskeyFinishRequest} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type PasskeyFinishRequest = z.infer<typeof PasskeyFinishRequest>;

/** 密码登录请求（兜底路径）。 */
export const PasswordLoginRequest = z.strictObject({
  /** 登录标识（≥3 字符）。 */
  loginId: z.string().trim().min(3),
  /** 密码（≥1 字符；错误统一返回 INVALID_CREDENTIALS）。 */
  password: z.string().min(1),
});
/** {@link PasswordLoginRequest} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type PasswordLoginRequest = z.infer<typeof PasswordLoginRequest>;

/** 恢复码换新 Passkey 开始请求；恢复码只校验不消费，真正消费在 change 事务内完成。 */
export const RecoveryPasskeyBeginRequest = z.strictObject({
  /** 登录标识。 */
  loginId: z.string().trim().min(3),
  /** 一次性恢复码（≥8 字符；begin 只校验有效性与未使用，不改状态）。 */
  recoveryCode: z.string().trim().min(8),
});
/** {@link RecoveryPasskeyBeginRequest} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type RecoveryPasskeyBeginRequest = z.infer<typeof RecoveryPasskeyBeginRequest>;

/** 恢复码换新 Passkey 开始响应（与注册 begin 同构；挑战 purpose 固定为 `recovery`）。 */
export const RecoveryPasskeyBeginResponse = z.object({
  /** 挑战 id（一次一用，供 change 的 `newPasskey.challengeId` 提交）。 */
  challengeId: z.string(),
  /** WebAuthn 创建选项 JSON。 */
  options: WebAuthnOptions,
  /** 挑战过期时间（UTC）。 */
  expiresAt: Timestamp,
});
/** {@link RecoveryPasskeyBeginResponse} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type RecoveryPasskeyBeginResponse = z.infer<typeof RecoveryPasskeyBeginResponse>;
/** 恢复码换新密码/新 Passkey 请求（幂等键必填）。 */
export const RecoveryChangeRequest = z.strictObject({
  /** 登录标识。 */
  loginId: z.string().trim().min(3),
  /** 一次性恢复码（≥8 字符，仅提交一次）。 */
  recoveryCode: z.string().trim().min(8),
  /** 新密码（12–128 字符）。 */
  newPassword: z.string().min(12).max(128),
  /** 可选：同时注册的新 Passkey；`challengeId` 由 `POST /auth/recovery/passkey/begin` 签发（purpose=`recovery`）。 */
  newPasskey: z
    .strictObject({ challengeId: z.string(), credential: z.record(z.string(), z.unknown()) })
    .optional(),
});
/** {@link RecoveryChangeRequest} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type RecoveryChangeRequest = z.infer<typeof RecoveryChangeRequest>;

/** 恢复码响应；明文仅本次返回（10 个一次性码）。 */
export const RecoveryCodesResponse = z.object({
  /** 10 个一次性恢复码。 */
  codes: z.array(z.string()).length(10),
});
/** {@link RecoveryCodesResponse} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type RecoveryCodesResponse = z.infer<typeof RecoveryCodesResponse>;

/**
 * 修改密码请求（二选一验证当前身份）：当前密码或一次性恢复码 + 新密码。
 *
 * 端点引用：`POST /auth/password/change`。成功后必须吊销除当前会话外的其它会话（204）。
 * 两种验证方式互斥，同体同时出现两种方式按 422 处理。
 */
export const ChangePasswordRequest = z.union([
  z.strictObject({
    /** 当前密码（1–128 字符）。 */
    currentPassword: z.string().min(1).max(128),
    /** 新密码（12–128 字符）。 */
    newPassword: z.string().min(12).max(128),
  }),
  z.strictObject({
    /** 一次性恢复码（≥8 字符）。 */
    recoveryCode: z.string().trim().min(8),
    /** 新密码（12–128 字符）。 */
    newPassword: z.string().min(12).max(128),
  }),
  z.strictObject({
    /**
     * 无密码账号首次设置密码：只提交新密码，要求当前会话在 5 分钟内完成 Passkey step-up。
     *
     * 验证失败返回 403 FORBIDDEN（detail 明确“需要重新验证身份”），不消耗恢复码。
     */
    newPassword: z.string().min(12).max(128),
  }),
]);
/** {@link ChangePasswordRequest} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type ChangePasswordRequest = z.infer<typeof ChangePasswordRequest>;

/**
 * Passkey 凭证摘要（管理列表用；**绝不返回公钥或凭据私密数据**）。
 *
 * 端点引用：`GET /auth/passkeys`。
 */
export const PasskeySummary = z.object({
  /** 凭证 id（服务端生成，撤销时使用）。 */
  id: z.string(),
  /** 设备展示名（用户可改，缺省为认证器默认名）。 */
  deviceName: z.string(),
  /** 注册时间（UTC）。 */
  createdAt: Timestamp,
  /** 最近使用时间（UTC）；从未使用为 `null`。 */
  lastUsedAt: Timestamp.nullable(),
  /** 认证器传输方式（如 `usb`/`nfc`/`ble`/`hybrid`/`internal`）。 */
  transports: z.array(z.string().max(20)).max(8),
  /** 是否支持/已启用备份（对应 WebAuthn `backupEligible`/`backupState`）。 */
  backupEligible: z.boolean(),
  /** 用户可读标签；未命名时服务端回退到认证器默认名。 */
  label: z.string().nullable().optional(),
  /** 凭据来源：注册/恢复/登录后添加/历史数据。 */
  createdVia: z.enum(['registration', 'recovery', 'device_add', 'unknown']).optional(),
});
/** {@link PasskeySummary} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type PasskeySummary = z.infer<typeof PasskeySummary>;

/** 单条 Passkey 变更响应（添加/重命名；不返回公钥）。 */
export const PasskeyResponse = z.object({
  /** 变更后的 Passkey 摘要。 */
  passkey: PasskeySummary,
});
/** {@link PasskeyResponse} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type PasskeyResponse = z.infer<typeof PasskeyResponse>;

/** Passkey 列表响应（不返回公钥）。 */
export const PasskeyListResponse = z.object({
  /** 当前用户的 Passkey 凭证列表。 */
  passkeys: z.array(PasskeySummary),
});
/** {@link PasskeyListResponse} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type PasskeyListResponse = z.infer<typeof PasskeyListResponse>;

/** Passkey 凭证 id 路径参数。 */
export const PasskeyIdParams = z.strictObject({
  /** 凭证 id。 */
  id: z.string(),
});
/** {@link PasskeyIdParams} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type PasskeyIdParams = z.infer<typeof PasskeyIdParams>;

/**
 * 撤销 Passkey 的查询参数。
 *
 * 安全策略：删除后若将无任何可用认证因子（无其它 Passkey 且未设置密码），必须携带有效
 * `recoveryCode` 做二次验证，否则 422 `VALIDATION_FAILED`；恢复码错误 401 `INVALID_CREDENTIALS`。
 */
export const DeletePasskeyQuery = z.strictObject({
  /** 恢复码（删除最后一个认证因子时必填）。 */
  recoveryCode: z.string().trim().min(8).optional(),
});
/** {@link DeletePasskeyQuery} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type DeletePasskeyQuery = z.infer<typeof DeletePasskeyQuery>;

/** 登出全部设备请求；保留当前设备（默认）以避免把调用者一并登出。 */
export const RevokeAllSessionsRequest = z.strictObject({
  /** 是否保留当前会话（默认 `true`；`false` 表示含当前设备全部吊销）。 */
  keepCurrent: z.boolean().default(true),
});
/** {@link RevokeAllSessionsRequest} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type RevokeAllSessionsRequest = z.infer<typeof RevokeAllSessionsRequest>;

/** 登出全部设备响应。 */
export const SessionRevokeAllResponse = z.object({
  /** 实际吊销的会话数（不含保留的当前会话）。 */
  revoked: z.number().int().nonnegative(),
});
/** {@link SessionRevokeAllResponse} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type SessionRevokeAllResponse = z.infer<typeof SessionRevokeAllResponse>;

/**
 * 恢复码轮换请求（二选一验证当前身份）：当前密码或当前有效恢复码。
 *
 * 端点引用：`POST /auth/recovery-codes/rotate`。成功后旧恢复码全部失效并返回新 10 组明文；
 * 不自动吊销会话（需要强制登出用 `POST /auth/sessions/revoke-all`）。
 */
export const RotateRecoveryCodesRequest = z.union([
  z.strictObject({
    /** 当前密码（1–128 字符）。 */
    password: z.string().min(1).max(128),
  }),
  z.strictObject({
    /** 当前有效恢复码（≥8 字符）。 */
    recoveryCode: z.string().trim().min(8),
  }),
]);
/** {@link RotateRecoveryCodesRequest} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type RotateRecoveryCodesRequest = z.infer<typeof RotateRecoveryCodesRequest>;
/** 家庭摘要（会话响应内嵌）；`role` 不含历史兼容值 `child`。 */
export const FamilySummary = z.object({
  /** 家庭 id。 */
  id: z.string(),
  /** 家庭名称。 */
  name: z.string(),
  /** 当前成员在家庭中的角色。 */
  role: ApiRole,
  /** 家庭 owner 的 user id。 */
  ownerUserId: z.string(),
});
/** {@link FamilySummary} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type FamilySummary = z.infer<typeof FamilySummary>;

/** 会话响应：当前会话、用户、家庭摘要、能力开关与（首次的）恢复码。 */
export const SessionResponse = z.object({
  /** 当前会话信息。 */
  session: z.object({
    /** 会话 id。 */
    id: z.string(),
    /** 创建时间（UTC）。 */
    createdAt: Timestamp,
    /** 过期时间（UTC）。 */
    expiresAt: Timestamp,
    /** 登录方式（passkey/password/recovery/pair/ops_recovery/register/invite）；旧会话为 null。 */
    authMethod: z.string().nullable().optional(),
    /** 设备标签（UA 摘要）；旧会话为 null。 */
    deviceLabel: z.string().nullable().optional(),
  }),
  /** 当前用户信息。 */
  user: z.object({
    /** 用户 id。 */
    id: z.string(),
    /** 登录标识。 */
    loginId: z.string(),
    /** 展示名。 */
    displayName: z.string(),
    /** 个人时区（仅客户端默认展示；家庭提醒以家庭时区为准）。 */
    timezone: z.string(),
  }),
  /** 家庭摘要；尚无家庭时为 null。 */
  family: FamilySummary.nullable(),
  /** 服务端能力开关：部署/家庭/成员三层开关的合成结果。 */
  features: z.object({
    /** 部署与家庭级 AI 是否开启。 */
    aiEnabled: z.boolean(),
    /** 当前成员是否获得 AI 可用性（管理员授予）。 */
    aiAvailable: z.boolean(),
    /** 第三方商品目录是否可用。 */
    catalogEnabled: z.boolean(),
    /** 模型工作室是否可用（家庭生成开关）。 */
    modelStudio: z.boolean(),
  }),
  /** 恢复码明文：仅注册完成/受邀接受首次返回一次。 */
  recoveryCodes: z.array(z.string()).length(10).optional(),
  /** 剩余可用恢复码数量（不返回明文时展示）。 */
  recoveryCodesRemaining: z.number().int().optional(),
});
/** {@link SessionResponse} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type SessionResponse = z.infer<typeof SessionResponse>;

/** 邀请预览响应（公开端点，仅暴露最低必要信息）。 */
export const InvitePreviewResponse = z.object({
  /** 家庭名称。 */
  familyName: z.string(),
  /** 邀请授予的角色。 */
  role: z.enum(['editor', 'viewer']),
  /** 是否仍可接受。 */
  valid: z.boolean(),
  /** 无效原因；有效时为 null。 */
  reason: z.enum(['expired', 'exhausted', 'revoked']).nullable(),
  /** 过期时间（UTC）。 */
  expiresAt: Timestamp,
  /** 邀请人展示名。 */
  inviterName: z.string(),
});
/** {@link InvitePreviewResponse} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type InvitePreviewResponse = z.infer<typeof InvitePreviewResponse>;

/** 会话列表响应（仅当前用户自己的会话）。 */
export const SessionListResponse = z.object({
  /** 会话条目。 */
  items: z.array(
    z.object({
      /** 会话 id。 */
      id: z.string(),
      /** 是否为当前会话。 */
      current: z.boolean(),
      /** User-Agent（可空）。 */
      userAgent: z.string().nullable(),
      /** IP 摘要（脱敏展示）。 */
      ipSummary: z.string().nullable(),
      /** 创建时间（UTC）。 */
      createdAt: Timestamp,
      /** 最近活跃时间（UTC）。 */
      lastSeenAt: Timestamp,
      /** 过期时间（UTC）。 */
      expiresAt: Timestamp,
      /** 登录方式；旧会话为 null。 */
      authMethod: z.string().nullable().optional(),
      /** 设备标签（UA 摘要；历史行为可能是原始 UA，展示前必须走回退链）。 */
      deviceLabel: z.string().nullable().optional(),
      /**
       * 友好设备名（服务端回退链：用户标签 → UA 摘要 → 无法识别文案）。
       *
       * 旧服务端可能缺省；客户端必须用 UA 摘要兜底，不得直接展示 `deviceLabel`。
       */
      deviceName: z.string().optional(),
      /** 设备类型；用于分组与图标语义。 */
      deviceKind: z.enum(['phone', 'tablet', 'desktop', 'unknown']).optional(),
    }),
  ),
});
/** {@link SessionListResponse} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type SessionListResponse = z.infer<typeof SessionListResponse>;

/** 邀请 token 路径参数。 */
export const InviteTokenParams = z.strictObject({
  /** 邀请 token（URL 路径段，明文只在创建时返回一次）。 */
  token: z.string().min(16),
});
/** {@link InviteTokenParams} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type InviteTokenParams = z.infer<typeof InviteTokenParams>;

/** 会话 id 路径参数（仅自己）。 */
export const SessionIdParams = z.strictObject({
  /** 会话 id。 */
  id: z.string(),
});
/** {@link SessionIdParams} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type SessionIdParams = z.infer<typeof SessionIdParams>;

/**
 * PC 扫码登录：开始配对请求。
 *
 * PC 为未登录设备，只能发起一次性配对票据；服务端从请求元信息采集设备上下文，
 * 客户端可补充一个仅用于手机端展示的标签（不参与认证）。
 */
export const PairStartRequest = z.strictObject({
  /** PC 自定义标签（可选，手机端展示用；不参与认证）。 */
  clientLabel: z.string().trim().min(1).max(60).optional(),
});
/** {@link PairStartRequest} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type PairStartRequest = z.infer<typeof PairStartRequest>;

/** PC 扫码登录：开始配对响应（二维码与一次性轮询凭证只返回一次）。 */
export const PairStartResponse = z.object({
  /** 配对票据 id（仅用于定位，不是凭证）。 */
  pairId: z.uuid(),
  /** 轮询凭证（PC 只在内存持有，通过 `X-Pair-Poll-Token` 头发送）。 */
  pollToken: z.string().min(32),
  /** 8 位 Base32 用户码（两端比对，不是 bearer token）。 */
  userCode: z.string().regex(/^[A-Z2-9]{4}-[A-Z2-9]{4}$/u),
  /** 二维码内容（本站 `/pair` URL，secret 只在 fragment）。 */
  qrPayload: z.string().min(32).max(1024),
  /** 服务端生成的二维码 PNG data URL。 */
  qrDataUrl: z.string().min(32).max(200_000),
  /** 票据过期时间（UTC）。 */
  expiresAt: Timestamp,
  /** 建议轮询间隔（秒）。 */
  intervalSeconds: z.number().int().min(1).max(60),
});
/** {@link PairStartResponse} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type PairStartResponse = z.infer<typeof PairStartResponse>;

/** 配对票据 id 路径参数。 */
export const PairStatusParams = z.strictObject({
  /** 配对票据 id。 */
  pairId: z.uuid(),
});
/** {@link PairStatusParams} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type PairStatusParams = z.infer<typeof PairStatusParams>;

/** PC 轮询：待批准状态（202）。 */
export const PairPendingResponse = z.object({
  /** 固定为 pending；approved/denied/expired/consumed 不返回该结构。 */
  status: z.literal('pending'),
  /** 票据过期时间（UTC）。 */
  expiresAt: Timestamp,
  /** 建议轮询间隔（秒）。 */
  intervalSeconds: z.number().int().min(1).max(60),
});
/** {@link PairPendingResponse} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type PairPendingResponse = z.infer<typeof PairPendingResponse>;

/** 手机上展示的 PC 上下文（不含精确 IP）。 */
export const PairPcContext = z.object({
  /** PC 标签（用户可读）。 */
  label: z.string().max(120),
  /** 浏览器/系统摘要（服务端从 UA 归一化）。 */
  userAgentSummary: z.string().max(120),
  /** 脱敏 IP 摘要（不展示精确地址）。 */
  ipSummary: z.string().nullable(),
  /** 发起时间（UTC）。 */
  requestedAt: Timestamp,
});
/** {@link PairPcContext} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type PairPcContext = z.infer<typeof PairPcContext>;

/** 手机校验二维码：请求体（secret 来自 URL fragment，不进 query/log）。 */
export const PairInspectRequest = z.strictObject({
  /** 32 字节二维码 secret 的 base64url 形式。 */
  qrSecret: z.string().min(32).max(128),
  /** 二维码携带的用户码（规范化后比对）。 */
  userCode: z.string().trim().min(8).max(16),
});
/** {@link PairInspectRequest} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type PairInspectRequest = z.infer<typeof PairInspectRequest>;

/** 手机校验二维码：响应（含 PC 上下文与一次 step-up 挑战）。 */
export const PairInspectResponse = z.object({
  /** 配对票据 id（后续 approve/deny 使用）。 */
  pairId: z.uuid(),
  /** 两端比对的用户码（服务端规范化输出）。 */
  userCode: z.string(),
  /** PC 上下文（供用户核对）。 */
  pcContext: PairPcContext,
  /** 票据过期时间（UTC）。 */
  expiresAt: Timestamp,
  /** step-up 挑战 id（purpose=device_approve，绑定 pairId）。 */
  challengeId: z.string(),
  /** WebAuthn 断言选项（UV required）。 */
  options: WebAuthnOptions,
  /** step-up 挑战过期时间（UTC）。 */
  challengeExpiresAt: Timestamp,
});
/** {@link PairInspectResponse} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type PairInspectResponse = z.infer<typeof PairInspectResponse>;

/** 手机批准登录：请求体（pairId + userCode + 已完成的 step-up 断言）。 */
export const PairApproveRequest = z.strictObject({
  /** 配对票据 id。 */
  pairId: z.uuid(),
  /**
   * 二维码 secret（扫码路径必填，与 inspect 相同）。
   *
   * 相机被拒的用户码兜底路径省略该字段：批准的凭据是 `claim` 返回的一次性 step-up 挑战
   * （绑定 pairId + 用户 id），服务端不把「知道用户码」当作唯一凭据。
   */
  qrSecret: z.string().min(32).max(128).optional(),
  /** 用户码（与服务端票据一致）。 */
  userCode: z.string().trim().min(8).max(16),
  /** inspect 返回的 step-up 挑战 id。 */
  challengeId: z.string(),
  /** WebAuthn 断言凭据 JSON（UV 必须为 true）。 */
  credential: z.record(z.string(), z.unknown()),
});
/** {@link PairApproveRequest} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type PairApproveRequest = z.infer<typeof PairApproveRequest>;

/** 手机批准登录：响应。 */
export const PairApproveResponse = z.object({
  /** 固定为 approved。 */
  status: z.literal('approved'),
  /** 两端比对过的用户码。 */
  userCode: z.string(),
});
/** {@link PairApproveResponse} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type PairApproveResponse = z.infer<typeof PairApproveResponse>;

/**
 * 手机拒绝登录：请求体（绑定 userCode，避免任意会话拒绝他人票据）。
 *
 * 扫码路径同时携带 `qrSecret`；用户码兜底路径仅携带 `pairId + userCode`。
 */
export const PairDenyRequest = z.strictObject({
  /** 配对票据 id。 */
  pairId: z.uuid(),
  /** 二维码 secret（扫码路径必填；用户码兜底路径省略）。 */
  qrSecret: z.string().min(32).max(128).optional(),
  /** 用户码。 */
  userCode: z.string().trim().min(8).max(16),
});
/** {@link PairDenyRequest} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type PairDenyRequest = z.infer<typeof PairDenyRequest>;

/**
 * 登录后添加 Passkey：开始请求。
 *
 * 端点引用：`POST /auth/passkeys/begin`（需已登录 + step-up）。
 * `currentPassword` 仅在会话没有新鲜 Passkey step-up 时用于重验，验证成功即写入会话 step-up。
 */
export const AddPasskeyBeginRequest = z.strictObject({
  /** 当前密码（可选；与新鲜 Passkey step-up 二选一）。 */
  currentPassword: z.string().min(1).max(128).optional(),
});
/** {@link AddPasskeyBeginRequest} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type AddPasskeyBeginRequest = z.infer<typeof AddPasskeyBeginRequest>;

/** 登录后添加 Passkey：开始响应（与登录 begin 同构，挑战 purpose=`passkey_add`）。 */
export const AddPasskeyBeginResponse = z.object({
  /** 挑战 id（一次一用）。 */
  challengeId: z.string(),
  /** WebAuthn 创建选项 JSON（含 excludeCredentials）。 */
  options: WebAuthnOptions,
  /** 挑战过期时间（UTC）。 */
  expiresAt: Timestamp,
});
/** {@link AddPasskeyBeginResponse} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type AddPasskeyBeginResponse = z.infer<typeof AddPasskeyBeginResponse>;

/** 登录后添加 Passkey：完成请求。 */
export const AddPasskeyFinishRequest = z.strictObject({
  /** 挑战 id。 */
  challengeId: z.string(),
  /** WebAuthn 注册凭据 JSON。 */
  credential: z.record(z.string(), z.unknown()),
  /** 用户可读设备标签（如「这台 Windows 电脑」）；省略时使用认证器默认名。 */
  label: z.string().trim().min(1).max(60).optional(),
});
/** {@link AddPasskeyFinishRequest} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type AddPasskeyFinishRequest = z.infer<typeof AddPasskeyFinishRequest>;

/** 重命名 Passkey 标签请求。 */
export const RenamePasskeyRequest = z.strictObject({
  /** 新标签（1–60 字符）。 */
  label: z.string().trim().min(1).max(60),
});
/** {@link RenamePasskeyRequest} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type RenamePasskeyRequest = z.infer<typeof RenamePasskeyRequest>;

/** Passkey step-up 开始响应。 */
export const StepUpBeginResponse = z.object({
  /** 挑战 id（purpose=`step_up`）。 */
  challengeId: z.string(),
  /** WebAuthn 断言选项 JSON（UV required，allowCredentials=本人 Passkey）。 */
  options: WebAuthnOptions,
  /** 挑战过期时间（UTC）。 */
  expiresAt: Timestamp,
});
/** {@link StepUpBeginResponse} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type StepUpBeginResponse = z.infer<typeof StepUpBeginResponse>;

/** Passkey step-up 完成请求。 */
export const StepUpFinishRequest = z.strictObject({
  /** 挑战 id。 */
  challengeId: z.string(),
  /** WebAuthn 断言凭据 JSON。 */
  credential: z.record(z.string(), z.unknown()),
});
/** {@link StepUpFinishRequest} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type StepUpFinishRequest = z.infer<typeof StepUpFinishRequest>;

/** Passkey step-up 完成响应。 */
export const StepUpFinishResponse = z.object({
  /** 本次 step-up 生效时间（UTC）；5 分钟内可执行敏感操作。 */
  stepUpAt: Timestamp,
});
/** {@link StepUpFinishResponse} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type StepUpFinishResponse = z.infer<typeof StepUpFinishResponse>;

/** 账号页安全摘要（`GET /auth/account`；仅本人会话可见）。 */
export const AccountResponse = z.object({
  /** 账号身份信息。 */
  user: z.object({
    /** 用户 id。 */
    id: z.string(),
    /** 用户名（创建后不可自助修改）。 */
    loginId: z.string(),
    /** 家庭内展示名。 */
    displayName: z.string(),
    /** 账号创建时间（UTC）。 */
    createdAt: Timestamp,
    /** 最近登录时间（UTC）；从未登录为 null。 */
    lastLoginAt: Timestamp.nullable(),
    /** 账号状态。 */
    status: z.enum(['active', 'suspended', 'deleted']),
  }),
  /** 当前家庭摘要；无家庭为 null。 */
  family: FamilySummary.nullable(),
  /**
   * 展示用家庭时区（IANA 名）。
   *
   * 取自家庭设置；无家庭时回退用户个人时区。账号页的时间必须按此时区展示；
   * 旧服务端可能缺省，客户端回退到会话用户时区。
   */
  timezone: z.string().optional(),
  /** 是否已设置密码（跨客户端兜底凭据）。 */
  passwordSet: z.boolean(),
  /** Passkey 摘要列表（不含公钥）。 */
  passkeys: z.array(PasskeySummary),
  /** 会话摘要列表（不含 token）。 */
  sessions: z.array(
    z.object({
      /** 会话 id。 */
      id: z.string(),
      /** 是否当前会话。 */
      current: z.boolean(),
      /** 登录方式；旧会话为 null。 */
      authMethod: z.string().nullable(),
      /** 设备标签/UA 摘要（历史行为可能是原始 UA，展示前必须走回退链）。 */
      deviceLabel: z.string().nullable(),
      /** 友好设备名；旧服务端可能缺省。 */
      deviceName: z.string().optional(),
      /** 设备类型；旧服务端可能缺省。 */
      deviceKind: z.enum(['phone', 'tablet', 'desktop', 'unknown']).optional(),
      /** 创建时间（UTC）。 */
      createdAt: Timestamp,
      /** 最近活跃时间（UTC）。 */
      lastSeenAt: Timestamp,
      /** 过期时间（UTC）。 */
      expiresAt: Timestamp,
    }),
  ),
  /**
   * 恢复能力状态。
   *
   * 兼容字段 `codesRemaining`/`legacyCodesRemaining` 保留为「未使用总数」语义；
   * 新增字段区分「可用（未使用且未过期）/格式/到期」，避免把旧格式子集与总数并排相加。
   */
  recovery: z.object({
    /** 未使用恢复码总数（含旧格式与已过期；仅兼容旧客户端）。 */
    codesRemaining: z.number().int().nonnegative(),
    /** 未使用历史 SHA-256 恢复码总数（仅兼容旧客户端）。 */
    legacyCodesRemaining: z.number().int().nonnegative(),
    /** 未使用且未过期的恢复码数量（新+旧格式）。 */
    availableCount: z.number().int().nonnegative().optional(),
    /** 其中旧格式（SHA-256）可用数量；是 {@link availableCount} 的子集。 */
    legacyAvailableCount: z.number().int().nonnegative().optional(),
    /** 其中新格式（Argon2id）可用数量。 */
    modernAvailableCount: z.number().int().nonnegative().optional(),
    /** 可用恢复码的格式分布；没有可用码时为 `none`。 */
    format: z.enum(['none', 'legacy', 'modern', 'mixed']).optional(),
    /** 可用码中最早的到期时间（UTC）；全部无到期或没有可用码时为 null。 */
    expiresAt: Timestamp.nullable().optional(),
    /** 可用旧格式码中最早的到期时间（UTC）；没有可用旧码时为 null。 */
    legacyExpiresAt: Timestamp.nullable().optional(),
  }),
  /** 当前会话 step-up 状态（敏感操作前置条件）。 */
  stepUp: z.object({
    /** 是否处于 5 分钟 step-up 有效期内。 */
    active: z.boolean(),
    /** 最近一次 step-up 时间（UTC）；从未为 null。 */
    at: Timestamp.nullable(),
  }),
});
/** {@link AccountResponse} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type AccountResponse = z.infer<typeof AccountResponse>;

/**
 * 运维一次性恢复授权兑换请求（`POST /auth/recovery/ops/consume`）。
 *
 * token 由离线 CLI 签发并只在终端显示一次；兑换时设置新密码、可选新 Passkey，
 * 成功后吊销该账号全部旧会话。令牌错误/过期/已用统一 401 RECOVERY_CODE_INVALID。
 */
export const OpsRecoveryConsumeRequest = z.strictObject({
  /** 一次性恢复令牌（≥32 字符）。 */
  token: z.string().min(32).max(128),
  /** 新密码（12–128 字符）。 */
  newPassword: z.string().min(12).max(128),
  /** 可选：同时注册的新 Passkey（challenge purpose=`recovery`）。 */
  newPasskey: z
    .strictObject({ challengeId: z.string(), credential: z.record(z.string(), z.unknown()) })
    .optional(),
});
/** {@link OpsRecoveryConsumeRequest} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type OpsRecoveryConsumeRequest = z.infer<typeof OpsRecoveryConsumeRequest>;

// ---------------------------------------------------------------------------
// 账号资料自助与扫码用户码兜底（additive）
// ---------------------------------------------------------------------------

/**
 * 自助修改账号资料请求（`PATCH /auth/profile`）。
 *
 * 目前只允许显示名：登录名涉及唯一性与会话/审计引用，不走自助改名；角色/家庭由家庭治理端点负责。
 */
export const ProfilePatchRequest = z.strictObject({
  /** 新显示名（1–40 字符）。 */
  displayName: z.string().trim().min(1).max(40),
});
/** {@link ProfilePatchRequest} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type ProfilePatchRequest = z.infer<typeof ProfilePatchRequest>;

/** 自助修改账号资料响应。 */
export const ProfilePatchResponse = z.object({
  /** 用户 id。 */
  userId: z.string(),
  /** 新显示名。 */
  displayName: z.string(),
  /** 更新时间（UTC）。 */
  updatedAt: Timestamp,
});
/** {@link ProfilePatchResponse} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type ProfilePatchResponse = z.infer<typeof ProfilePatchResponse>;

/**
 * 手机用户码领取请求（`POST /auth/pair/claim`；相机被拒或无法扫码时使用）。
 *
 * 用户码是 8 位 Base32（展示形 `ABCD-EFGH`），只在 pending 票据内唯一、5 分钟 TTL；
 * 领取成功返回与扫码 inspect 相同形状的 PC 上下文与一次性 step-up 挑战（purpose=device_approve）。
 * 领取本身会写审计与失败计数，服务端按会话 + IP 限流，防止枚举用户码。
 */
export const PairClaimRequest = z.strictObject({
  /** 用户码（服务端规范化后比对；接受带/不带连字符，大小写不敏感）。 */
  userCode: z.string().trim().min(8).max(16),
});
/** {@link PairClaimRequest} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type PairClaimRequest = z.infer<typeof PairClaimRequest>;

/**
 * 用户码领取响应（字段与 {@link PairInspectResponse} 同构）。
 *
 * 与扫码路径的差别只在「如何找到票据」：扫码用 qrSecret + userCode，用户码兜底只用 userCode；
 * 后续批准必须使用本响应的 `challengeId`（一次性、绑定 pairId 与用户 id）。
 */
export const PairClaimResponse = z.strictObject({
  /** 配对票据 id（后续 approve/deny 使用）。 */
  pairId: z.uuid(),
  /** 两端比对的用户码（服务端规范化输出）。 */
  userCode: z.string(),
  /** PC 上下文（供用户核对）。 */
  pcContext: PairPcContext,
  /** 票据过期时间（UTC）。 */
  expiresAt: Timestamp,
  /** step-up 挑战 id（purpose=device_approve，绑定 pairId）。 */
  challengeId: z.string(),
  /** WebAuthn 断言选项（UV required）。 */
  options: WebAuthnOptions,
  /** step-up 挑战过期时间（UTC）。 */
  challengeExpiresAt: Timestamp,
});
/** {@link PairClaimResponse} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type PairClaimResponse = z.infer<typeof PairClaimResponse>;
