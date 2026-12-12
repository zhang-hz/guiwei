import { createHash, randomUUID } from 'node:crypto';

import {
  IDEMPOTENCY_TTL_HOURS,
  IdempotencyKey,
  type IdempotencyKey as IdempotencyKeyValue,
} from '@guiwei/shared';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';

import type { SessionContext } from '../deps.js';
import { HttpError } from './errors.js';

/**
 * 幂等中间件（§6.3）。
 *
 * 职责：对标记为幂等的写端点实现 `Idempotency-Key` 语义：
 * - 键作用域 `(familyId, userId, endpoint, key)`；`userId` 始终取会话用户，bootstrap 会话
 *   （尚无家庭、`scope` 为空）也不会退化到全局匿名命名空间；
 * - 作用域查询使用 `IS NOT DISTINCT FROM`（NULL 可命中）；无家庭时写入的记录（`POST /family`、
 *   已登录无家庭接受邀请）在用户已有家庭后重试时回退 NULL family 作用域重放，保证网络重试不会
 *   误报 `FAMILY_EXISTS`/`INVITE_INVALID`；
 * - 请求体规范化 JSON 的 SHA-256 作为请求哈希，同键不同哈希 → 409 `IDEMPOTENCY_KEY_REUSED`；
 * - 首次成功后把状态码与响应体写入 `idempotency_keys`（24h），重放返回首次响应并带
 *   `Idempotent-Replayed: true`；
 * - 凭据材料（如恢复码明文）不得进入幂等缓存：端点可声明 `redactResponseFields`，持久化前与
 *   重放前都从响应体移除这些字段；首次响应仍按原样返回（一次性展示语义不变）；
 * - 记录与业务写在同一次请求内完成；当前阶段业务 service 尚未接入，写入使用独立短事务，
 *   业务路由落地后应改为与业务写同一 UoW 事务（契约要求）。
 *
 * 边界：并发同键请求存在「都未命中后各执行一次」的窗口；由唯一索引兜底记录，但副作用去重
 * 依赖业务 handler 自身幂等（创建类端点应带业务幂等键）。首版单 API 进程下窗口极小。
 *
 * 权威文档：`docs/architecture/implementation/data-and-api.md` §6.3、§7.17。
 */

/** 幂等执行结果。 */
export interface IdempotentExecutionResult {
  /** 首次响应的 HTTP 状态码。 */
  readonly statusCode: number;
  /** 首次响应的 JSON 体。 */
  readonly body: unknown;
}

/** 幂等响应持久化选项。 */
export interface IdempotencyExecutionOptions {
  /**
   * 响应体中不得写入 `idempotency_keys`、重放时也不返回的敏感字段（顶层键名）。
   *
   * @remarks 用于一次性凭据材料（如恢复码明文）：首次响应完整返回，持久化副本与重放响应
   * 都移除这些字段，避免数据库/备份读取者获得未使用的认证凭据。字段缺失时按原样处理。
   */
  readonly redactResponseFields?: readonly string[];
}

/**
 * 公开幂等端点的匿名会话占位。
 *
 * 约束：`idempotency_keys.user_id` 是 uuid 列，匿名必须以 NULL 写入；占位值只用于
 * 路由层传递，不允许出现在 SQL 参数里。公开端点若带合法会话（如已登录用户接受邀请），
 * 应传真实会话，从而按用户隔离重放。
 */
export const IDEMPOTENCY_ANONYMOUS_SESSION: SessionContext = Object.freeze({
  sessionId: 'anonymous',
  userId: 'anonymous',
});

/**
 * 判断是否为公开端点的匿名占位会话。
 *
 * @param session 幂等作用域会话。
 * @returns 匿名占位返回 `true`。
 */
export function isAnonymousIdempotencySession(session: SessionContext): boolean {
  return session.userId === IDEMPOTENCY_ANONYMOUS_SESSION.userId;
}

/**
 * 递归排序对象键后序列化，得到稳定的请求哈希输入。
 *
 * @param value 任意 JSON 值。
 * @returns 规范化 JSON 字符串。
 */
export function canonicalJson(value: unknown): string {
  return JSON.stringify(canonicalize(value));
}

/**
 * 递归规范化 JSON 值：对象键升序、数组保持顺序、undefined 视为 null。
 *
 * @param value 任意 JSON 值。
 * @returns 规范化后的值。
 */
function canonicalize(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map((entry) => canonicalize(entry));
  }
  if (typeof value === 'object' && value !== null) {
    const record = value as Record<string, unknown>;
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(record).sort()) {
      sorted[key] = canonicalize(record[key]);
    }
    return sorted;
  }
  return value === undefined ? null : value;
}

/**
 * 计算请求体哈希。
 *
 * @param body 请求体。
 * @returns SHA-256 摘要（Buffer，写入 bytea 列）。
 */
function hashRequestBody(body: unknown): Buffer {
  return createHash('sha256').update(canonicalJson(body), 'utf8').digest();
}

/**
 * 从响应体中移除不得持久化/重放的敏感字段。
 *
 * @param body 首次响应或缓存响应体（任意 JSON 值）。
 * @param fields 顶层敏感键名；未配置或为空数组时原样返回。
 * @returns 不含被声明字段的新对象；非对象、数组或未命中字段时原样返回。
 */
function redactResponseFields(body: unknown, fields: readonly string[] | undefined): unknown {
  if (fields === undefined || fields.length === 0) {
    return body;
  }
  if (body === null || typeof body !== 'object' || Array.isArray(body)) {
    return body;
  }
  const record = body as Record<string, unknown>;
  if (!fields.some((field) => Object.hasOwn(record, field))) {
    return body;
  }
  const redacted: Record<string, unknown> = { ...record };
  for (const field of fields) {
    delete redacted[field];
  }
  return redacted;
}

/**
 * 读取并校验 `Idempotency-Key` 请求头。
 *
 * @param request Fastify 请求。
 * @returns 合法幂等键。
 * @throws {@link HttpError} 缺失/格式非法时返回 422 `VALIDATION_FAILED`。
 */
function readIdempotencyKey(request: FastifyRequest): IdempotencyKeyValue {
  const raw = request.headers['idempotency-key'];
  const value = Array.isArray(raw) ? raw[0] : raw;
  const parsed = IdempotencyKey.safeParse(value);
  if (!parsed.success) {
    throw new HttpError('VALIDATION_FAILED', '写端点必须携带合法的 Idempotency-Key（16–128 字符）', {
      errors: [
        {
          path: 'Idempotency-Key',
          message: '缺失或长度不在 16–128 之间',
        },
      ],
    });
  }
  return parsed.data;
}

/**
 * 执行幂等写请求。
 *
 * @param app Fastify 实例（读取依赖容器）。
 * @param request 请求。
 * @param reply 响应。
 * @param session 已认证会话（幂等键作用域需要家庭与用户）。
 * @param operation 端点标识（如 `POST /jobs/:id/cancel`）。
 * @param execute 首次执行体，返回状态码与响应体。
 * @param options 敏感响应字段脱敏配置（默认不脱敏）。
 * @throws {@link HttpError} 幂等键复用冲突或未登录。
 */
export async function executeIdempotent(
  app: FastifyInstance,
  request: FastifyRequest,
  reply: FastifyReply,
  session: SessionContext,
  operation: string,
  execute: () => Promise<IdempotentExecutionResult>,
  options: IdempotencyExecutionOptions = {},
): Promise<void> {
  const key = readIdempotencyKey(request);
  const requestHash = hashRequestBody(request.body);
  const familyId = session.scope?.familyId ?? null;
  // bootstrap 会话没有 scope；若退回 `scope?.userId` 会把所有无家庭用户放进 (NULL,NULL)，
  // 不同用户使用相同 key 时会互相重放响应。匿名公开端点仍落 NULL。
  const userId = isAnonymousIdempotencySession(session) ? null : session.userId;

  const existing = await app.deps.pool.query<{
    request_hash: Buffer;
    status_code: number;
    response_body: unknown;
  }>(
    `SELECT request_hash, status_code, response_body
       FROM idempotency_keys
      WHERE family_id IS NOT DISTINCT FROM $1
        AND user_id IS NOT DISTINCT FROM $2
        AND endpoint = $3 AND key = $4
        AND expires_at > now()
      LIMIT 1`,
    [familyId, userId, operation, key],
  );

  let record = existing.rows[0];
  // 无家庭 → 已有家庭的同一次重试（`POST /family`、已登录无家庭接受邀请等）：首次请求以
  // NULL 家庭作用域写入，重试时会话已带上新家庭。同 userId/endpoint/key 且请求哈希一致时
  // 回退到 NULL 家庭作用域重放首次响应，避免网络丢响应后的重试误报 FAMILY_EXISTS/INVITE_INVALID。
  if (record === undefined && familyId !== null && userId !== null) {
    const fallback = await app.deps.pool.query<{
      request_hash: Buffer;
      status_code: number;
      response_body: unknown;
    }>(
      `SELECT request_hash, status_code, response_body
         FROM idempotency_keys
        WHERE family_id IS NULL AND user_id = $1 AND endpoint = $2 AND key = $3
          AND expires_at > now()
        LIMIT 1`,
      [userId, operation, key],
    );
    record = fallback.rows[0];
  }
  if (record !== undefined) {
    if (!record.request_hash.equals(requestHash)) {
      throw new HttpError('IDEMPOTENCY_KEY_REUSED', '同一幂等键提交了不同请求体');
    }
    reply.header('Idempotent-Replayed', 'true');
    // 旧记录可能含历史明文敏感字段：重放前同样按端点声明脱敏，保证不再返回凭据材料。
    reply
      .code(record.status_code)
      .send(redactResponseFields(record.response_body, options.redactResponseFields));
    return;
  }

  const result = await execute();

  // 5xx 不写幂等记录：允许客户端用同一键重试（服务端未提交可重试的副作用）。
  if (result.statusCode < 500) {
    await app.deps.pool.query(
      `INSERT INTO idempotency_keys
         (id, family_id, user_id, endpoint, key, request_hash, status_code, response_body, expires_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, now() + make_interval(hours => $9))
       ON CONFLICT (family_id, user_id, endpoint, key) DO NOTHING`,
      [
        randomUUID(),
        familyId,
        userId,
        operation,
        key,
        requestHash,
        result.statusCode,
        // 敏感字段不进入持久化副本（首次响应已按原样返回给客户端）。
        JSON.stringify(redactResponseFields(result.body ?? null, options.redactResponseFields)),
        IDEMPOTENCY_TTL_HOURS,
      ],
    );
  }

  reply.code(result.statusCode).send(result.body);
}
