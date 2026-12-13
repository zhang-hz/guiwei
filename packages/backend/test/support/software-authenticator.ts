/**
 * 测试用软件认证器：生成可被 `@simplewebauthn/server` 真实验签的注册/断言响应。
 *
 * 职责：用 Node 内置 ECDSA（P-256/ES256）生成 clientDataJSON、CBOR attestationObject 与
 * assertion 签名，让后端 WebAuthn 端口测试覆盖「浏览器编码 → 真实库校验」全链路，
 * 而不是只验证假端口。
 *
 * 边界：只实现 `fmt='none'` 的无证明注册与 ES256 断言；不实现证书链、attestation 证明、
 * 扩展或 counter 克隆检测；不启动网络、不读写数据库。
 *
 * 依赖方向：只依赖 Node `node:crypto` 与 Buffer；被 packages/backend 的测试导入，
 * 生产代码不得依赖本文件。
 *
 * 关键不变量：
 * - 注册响应中的 `clientDataJSON.challenge` 与调用方传入的挑战逐字符一致；
 * - authData 的 RP ID 哈希与待验端口期望的 rpId 一致时才应通过；
 * - 断言签名覆盖 `authData || sha256(clientDataJSON)`，与 WebAuthn 规范及库实现一致。
 */

import { createHash, generateKeyPairSync, sign, type KeyObject } from 'node:crypto';

/** 软件认证器选项。 */
export interface SoftwareAuthenticatorOptions {
  /** 依赖方标识（与后端 `PUBLIC_ORIGIN` hostname 一致）。 */
  rpId: string;
  /** 浏览器来源（与后端 `PUBLIC_ORIGIN` 一致）。 */
  origin: string;
  /** 断言签名计数器；默认从 1 开始递增。 */
  counter?: number;
  /**
   * 是否在 authenticatorData 中置 UV 标志；默认 true。
   *
   * 严格 UV 端口要求 UV=true；测试传 false 验证服务端会拒绝仅 UP 的响应。
   */
  userVerified?: boolean;
}

/** 软件认证器。 */
export interface SoftwareAuthenticator {
  /** 凭据 id（16 字节随机值，测试内稳定）。 */
  readonly credentialId: Buffer;
  /** COSE 编码的 ES256 公钥（落库公钥形状）。 */
  readonly publicKeyCose: Buffer;
  /**
   * 生成注册响应。
   *
   * @param challenge 注册选项里的 base64url 挑战（原样回传）。
   * @returns 可直接传给 `verifyRegistrationResponse` 的 JSON 凭据。
   */
  createRegistrationResponse(challenge: string): Record<string, unknown>;
  /**
   * 生成断言响应。
   *
   * @param challenge 登录选项里的 base64url 挑战（原样回传）。
   * @returns 可直接传给 `verifyAuthenticationResponse` 的 JSON 凭据。
   */
  createAuthenticationResponse(challenge: string): Record<string, unknown>;
}

/** CBOR 主类型。 */
const CBOR_MAJOR = Object.freeze({ UINT: 0, NEGATIVE: 1, BYTES: 2, TEXT: 3, ARRAY: 4, MAP: 5 });

/**
 * 编码 CBOR 头（主类型 + 长度/值）。
 *
 * @param major 主类型。
 * @param value 无符号长度或小整数。
 * @returns CBOR 头字节。
 */
function cborHeader(major: number, value: number): Buffer {
  if (value < 24) {
    return Buffer.from([(major << 5) | value]);
  }
  if (value < 0x100) {
    return Buffer.from([(major << 5) | 24, value]);
  }
  if (value < 0x10000) {
    const buffer = Buffer.alloc(3);
    buffer[0] = (major << 5) | 25;
    buffer.writeUInt16BE(value, 1);
    return buffer;
  }
  const buffer = Buffer.alloc(5);
  buffer[0] = (major << 5) | 26;
  buffer.writeUInt32BE(value, 1);
  return buffer;
}

/** 编码 CBOR 整数（正数或负数）。 */
function cborInt(value: number): Buffer {
  return value >= 0 ? cborHeader(CBOR_MAJOR.UINT, value) : cborHeader(CBOR_MAJOR.NEGATIVE, -value - 1);
}

/** 编码 CBOR 字节串。 */
function cborBytes(value: Buffer): Buffer {
  return Buffer.concat([cborHeader(CBOR_MAJOR.BYTES, value.length), value]);
}

/** 编码 CBOR 文本串。 */
function cborText(value: string): Buffer {
  const bytes = Buffer.from(value, 'utf8');
  return Buffer.concat([cborHeader(CBOR_MAJOR.TEXT, bytes.length), bytes]);
}

/** 编码 CBOR 映射（保留插入顺序；键只接受文本或整数）。 */
function cborMap(entries: ReadonlyArray<readonly [string | number, Buffer]>): Buffer {
  const parts = [cborHeader(CBOR_MAJOR.MAP, entries.length)];
  for (const [key, value] of entries) {
    parts.push(typeof key === 'number' ? cborInt(key) : cborText(key), value);
  }
  return Buffer.concat(parts);
}

/**
 * 构造 COSE ES256 公钥（EC2 / P-256 / alg=-7）。
 *
 * @param x 32 字节 X 坐标。
 * @param y 32 字节 Y 坐标。
 * @returns CBOR 编码的公钥。
 */
function coseEs256PublicKey(x: Buffer, y: Buffer): Buffer {
  return cborMap([
    [1, cborInt(2)],
    [3, cborInt(-7)],
    [-1, cborInt(1)],
    [-2, cborBytes(x)],
    [-3, cborBytes(y)],
  ]);
}

/**
 * 构造 registration 的 authenticatorData。
 *
 * @param rpIdHash RP ID 的 SHA-256。
 * @param credentialId 凭据 id。
 * @param publicKeyCose COSE 公钥。
 * @returns authData 字节。
 */
function registrationAuthData(
  rpIdHash: Buffer,
  credentialId: Buffer,
  publicKeyCose: Buffer,
  userVerified: boolean,
): Buffer {
  // UP + AT，UV 由调用方控制；严格端口要求 UV=true。
  const flags = Buffer.from([0x40 | 0x01 | (userVerified ? 0x04 : 0x00)]);
  const counter = Buffer.alloc(4);
  const aaguid = Buffer.alloc(16);
  const credentialIdLength = Buffer.alloc(2);
  credentialIdLength.writeUInt16BE(credentialId.length, 0);
  return Buffer.concat([
    rpIdHash,
    flags,
    counter,
    aaguid,
    credentialIdLength,
    credentialId,
    publicKeyCose,
  ]);
}

/**
 * 构造 assertion 的 authenticatorData。
 *
 * @param rpIdHash RP ID 的 SHA-256。
 * @param counter 签名计数器。
 * @returns authData 字节。
 */
function assertionAuthData(rpIdHash: Buffer, counter: number, userVerified: boolean): Buffer {
  const flags = Buffer.from([0x01 | (userVerified ? 0x04 : 0x00)]); // UP（+ UV）。
  const count = Buffer.alloc(4);
  count.writeUInt32BE(counter, 0);
  return Buffer.concat([rpIdHash, flags, count]);
}

/**
 * 创建软件认证器。
 *
 * @param options RP ID、origin 与初始计数器。
 * @returns 稳定凭据 id/公钥与两个响应生成器。
 */
export function createSoftwareAuthenticator(options: SoftwareAuthenticatorOptions): SoftwareAuthenticator {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const jwk = publicKey.export({ format: 'jwk' }) as { x?: string; y?: string };
  if (jwk.x === undefined || jwk.y === undefined) {
    throw new Error('软件认证器公钥导出失败');
  }
  const x = Buffer.from(jwk.x, 'base64url');
  const y = Buffer.from(jwk.y, 'base64url');
  const credentialId = createHash('sha256').update(Buffer.from('guiwei-software-authenticator')).digest().subarray(0, 16);
  const rpIdHash = createHash('sha256').update(options.rpId).digest();
  const publicKeyCose = coseEs256PublicKey(x, y);
  const userVerified = options.userVerified !== false;
  let counter = options.counter ?? 0;

  const clientData = (type: string, challenge: string): Buffer =>
    Buffer.from(
      JSON.stringify({ type, challenge, origin: options.origin, crossOrigin: false }),
      'utf8',
    );

  return {
    credentialId,
    publicKeyCose,

    createRegistrationResponse(challenge) {
      const clientDataJSON = clientData('webauthn.create', challenge);
      const authData = registrationAuthData(rpIdHash, credentialId, publicKeyCose, userVerified);
      const attestationObject = cborMap([
        ['fmt', cborText('none')],
        ['attStmt', cborMap([])],
        ['authData', cborBytes(authData)],
      ]);
      const id = credentialId.toString('base64url');
      return {
        id,
        rawId: id,
        type: 'public-key',
        clientExtensionResults: {},
        authenticatorAttachment: 'platform',
        response: {
          clientDataJSON: clientDataJSON.toString('base64url'),
          attestationObject: attestationObject.toString('base64url'),
          transports: ['internal'],
        },
      };
    },

    createAuthenticationResponse(challenge) {
      counter += 1;
      const clientDataJSON = clientData('webauthn.get', challenge);
      const authData = assertionAuthData(rpIdHash, counter, userVerified);
      const clientDataHash = createHash('sha256').update(clientDataJSON).digest();
      const signature = signAssertion(privateKey, Buffer.concat([authData, clientDataHash]));
      const id = credentialId.toString('base64url');
      return {
        id,
        rawId: id,
        type: 'public-key',
        clientExtensionResults: {},
        authenticatorAttachment: 'platform',
        response: {
          clientDataJSON: clientDataJSON.toString('base64url'),
          authenticatorData: authData.toString('base64url'),
          signature: signature.toString('base64url'),
          userHandle: null,
        },
      };
    },
  };
}

/**
 * 生成 ES256 DER 签名。
 *
 * @param privateKey P-256 私钥。
 * @param data 待签名字节（authData || clientDataHash）。
 * @returns DER 编码签名。
 */
function signAssertion(privateKey: KeyObject, data: Buffer): Buffer {
  return sign('sha256', data, { key: privateKey, dsaEncoding: 'der' });
}
