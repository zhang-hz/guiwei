import { describe, expect, it } from 'vitest';

import {
  assertChallengeEcho,
  challengeToBytes,
  classifyWebAuthnFailure,
  createSimpleWebAuthnPort,
  WebAuthnOptionsError,
  WebAuthnVerificationError,
} from './web-authn.js';
import { challengeFromId } from './types.js';
import { createSoftwareAuthenticator } from '../../../test/support/software-authenticator.js';

/**
 * WebAuthn 端口真实库测试（ci profile，不连数据库/浏览器/网络）。
 *
 * 覆盖：begin 选项挑战与 `challengeFromId` 逐字符相等；真实 `@simplewebauthn/server`
 * 对软件认证器生成的注册/断言响应验签成功；挑战/origin/RP ID/类型错误按原因分类；
 * 非规范挑战编码在进入库校验前 fail-closed。
 */

const RP_ID = 'ab.invalid';
const ORIGIN = `https://${RP_ID}`;
const CHALLENGE_ID = '0f8fad5b-d9cb-469f-a165-70867728950e';
const CHALLENGE = challengeFromId(CHALLENGE_ID);
const OTHER_CHALLENGE = challengeFromId('11111111-2222-4333-8444-555555555555');

/** 注册选项入参。 */
function registrationOptionsInput(challenge: string) {
  return {
    rpName: '归位 GUIWEI',
    rpId: RP_ID,
    userName: 'owner',
    userDisplayName: 'Owner',
    userHandle: new Uint8Array(16),
    challenge,
    excludeCredentialIds: [] as string[],
  };
}

/** 断言校验入参。 */
function authenticationVerifyInput(
  credential: Record<string, unknown>,
  expectedChallenge: string,
  authenticator: ReturnType<typeof createSoftwareAuthenticator>,
) {
  return {
    credential,
    expectedChallenge,
    expectedOrigin: ORIGIN,
    expectedRpId: RP_ID,
    storedCredential: {
      id: authenticator.credentialId.toString('base64url'),
      publicKey: authenticator.publicKeyCose,
      counter: 0,
      transports: ['internal'],
    },
  };
}

describe('WebAuthn 挑战编码', () => {
  it('由 UUID 派生的挑战是 22 字符规范 base64url，解码后为 16 字节', () => {
    expect(CHALLENGE).toHaveLength(22);
    expect(challengeToBytes(CHALLENGE)).toHaveLength(16);
    expect(Buffer.from(challengeToBytes(CHALLENGE)).toString('base64url')).toBe(CHALLENGE);
  });

  it('注册与登录 begin 返回的 options.challenge 等于派生挑战（不再二次编码）', async () => {
    const port = createSimpleWebAuthnPort();
    const registration = await port.createRegistrationOptions(registrationOptionsInput(CHALLENGE));
    const authentication = await port.createAuthenticationOptions({
      rpId: RP_ID,
      challenge: CHALLENGE,
      allowCredentialIds: [],
    });

    expect(registration.challenge).toBe(CHALLENGE);
    expect(authentication.challenge).toBe(CHALLENGE);
    expect(registration.challenge).not.toBe(Buffer.from(CHALLENGE, 'utf8').toString('base64url'));
    // 严格基线：注册要求可发现凭据 + UV；登录要求 UV。任何降级都必须显式改代码与测试。
    expect(registration.authenticatorSelection).toMatchObject({
      residentKey: 'required',
      userVerification: 'required',
    });
    expect(authentication.userVerification).toBe('required');
  });

  it('非规范 base64url 与回显不一致在 begin 阶段 fail-closed', () => {
    expect(() => challengeToBytes('')).toThrow(WebAuthnOptionsError);
    expect(() => challengeToBytes('not base64url!!')).toThrow(WebAuthnOptionsError);
    expect(() => assertChallengeEcho(`${CHALLENGE}x`, CHALLENGE)).toThrow(WebAuthnOptionsError);
    expect(() => assertChallengeEcho(CHALLENGE, CHALLENGE)).not.toThrow();
  });
});

describe('WebAuthn 真实库校验', () => {
  it('软件认证器注册响应通过真实校验，并得到落库材料', async () => {
    const port = createSimpleWebAuthnPort();
    const authenticator = createSoftwareAuthenticator({ rpId: RP_ID, origin: ORIGIN });
    const options = await port.createRegistrationOptions(registrationOptionsInput(CHALLENGE));
    const response = authenticator.createRegistrationResponse(String(options.challenge));

    const verified = await port.verifyRegistration({
      credential: response,
      expectedChallenge: CHALLENGE,
      expectedOrigin: ORIGIN,
      expectedRpId: RP_ID,
    });

    expect(verified.credentialId.equals(authenticator.credentialId)).toBe(true);
    expect(verified.publicKey.equals(authenticator.publicKeyCose)).toBe(true);
    expect(verified.counter).toBe(0);
    expect(verified.transports).toEqual(['internal']);
    // 软件认证器未启用备份：BE 应为 false（BE 与 BS 不能都取 credentialBackedUp）。
    expect(verified.backupEligible).toBe(false);
  });

  it('UV=false 的注册响应被严格端口拒绝（user_verification_failed）', async () => {
    const port = createSimpleWebAuthnPort();
    const authenticator = createSoftwareAuthenticator({
      rpId: RP_ID,
      origin: ORIGIN,
      userVerified: false,
    });
    const response = authenticator.createRegistrationResponse(CHALLENGE);
    await expect(
      port.verifyRegistration({
        credential: response,
        expectedChallenge: CHALLENGE,
        expectedOrigin: ORIGIN,
        expectedRpId: RP_ID,
      }),
    ).rejects.toMatchObject({ reason: 'user_verification_failed' });
  });

  it('软件认证器断言响应通过真实验签并返回新计数器', async () => {
    const port = createSimpleWebAuthnPort();
    const authenticator = createSoftwareAuthenticator({ rpId: RP_ID, origin: ORIGIN });
    const options = await port.createAuthenticationOptions({
      rpId: RP_ID,
      challenge: CHALLENGE,
      allowCredentialIds: [authenticator.credentialId.toString('base64url')],
    });
    const response = authenticator.createAuthenticationResponse(String(options.challenge));

    const verified = await port.verifyAuthentication(
      authenticationVerifyInput(response, CHALLENGE, authenticator),
    );

    expect(verified.newCounter).toBe(1);
    expect(verified.userVerified).toBe(true);
  });

  it('UV=false 的断言被严格端口拒绝（user_verification_failed）', async () => {
    const port = createSimpleWebAuthnPort();
    const authenticator = createSoftwareAuthenticator({
      rpId: RP_ID,
      origin: ORIGIN,
      userVerified: false,
    });
    const response = authenticator.createAuthenticationResponse(CHALLENGE);
    await expect(
      port.verifyAuthentication(authenticationVerifyInput(response, CHALLENGE, authenticator)),
    ).rejects.toMatchObject({ reason: 'user_verification_failed' });
  });

  it('挑战不匹配 → challenge_mismatch（而不是笼统的挑战无效）', async () => {
    const port = createSimpleWebAuthnPort();
    const authenticator = createSoftwareAuthenticator({ rpId: RP_ID, origin: ORIGIN });
    const response = authenticator.createRegistrationResponse(OTHER_CHALLENGE);

    await expect(
      port.verifyRegistration({
        credential: response,
        expectedChallenge: CHALLENGE,
        expectedOrigin: ORIGIN,
        expectedRpId: RP_ID,
      }),
    ).rejects.toMatchObject({ name: 'WebAuthnVerificationError', reason: 'challenge_mismatch' });
  });

  it('非规范 expectedChallenge 在进入库校验前 fail-closed', async () => {
    const port = createSimpleWebAuthnPort();
    const authenticator = createSoftwareAuthenticator({ rpId: RP_ID, origin: ORIGIN });
    const response = authenticator.createRegistrationResponse(CHALLENGE);

    await expect(
      port.verifyRegistration({
        credential: response,
        expectedChallenge: `${CHALLENGE}=`,
        expectedOrigin: ORIGIN,
        expectedRpId: RP_ID,
      }),
    ).rejects.toMatchObject({ reason: 'challenge_encoding_mismatch' });
  });

  it('origin 不匹配 → origin_mismatch', async () => {
    const port = createSimpleWebAuthnPort();
    const authenticator = createSoftwareAuthenticator({ rpId: RP_ID, origin: 'https://evil.test' });
    const response = authenticator.createRegistrationResponse(CHALLENGE);

    await expect(
      port.verifyRegistration({
        credential: response,
        expectedChallenge: CHALLENGE,
        expectedOrigin: ORIGIN,
        expectedRpId: RP_ID,
      }),
    ).rejects.toMatchObject({ reason: 'origin_mismatch' });
  });

  it('RP ID 不匹配 → rp_id_mismatch', async () => {
    const port = createSimpleWebAuthnPort();
    const authenticator = createSoftwareAuthenticator({ rpId: 'other.example.test', origin: ORIGIN });
    const response = authenticator.createRegistrationResponse(CHALLENGE);

    await expect(
      port.verifyRegistration({
        credential: response,
        expectedChallenge: CHALLENGE,
        expectedOrigin: ORIGIN,
        expectedRpId: RP_ID,
      }),
    ).rejects.toMatchObject({ reason: 'rp_id_mismatch' });
  });

  it('clientData 类型不符 → type_mismatch', async () => {
    const port = createSimpleWebAuthnPort();
    const authenticator = createSoftwareAuthenticator({ rpId: RP_ID, origin: ORIGIN });
    const response = authenticator.createAuthenticationResponse(CHALLENGE);

    await expect(
      port.verifyRegistration({
        credential: response,
        expectedChallenge: CHALLENGE,
        expectedOrigin: ORIGIN,
        expectedRpId: RP_ID,
      }),
    ).rejects.toMatchObject({ reason: 'type_mismatch' });
  });
});

describe('WebAuthn 失败分类', () => {
  it('库错误码与消息映射到稳定原因', () => {
    expect(classifyWebAuthnFailure({ code: 'UNEXPECTED_ORIGIN', message: '' })).toBe(
      'origin_mismatch',
    );
    expect(classifyWebAuthnFailure({ code: 'UNEXPECTED_RP_ID', message: '' })).toBe(
      'rp_id_mismatch',
    );
    expect(
      classifyWebAuthnFailure(new Error('User verification required, but user could not be verified')),
    ).toBe('user_verification_failed');
    expect(classifyWebAuthnFailure(new Error('Response counter value 1 was lower than expected 2'))).toBe(
      'counter_invalid',
    );
    expect(classifyWebAuthnFailure(new Error('Unexpected registration response challenge "a"'))).toBe(
      'challenge_mismatch',
    );
    expect(classifyWebAuthnFailure(new Error('Unexpected registration response type "webauthn.get"'))).toBe(
      'type_mismatch',
    );
    expect(classifyWebAuthnFailure(new Error('Credential response clientDataJSON was not a string'))).toBe(
      'malformed_response',
    );
    expect(classifyWebAuthnFailure(new Error('unknown'))).toBe('verification_failed');
    const wrapped = new WebAuthnVerificationError('signature_invalid');
    expect(classifyWebAuthnFailure(wrapped)).toBe('signature_invalid');
  });
});
