import { describe, expect, it } from 'vitest';

import {
  accountKeyForLoginId,
  accountKeyForUser,
  isCountableAuthFailure,
  normalizeAccountKey,
  progressiveLockSeconds,
} from './auth-throttle.js';
import { deleteExpiredThrottleBatch } from './repository-throttle.js';
import {
  buildClearSessionCookie,
  buildSessionCookie,
  INSECURE_SESSION_COOKIE_NAME,
  readSessionCookie,
  sessionExpiresAt,
} from './types.js';

/**
 * 认证安全纯函数单元测试（ci profile）。
 *
 * 覆盖：账号锁定的指数退避与封顶、限流键规范化、可计数失败码白名单、
 * 会话绝对过期封顶、HTTPS/本机 HTTP 两种 Cookie 属性与解析边界。
 * 不连接数据库；数据库行锁与计数行为由集成测试覆盖。
 */

describe('渐进锁定退避', () => {
  it('首次锁定为基础值，随后翻倍并封顶', () => {
    expect(progressiveLockSeconds(1, 30, 900)).toBe(30);
    expect(progressiveLockSeconds(2, 30, 900)).toBe(60);
    expect(progressiveLockSeconds(5, 30, 900)).toBe(480);
    expect(progressiveLockSeconds(6, 30, 900)).toBe(900);
    expect(progressiveLockSeconds(100, 30, 900)).toBe(900);
  });

  it('非法级别按首次锁定处理', () => {
    expect(progressiveLockSeconds(0, 5, 60)).toBe(5);
    expect(progressiveLockSeconds(-2, 5, 60)).toBe(5);
  });
});

describe('限流键与失败码', () => {
  it('登录标识大小写/空白归一化，用户键稳定', () => {
    expect(normalizeAccountKey('  Owner@Example.COM ')).toBe('account:owner@example.com');
    expect(accountKeyForLoginId('  Alice ')).toBe('login:alice');
    expect(accountKeyForUser('AAAAAAAA-BBBB-CCCC-DDDD-EEEEEEEEEEEE')).toBe(
      'user:aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee',
    );
  });

  it('只统计认证失败，不统计限流/内部错误（避免自我放大）', () => {
    expect(isCountableAuthFailure('INVALID_CREDENTIALS')).toBe(true);
    expect(isCountableAuthFailure('AUTH_CHALLENGE_INVALID')).toBe(true);
    expect(isCountableAuthFailure('RECOVERY_CODE_INVALID')).toBe(true);
    expect(isCountableAuthFailure('RATE_LIMITED')).toBe(false);
    expect(isCountableAuthFailure('INTERNAL')).toBe(false);
  });
});

describe('会话绝对过期封顶', () => {
  const createdAt = new Date('2026-01-01T00:00:00.000Z');

  it('滑动窗口不大于绝对上限', () => {
    const now = new Date(createdAt.getTime() + 29 * 24 * 60 * 60 * 1000);
    expect(sessionExpiresAt(now, 90, 30, createdAt)).toEqual(
      new Date(createdAt.getTime() + 30 * 24 * 60 * 60 * 1000),
    );
    expect(sessionExpiresAt(createdAt, 90, 30, createdAt)).toEqual(
      new Date(createdAt.getTime() + 30 * 24 * 60 * 60 * 1000),
    );
  });

  it('未提供绝对上限时保持纯滑动语义', () => {
    const now = new Date(createdAt.getTime() + 24 * 60 * 60 * 1000);
    expect(sessionExpiresAt(now, 30)).toEqual(
      new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000),
    );
  });
});

describe('会话 Cookie 属性', () => {
  const expiresAt = new Date('2026-01-01T00:10:00.000Z');

  it('HTTPS 默认使用 __Host- 前缀与 Secure/HttpOnly/SameSite', () => {
    const cookie = buildSessionCookie('token-value', expiresAt);
    expect(cookie.startsWith('__Host-guiwei_sid=')).toBe(true);
    expect(cookie).toContain('Secure');
    expect(cookie).toContain('HttpOnly');
    expect(cookie).toContain('SameSite=Lax');
    expect(cookie).toContain('Path=/');
    expect(cookie).not.toContain('Domain=');
    expect(readSessionCookie(`theme=dark; ${cookie.split(';')[0]}`)).toBe('token-value');
    expect(buildClearSessionCookie()).toContain('__Host-guiwei_sid=;');
  });

  it('本机 HTTP 开发模式去掉 Secure 与 __Host- 前缀，但仍 HttpOnly/SameSite', () => {
    const cookie = buildSessionCookie('token-value', expiresAt, { secure: false });
    expect(cookie.startsWith(`${INSECURE_SESSION_COOKIE_NAME}=`)).toBe(true);
    expect(cookie).not.toContain('Secure');
    expect(cookie).toContain('HttpOnly');
    expect(cookie).toContain('SameSite=Lax');
    expect(readSessionCookie('guiwei_sid=abc', { secure: false })).toBe('abc');
    // 安全模式不接受子域可写、无前缀的 Cookie，避免降级为可注入会话。
    expect(readSessionCookie('guiwei_sid=abc')).toBeUndefined();
    expect(readSessionCookie('__Host-guiwei_sid=abc', { secure: false })).toBeUndefined();
  });
});

describe('认证限流过期行分批清理', () => {
  it('只删除窗口已过期的行，单批上限被收紧到 1..5000', async () => {
    const calls: Array<{ sql: string; params: unknown[] }> = [];
    const db = {
      async query(sql: string, params: unknown[] = []) {
        calls.push({ sql, params });
        return { rowCount: 7 };
      },
    };
    const now = new Date('2026-01-01T00:00:00.000Z');
    await expect(deleteExpiredThrottleBatch(db as never, now, 0)).resolves.toBe(7);
    expect(calls[0]?.sql).toContain('DELETE FROM auth_login_attempts');
    expect(calls[0]?.sql).toContain('window_expires_at <= $1');
    expect(calls[0]?.sql).toContain('LIMIT $2');
    expect(calls[0]?.params).toEqual([now, 1]);
    await deleteExpiredThrottleBatch(db as never, now, 99_999);
    expect(calls[1]?.params).toEqual([now, 5000]);
  });
});
