/**
 * 认证域契约测试（data-and-api §7.1）。
 *
 * 覆盖：请求/响应字段与文档逐项一致、必填/边界、恢复码数量、公开端点样例解析。
 * 权威：`docs/architecture/implementation/data-and-api.md` §7.1；不变量 CT-01（schema 可解析）。
 */
import { describe, expect, it } from 'vitest';

import {
  ChangePasswordRequest,
  DeletePasskeyQuery,
  InviteAcceptRequest,
  InvitePreviewResponse,
  InviteTokenParams,
  PasswordLoginRequest,
  PasskeyBeginRequest,
  PasskeyIdParams,
  PasskeyListResponse,
  PasskeySummary,
  RecoveryChangeRequest,
  RecoveryCodesResponse,
  RegisterBeginRequest,
  RegisterBeginResponse,
  RegisterFinishRequest,
  RevokeAllSessionsRequest,
  RotateRecoveryCodesRequest,
  SessionIdParams,
  SessionListResponse,
  SessionResponse,
  SessionRevokeAllResponse,
} from './auth.js';
import { expectRejects, expectShapeKeys, parseSample } from './__fixtures__/contract-helpers.js';

/** 合法会话响应样例。 */
const sessionSample = {
  session: { id: 'sess-1', createdAt: '2026-11-08T09:00:00Z', expiresAt: '2026-12-08T09:00:00Z' },
  user: { id: 'user-1', loginId: 'gmw', displayName: '顾明', timezone: 'Asia/Shanghai' },
  family: { id: 'fam-1', name: '顾家', role: 'owner', ownerUserId: 'user-1' },
  features: { aiEnabled: true, aiAvailable: true, catalogEnabled: true, modelStudio: true },
  recoveryCodesRemaining: 10,
};

describe('认证域字段对照', () => {
  it('请求/响应字段与文档一致', () => {
    expectShapeKeys(RegisterBeginRequest, ['inviteToken', 'displayName', 'loginId']);
    expectShapeKeys(RegisterBeginResponse, ['challengeId', 'options', 'bootstrap', 'expiresAt']);
    expectShapeKeys(RegisterFinishRequest, ['challengeId', 'credential', 'displayName', 'loginId', 'password']);
    expectShapeKeys(InviteAcceptRequest, ['displayName', 'loginId', 'password', 'challengeId', 'credential']);
    expectShapeKeys(PasskeyBeginRequest, ['loginId']);
    expectShapeKeys(RecoveryChangeRequest, ['loginId', 'recoveryCode', 'newPassword', 'newPasskey']);
    expectShapeKeys(RecoveryCodesResponse, ['codes']);
    expectShapeKeys(SessionResponse, [
      'session',
      'user',
      'family',
      'features',
      'recoveryCodes',
      'recoveryCodesRemaining',
    ]);
    expectShapeKeys(InvitePreviewResponse, [
      'familyName',
      'role',
      'valid',
      'reason',
      'expiresAt',
      'inviterName',
    ]);
    expectShapeKeys(SessionListResponse, ['items']);
    expectShapeKeys(InviteTokenParams, ['token']);
    expectShapeKeys(SessionIdParams, ['id']);
  });
});

describe('认证域样例与边界', () => {
  it('会话响应可解析；家庭可空', () => {
    parseSample(SessionResponse, sessionSample);
    parseSample(SessionResponse, { ...sessionSample, family: null });
    expect(SessionResponse.safeParse({ ...sessionSample, family: { id: 'x' } }).success).toBe(false);
  });

  it('恢复码必须恰好 10 个', () => {
    parseSample(RecoveryCodesResponse, { codes: Array.from({ length: 10 }, (_v, i) => `code-${i}`) });
    expectRejects(RecoveryCodesResponse, [{ codes: ['a'] }]);
  });

  it('注册/邀请请求的必填与长度边界', () => {
    parseSample(RegisterBeginRequest, {});
    parseSample(RegisterBeginRequest, { inviteToken: 'x'.repeat(16), displayName: '顾明' });
    expectRejects(RegisterBeginRequest, [{ inviteToken: 'short' }, { displayName: '' }]);
    expectRejects(RegisterFinishRequest, [{ challengeId: 'c', credential: {}, displayName: 'a' }]);
    expectRejects(InviteAcceptRequest, [{ password: 'short' }]);
    parseSample(InviteAcceptRequest, { password: 'x'.repeat(12) });
  });

  it('密码登录、Passkey 与恢复码请求边界', () => {
    parseSample(PasswordLoginRequest, { loginId: 'gmw', password: 'p' });
    expectRejects(PasswordLoginRequest, [{ loginId: 'gm', password: 'p' }]);
    parseSample(PasskeyBeginRequest, {});
    expectRejects(RecoveryChangeRequest, [
      { loginId: 'gmw', recoveryCode: 'short', newPassword: 'x'.repeat(12) },
      { loginId: 'gmw', recoveryCode: 'x'.repeat(8), newPassword: 'short' },
    ]);
  });

  it('邀请预览与登录响应样例可解析', () => {
    parseSample(InvitePreviewResponse, {
      familyName: '顾家',
      role: 'editor',
      valid: true,
      reason: null,
      expiresAt: '2026-11-15T09:00:00Z',
      inviterName: '顾明',
    });
    parseSample(RegisterBeginResponse, {
      challengeId: 'c-1',
      options: { challenge: 'abc' },
      bootstrap: true,
      expiresAt: '2026-11-08T09:05:00Z',
    });
  });
});

describe('账号安全端点（P0）', () => {
  it('修改密码：当前密码 / 恢复码二选一且新密码强度', () => {
    parseSample(ChangePasswordRequest, {
      currentPassword: 'old-password',
      newPassword: 'new-password-12',
    });
    parseSample(ChangePasswordRequest, {
      recoveryCode: 'ABCD-EFGH',
      newPassword: 'new-password-12',
    });
    // 无密码账号首次设置密码：只提交新密码，服务端要求 5 分钟内 Passkey step-up。
    parseSample(ChangePasswordRequest, { newPassword: 'new-password-12' });
    expectRejects(ChangePasswordRequest, [
      { currentPassword: 'old-password', newPassword: 'short' },
      { recoveryCode: 'ABCD-EFGH', newPassword: 'short' },
      { newPassword: 'short' },
      { currentPassword: 'old-password', recoveryCode: 'ABCD-EFGH', newPassword: 'new-password-12' },
    ]);
  });

  it('Passkey 列表不返回公钥，撤销保护策略字段齐全', () => {
    const passkey = {
      id: 'pk-1',
      deviceName: 'MacBook Pro',
      createdAt: '2026-11-08T09:00:00Z',
      lastUsedAt: '2026-11-09T09:00:00Z',
      transports: ['internal', 'hybrid'],
      backupEligible: true,
      label: 'MacBook Pro',
      createdVia: 'registration',
    };
    parseSample(PasskeySummary, passkey);
    parseSample(PasskeyListResponse, { passkeys: [passkey] });
    parseSample(PasskeyIdParams, { id: 'pk-1' });
    parseSample(DeletePasskeyQuery, {});
    parseSample(DeletePasskeyQuery, { recoveryCode: 'ABCD-EFGH' });
    expect(expectShapeKeys(PasskeySummary, Object.keys(passkey))).toBeUndefined();
  });

  it('登出全部设备：keepCurrent 默认保留当前会话', () => {
    expect(RevokeAllSessionsRequest.parse({})).toEqual({ keepCurrent: true });
    parseSample(RevokeAllSessionsRequest, { keepCurrent: false });
    parseSample(SessionRevokeAllResponse, { revoked: 3 });
    expectRejects(SessionRevokeAllResponse, [{ revoked: -1 }]);
  });

  it('恢复码轮换：密码 / 当前恢复码二选一', () => {
    parseSample(RotateRecoveryCodesRequest, { password: 'current-password' });
    parseSample(RotateRecoveryCodesRequest, { recoveryCode: 'ABCD-EFGH' });
    expectRejects(RotateRecoveryCodesRequest, [{}, { password: '', recoveryCode: 'ABCD-EFGH' }]);
  });
});