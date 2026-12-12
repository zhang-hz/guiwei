/**
 * WebAuthn 端口：把 `@simplewebauthn/server` 收敛到认证域需要的四个动作。
 *
 * 职责：生成注册/登录选项、校验 attestation/assertion，并输出可直接落库的凭据材料。
 * 测试通过实现该接口注入确定性假实现，避免测试依赖真实认证器。
 *
 * 依赖方向：只依赖 `@simplewebauthn/server` 与 Node Buffer；不依赖数据库、配置与 HTTP 层。
 *
 * 关键不变量：
 * - 挑战在协议里是字节串，但服务层以 base64url 字符串持有（`challengeFromId` 派生）。
 *   传给库生成选项时必须先解码为字节，否则库会把字符串当 UTF-8 文本再编码一次，
 *   浏览器拿到的值与 `finish` 的期望值永远不相等；
 * - `begin` 返回前必须断言库输出与派生值逐字符相等，失败按内部异常 fail-closed；
 * - `finish` 的 `expectedChallenge` 必须与浏览器回传的 base64url 挑战逐字符相等；
 *   非规范编码直接拒绝，不进入库校验；
 * - 校验失败按可诊断原因分类（挑战/类型/origin/RP ID/UV/UP/counter/签名/格式），
 *   错误消息绝不包含挑战、凭据或公钥原文。
 */

import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
} from '@simplewebauthn/server';

/** 注册凭据材料（落库形状）。 */
export interface VerifiedRegistration {
  credentialId: Buffer;
  publicKey: Buffer;
  counter: number;
  transports: string[];
  backupEligible: boolean;
  backupState: boolean;
  deviceName: string | null;
}

/** 登录凭据材料（更新计数器与 UV 结果）。 */
export interface VerifiedAuthentication {
  /** 新签名计数器（用于防克隆）。 */
  newCounter: number;
  /** 认证器是否完成用户验证；严格 UV 路径下必须为 true。 */
  userVerified: boolean;
}

/** WebAuthn 端口。 */
export interface WebAuthnPort {
  /**
   * 生成注册选项。
   *
   * @param input 用户名、用户句柄、挑战与可选排除凭据。
   * @returns 可下发给浏览器的 `PublicKeyCredentialCreationOptionsJSON`。
   * @throws {@link WebAuthnOptionsError} 库输出挑战与传入值不一致（编码回归）。
   */
  createRegistrationOptions(input: {
    rpName: string;
    rpId: string;
    userName: string;
    userDisplayName: string;
    userHandle: Uint8Array;
    challenge: string;
    excludeCredentialIds: string[];
  }): Promise<Record<string, unknown>>;

  /**
   * 校验注册凭据。
   *
   * @param input 浏览器凭据 JSON 与期望挑战/Origin/RP ID。
   * @returns 落库材料。
   * @throws {@link WebAuthnVerificationError} 校验失败；原因供日志与重试分类使用。
   */
  verifyRegistration(input: {
    credential: Record<string, unknown>;
    expectedChallenge: string;
    expectedOrigin: string;
    expectedRpId: string;
  }): Promise<VerifiedRegistration>;

  /**
   * 生成登录选项。
   *
   * @param input 期望挑战与可选 allowCredentials（base64url 列表）。
   * @returns `PublicKeyCredentialRequestOptionsJSON`。
   * @throws {@link WebAuthnOptionsError} 库输出挑战与传入值不一致（编码回归）。
   */
  createAuthenticationOptions(input: {
    rpId: string;
    challenge: string;
    allowCredentialIds: string[];
  }): Promise<Record<string, unknown>>;

  /**
   * 校验断言凭据。
   *
   * @param input 浏览器凭据 JSON、期望挑战/Origin/RP ID 与已存公钥。
   * @returns 新计数器。
   * @throws {@link WebAuthnVerificationError} 校验失败；原因供日志与重试分类使用。
   */
  verifyAuthentication(input: {
    credential: Record<string, unknown>;
    expectedChallenge: string;
    expectedOrigin: string;
    expectedRpId: string;
    storedCredential: { id: string; publicKey: Buffer; counter: number; transports: string[] };
  }): Promise<VerifiedAuthentication>;
}

/**
 * WebAuthn 校验失败原因。
 *
 * 用于结构化日志与「是否值得换新挑战重试」的判断：只有挑战生命周期问题可重试，
 * 参数/签名/origin/rpID 类失败换新挑战也不会改变结果。
 */
export type WebAuthnFailureReason =
  | 'challenge_mismatch'
  | 'challenge_encoding_mismatch'
  | 'type_mismatch'
  | 'origin_mismatch'
  | 'rp_id_mismatch'
  | 'user_presence_failed'
  | 'user_verification_failed'
  | 'counter_invalid'
  | 'signature_invalid'
  | 'malformed_response'
  | 'verification_failed';

/**
 * WebAuthn 校验失败。
 *
 * @remarks 消息只含原因枚举，不含挑战/凭据原文；底层异常保留在 `cause` 供测试断言，
 * 生产日志不得序列化 `cause.message`（可能含挑战值）。
 */
export class WebAuthnVerificationError extends Error {
  /** 可诊断原因（见 {@link WebAuthnFailureReason}）。 */
  readonly reason: WebAuthnFailureReason;

  /**
   * @param reason 失败原因。
   * @param options 可选底层异常（仅用于测试/本地诊断）。
   */
  constructor(reason: WebAuthnFailureReason, options: { cause?: unknown } = {}) {
    super(`WebAuthn 校验失败：${reason}`);
    this.name = 'WebAuthnVerificationError';
    this.reason = reason;
    if (options.cause !== undefined) {
      this.cause = options.cause;
    }
  }
}

/** 挑战编码/回显不一致：属于服务端实现缺陷，必须以 500 fail-closed，不能降级放行。 */
export class WebAuthnOptionsError extends Error {
  /** 稳定内部原因码（进入错误日志，不进入用户可见 detail）。 */
  readonly code = 'AUTH_CHALLENGE_ENCODING_MISMATCH';

  /**
   * @param message 不含挑战值的说明。
   */
  constructor(message: string) {
    super(message);
    this.name = 'WebAuthnOptionsError';
  }
}

/** 读取浏览器凭据对象上的 base64url `id`（断言/注册 JSON 的顶层字段）。 */
export function readCredentialId(credential: Record<string, unknown>): string {
  const id = credential['id'];
  if (typeof id !== 'string' || id.length === 0) {
    throw new Error('凭据缺少 id');
  }
  return id;
}

/** base64url → Buffer（凭据 id/公钥落库与查询共用）。 */
export function base64UrlToBuffer(value: string): Buffer {
  return Buffer.from(value, 'base64url');
}

/** Buffer → base64url（生成 allowCredentials 与 verify 入参）。 */
export function bufferToBase64Url(value: Buffer): string {
  return value.toString('base64url');
}

/**
 * 把服务层持有的 base64url 挑战解码为协议字节串。
 *
 * @param challenge `challengeFromId` 派生的 22 字符 base64url（无填充）。
 * @returns 16 字节挑战副本；每次返回新数组，避免调用方修改共享状态。
 * @throws {@link WebAuthnOptionsError} 空值或非规范 base64url（解码再编码不等于原值）。
 */
export function challengeToBytes(challenge: string): Uint8Array<ArrayBuffer> {
  if (challenge.length === 0) {
    throw new WebAuthnOptionsError('challenge 不能为空');
  }
  const bytes = base64UrlToBuffer(challenge);
  if (bufferToBase64Url(bytes) !== challenge) {
    throw new WebAuthnOptionsError('challenge 不是规范 base64url');
  }
  // 复制到独立的 ArrayBuffer，满足库对 Uint8Array<ArrayBuffer> 的类型与所有权约束。
  const copy = new Uint8Array(bytes.length);
  copy.set(bytes);
  return copy;
}

/**
 * 断言 begin 生成的选项挑战与服务层派生值逐字符相等。
 *
 * @param generated `generate*Options` 返回的 `challenge`。
 * @param expected 服务层派生并随后用于 `finish` 比较的值。
 * @throws {@link WebAuthnOptionsError} 类型不符或值不等；消息不包含挑战原文。
 */
export function assertChallengeEcho(generated: unknown, expected: string): void {
  if (typeof generated !== 'string' || generated !== expected) {
    throw new WebAuthnOptionsError('WebAuthn 选项 challenge 与派生值不一致');
  }
}

/**
 * 把 `@simplewebauthn/server` 的异常归类为稳定原因。
 *
 * 库对多数校验失败抛普通 `Error`，对 origin/RP ID 抛带 `code` 的 `SimpleWebAuthnError`；
 * 这里同时识别两者。只读取消息做分类，绝不把消息写入日志或响应。
 *
 * @param error 库抛出的任意异常。
 * @returns 稳定的失败原因；无法识别时为 `verification_failed`。
 */
export function classifyWebAuthnFailure(error: unknown): WebAuthnFailureReason {
  if (error instanceof WebAuthnVerificationError) {
    return error.reason;
  }
  const code =
    typeof error === 'object' && error !== null && typeof (error as { code?: unknown }).code === 'string'
      ? (error as { code: string }).code
      : null;
  if (code === 'UNEXPECTED_ORIGIN') return 'origin_mismatch';
  if (code === 'UNEXPECTED_RP_ID') return 'rp_id_mismatch';

  const message =
    typeof error === 'object' && error !== null && typeof (error as { message?: unknown }).message === 'string'
      ? (error as { message: string }).message
      : '';
  if (/response challenge/iu.test(message)) return 'challenge_mismatch';
  if (/response type/iu.test(message)) return 'type_mismatch';
  if (/response origin|expected origin/iu.test(message)) return 'origin_mismatch';
  if (/RP ID hash|expected RP ID/iu.test(message)) return 'rp_id_mismatch';
  if (/user verification/iu.test(message)) return 'user_verification_failed';
  if (/user presence|user was not present|user not present/iu.test(message)) {
    return 'user_presence_failed';
  }
  if (/counter value/iu.test(message)) return 'counter_invalid';
  if (/signature/iu.test(message)) return 'signature_invalid';
  if (/clientDataJSON|authenticator data|CBOR|base64url|credential response/iu.test(message)) {
    return 'malformed_response';
  }
  return 'verification_failed';
}

/** 校验期望挑战为规范 base64url；否则在进入库校验前 fail-closed。 */
function canonicalExpectedChallenge(challenge: string): string {
  if (challenge.length === 0) {
    throw new WebAuthnVerificationError('challenge_encoding_mismatch');
  }
  const canonical = bufferToBase64Url(base64UrlToBuffer(challenge));
  if (canonical !== challenge) {
    throw new WebAuthnVerificationError('challenge_encoding_mismatch');
  }
  return canonical;
}

/** 基于 `@simplewebauthn/server` 的生产实现。 */
export function createSimpleWebAuthnPort(): WebAuthnPort {
  return {
    async createRegistrationOptions(input) {
      const options = await generateRegistrationOptions({
        rpName: input.rpName,
        rpID: input.rpId,
        userName: input.userName,
        userDisplayName: input.userDisplayName,
        userID: new Uint8Array(input.userHandle),
        // 关键：必须传字节。传字符串会被库当作 UTF-8 文本再 base64url 一次，
        // 浏览器拿到的 challenge 与 finish 期望值不相等（注册/登录 100% 失败）。
        challenge: challengeToBytes(input.challenge),
        attestationType: 'none',
        // 严格基线：可发现凭据 + 必须用户验证。PC 安全密钥/Windows Hello、手机 Face ID/Touch ID
        // 均支持；不满足的认证器应明确失败，而不是静默降级为单因素。
        authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
        excludeCredentials: input.excludeCredentialIds.map((id) => ({ id })),
      });
      assertChallengeEcho(options.challenge, input.challenge);
      return options as unknown as Record<string, unknown>;
    },

    async verifyRegistration(input) {
      const expectedChallenge = canonicalExpectedChallenge(input.expectedChallenge);
      let result: Awaited<ReturnType<typeof verifyRegistrationResponse>>;
      try {
        result = await verifyRegistrationResponse({
          response: input.credential as never,
          expectedChallenge,
          expectedOrigin: input.expectedOrigin,
          expectedRPID: input.expectedRpId,
          requireUserVerification: true,
        });
      } catch (error) {
        throw new WebAuthnVerificationError(classifyWebAuthnFailure(error), { cause: error });
      }
      if (!result.verified || result.registrationInfo === undefined) {
        throw new WebAuthnVerificationError('verification_failed');
      }
      const info = result.registrationInfo;
      return {
        credentialId: base64UrlToBuffer(info.credential.id),
        publicKey: Buffer.from(info.credential.publicKey),
        counter: info.credential.counter,
        transports: [...(info.credential.transports ?? [])],
        // BE 与 BS 是不同维度：multiDevice 才是 backup eligible，credentialBackedUp 是当前状态。
        backupEligible: info.credentialDeviceType === 'multiDevice',
        backupState: info.credentialBackedUp,
        deviceName: null,
      };
    },

    async createAuthenticationOptions(input) {
      const options = await generateAuthenticationOptions({
        rpID: input.rpId,
        // 同注册：字节输入才能保证输出等于派生值（登录侧同构缺陷）。
        challenge: challengeToBytes(input.challenge),
        userVerification: 'required',
        ...(input.allowCredentialIds.length === 0
          ? {}
          : { allowCredentials: input.allowCredentialIds.map((id) => ({ id })) }),
      });
      assertChallengeEcho(options.challenge, input.challenge);
      return options as unknown as Record<string, unknown>;
    },

    async verifyAuthentication(input) {
      const expectedChallenge = canonicalExpectedChallenge(input.expectedChallenge);
      let result: Awaited<ReturnType<typeof verifyAuthenticationResponse>>;
      try {
        result = await verifyAuthenticationResponse({
          response: input.credential as never,
          expectedChallenge,
          expectedOrigin: input.expectedOrigin,
          expectedRPID: input.expectedRpId,
          credential: {
            id: input.storedCredential.id,
            publicKey: new Uint8Array(input.storedCredential.publicKey),
            counter: input.storedCredential.counter,
            transports: input.storedCredential.transports as never,
          },
          requireUserVerification: true,
        });
      } catch (error) {
        throw new WebAuthnVerificationError(classifyWebAuthnFailure(error), { cause: error });
      }
      if (!result.verified) {
        throw new WebAuthnVerificationError('signature_invalid');
      }
      return {
        newCounter: result.authenticationInfo.newCounter,
        userVerified: result.authenticationInfo.userVerified,
      };
    },
  };
}
