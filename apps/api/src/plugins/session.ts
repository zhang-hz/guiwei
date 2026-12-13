import type { FamilyRole } from '@guiwei/backend';
import type { FastifyRequest } from 'fastify';

import type { ApiDependencies, SessionContext } from '../deps.js';
import { HttpError } from './errors.js';

/**
 * 会话与权限守卫。
 *
 * 职责：
 * - 从请求 Cookie 解析会话（authFamily 模块实现真实数据库解析器）；
 * - 按端点权限标签校验角色（§6.6：公开/已认证/成员/编辑/管理/owner），只读成员写操作返回 403；
 * - 跨家庭可见性由各路由在查询时用会话作用域过滤，统一 404 不泄露存在性。
 *
 * 权限标签语义：
 * - `public`：不读取会话；`optional`：公开端点但尝试读取有效会话（已登录无家庭接受邀请）；
 * - `authenticated`：只要求有效会话，允许尚未创建家庭的 bootstrap 会话（GET /auth/session、
 *   POST /family、会话列表/登出、成员偏好）；
 * - `member` 及以上：要求会话带家庭成员作用域（scope）。
 *
 * 边界：本模块不做 Passkey/密码认证、不签发 Cookie；只消费会话解析结果。
 *
 * 权威文档：`docs/architecture/implementation/data-and-api.md` §6.6；backend.md §3.4。
 */

/**
 * 端点权限标签。
 *
 * `optional` 用于「公开但可利用登录态」的端点（如已登录无家庭用户接受邀请）：
 * 带有效会话时返回会话身份，缺失/失效时按匿名继续，不返回 401。
 */
export type AuthLevel = 'public' | 'optional' | 'authenticated' | 'member' | 'editor' | 'admin' | 'owner';

/** 权限标签 → 允许角色（owner/admin/editor/viewer/child 与 §6.6 一致）。 */
const ROLE_MATRIX: Readonly<
  Record<Exclude<AuthLevel, 'public' | 'optional' | 'authenticated'>, readonly FamilyRole[]>
> = {
  member: ['owner', 'admin', 'editor', 'viewer', 'child'],
  editor: ['owner', 'admin', 'editor'],
  admin: ['owner', 'admin'],
  owner: ['owner'],
};

/** 提取家庭成员作用域；bootstrap 会话不满足成员端点。 */
export function requireScope(session: SessionContext): NonNullable<SessionContext['scope']> {
  if (session.scope === undefined) {
    throw new HttpError('AUTH_REQUIRED', '需要先加入家庭');
  }
  return session.scope;
}

/**
 * 解析并校验当前请求会话。
 *
 * @param request Fastify 请求。
 * @param deps API 依赖（会话解析器）。
 * @param level 端点权限标签。
 * @returns 公开端点返回 undefined；`optional` 在无有效会话时返回 undefined；其余返回已认证会话。
 * @throws {@link HttpError} 未登录 401；角色不足/无家庭 403。
 */
export async function authenticate(
  request: FastifyRequest,
  deps: ApiDependencies,
  level: AuthLevel,
): Promise<SessionContext | undefined> {
  if (level === 'public') {
    return undefined;
  }
  const cookieHeader = request.headers.cookie;
  let session: SessionContext | null;
  try {
    session = await deps.sessionResolver.resolve({ cookieHeader });
  } catch (error) {
    // 公开端点上失效 Cookie 不应阻断匿名/密码路径：只对 optional 降级，其余保持原错误。
    if (level !== 'optional') throw error;
    return undefined;
  }
  if (session === null) {
    if (level === 'optional') return undefined;
    throw new HttpError('AUTH_REQUIRED', '需要先登录');
  }
  if (level === 'authenticated' || level === 'optional') {
    return session;
  }
  const allowedRoles = ROLE_MATRIX[level];
  const scope = session.scope;
  if (scope === undefined) {
    throw new HttpError('FORBIDDEN', '当前账号尚未加入家庭');
  }
  if (!allowedRoles.includes(scope.role)) {
    throw new HttpError('FORBIDDEN', `当前角色（${scope.role}）不允许该操作`);
  }
  return session;
}
