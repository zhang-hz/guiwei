/**
 * 宿主本机控制代理的 Unix socket 客户端（管理台运维中心的生产实现）。
 *
 * 职责：按固定 JSON 行协议访问 `ops control proxy`，把 status/submit/get 映射为
 * `OpsHostPort`；连接失败、超时、响应非法统一抛 `OpsHostUnavailableError`，
 * 业务冲突/不存在分别抛 `OpsHostConflictError` / `OpsHostNotFoundError`。
 *
 * 边界：不监听端口、不读写队列/状态文件、不执行动作；不打印请求正文、socket 路径
 * 或响应中的未知字段；不重试写请求（避免重复入队），只允许调用方重新发起。
 *
 * 依赖方向：Node 内置 `node:net` → 本文件 → `ops-service.ts`；不依赖 Fastify/配置。
 *
 * 关键不变量：
 * - 每个连接只发送一行 JSON 并读取一行响应；响应上限 1 MiB，超时默认 3 秒；
 * - 请求 id、operation、时间全部由调用方按白名单构造，本文件不做放宽；
 * - 错误消息固定为中文短句，不包含主机路径、堆栈或 secrets；
 * - `submit` 不自动重试；连接失败直接返回 unavailable。
 */
import { createConnection, type Socket } from 'node:net';

import {
  OpsHostConflictError,
  OpsHostNotFoundError,
  OpsHostUnavailableError,
  isOpsOperation,
  type OpsHostLookup,
  type OpsHostPort,
  type OpsHostRequest,
  type OpsHostStatusSnapshot,
  type OpsHostSubmitResult,
  type OpsOperation,
} from './ops-host.js';

/** 控制代理 socket 默认路径（部署挂载；不进入响应/日志）。 */
export const DEFAULT_OPS_CONTROL_SOCKET = '/run/guiwei-ops/control.sock';

/** 协议版本。 */
const SCHEMA_VERSION = 1;

/** 默认连接/响应超时（毫秒）。 */
const DEFAULT_TIMEOUT_MS = 3_000;

/** 单行响应上限（字节）。 */
const MAX_RESPONSE_BYTES = 1_048_576;

/** 代理客户端选项。 */
export interface ProxyOpsHostOptions {
  /** Unix socket 绝对路径（由部署注入；不进入响应/日志）。 */
  readonly socketPath: string;
  /** 连接与响应超时（毫秒）；默认 3000。 */
  readonly timeoutMs?: number;
}

/** 判断普通对象。 */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** 把代理错误映射为稳定错误类型；未知错误按 unavailable 处理。 */
function toHostError(error: { readonly code: string; readonly message?: string }): Error {
  switch (error.code) {
    case 'conflict':
      return new OpsHostConflictError();
    case 'not_found':
      return new OpsHostNotFoundError();
    default:
      return new OpsHostUnavailableError(error.message ?? '运维控制代理不可用');
  }
}

/**
 * 通过 Unix socket 调用一次代理。
 *
 * @param socketPath socket 路径。
 * @param timeoutMs 超时毫秒数。
 * @param payload 协议消息（不含 schemaVersion）。
 * @returns 代理 `data` 对象。
 * @throws {OpsHostUnavailableError} 连接/超时/响应非法。
 * @throws {OpsHostConflictError} 代理返回冲突。
 * @throws {OpsHostNotFoundError} 代理返回不存在。
 */
function callProxy(
  socketPath: string,
  timeoutMs: number,
  payload: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    let settled = false;
    let buffer = '';
    const socket: Socket = createConnection({ path: socketPath });

    /** 结束并清理连接。 */
    const finish = (error: Error | null, value?: Record<string, unknown>): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      socket.destroy();
      if (error) reject(error);
      else resolve(value ?? {});
    };

    const timer = setTimeout(() => finish(new OpsHostUnavailableError('运维控制代理响应超时')), timeoutMs);
    timer.unref?.();

    socket.setEncoding('utf8');
    socket.on('connect', () => {
      socket.write(`${JSON.stringify({ schemaVersion: SCHEMA_VERSION, ...payload })}\n`);
    });
    socket.on('data', (chunk: string) => {
      buffer += chunk;
      if (buffer.length > MAX_RESPONSE_BYTES) {
        finish(new OpsHostUnavailableError('运维控制代理响应过大'));
        return;
      }
      const newline = buffer.indexOf('\n');
      if (newline < 0) return;
      const line = buffer.slice(0, newline);
      let parsed: unknown;
      try {
        parsed = JSON.parse(line) as unknown;
      } catch {
        finish(new OpsHostUnavailableError('运维控制代理响应格式无效'));
        return;
      }
      if (!isRecord(parsed) || parsed['schemaVersion'] !== SCHEMA_VERSION) {
        finish(new OpsHostUnavailableError('运维控制代理响应格式无效'));
        return;
      }
      if (parsed['ok'] === true && isRecord(parsed['data'])) {
        finish(null, parsed['data']);
        return;
      }
      const error = parsed['error'];
      if (isRecord(error) && typeof error['code'] === 'string') {
        finish(
          toHostError({
            code: error['code'],
            ...(typeof error['message'] === 'string' ? { message: error['message'] } : {}),
          }),
        );
        return;
      }
      finish(new OpsHostUnavailableError('运维控制代理响应格式无效'));
    });
    socket.on('error', () => finish(new OpsHostUnavailableError()));
    socket.on('close', () => finish(new OpsHostUnavailableError('运维控制代理连接已关闭')));

    socket.setTimeout(timeoutMs, () => finish(new OpsHostUnavailableError('运维控制代理响应超时')));
  });
}

/** 解析状态响应；字段非法按 unavailable 处理。 */
function parseStatus(data: Record<string, unknown>): OpsHostStatusSnapshot {
  if (typeof data['available'] !== 'boolean') {
    throw new OpsHostUnavailableError('运维控制代理状态响应无效');
  }
  const pending = typeof data['pending'] === 'number' && Number.isInteger(data['pending']) ? data['pending'] : null;
  const operations: OpsOperation[] = Array.isArray(data['pendingOperations'])
    ? data['pendingOperations'].filter((value): value is OpsOperation => isOpsOperation(value))
    : [];
  const reason =
    data['reason'] === 'missing' || data['reason'] === 'invalid' ? data['reason'] : null;
  return {
    available: data['available'],
    reason: data['available'] ? null : reason,
    status: data['status'] ?? null,
    pending,
    pendingOperations: new Set(operations),
  };
}

/** 解析提交响应。 */
function parseSubmit(data: Record<string, unknown>, requestId: string): OpsHostSubmitResult {
  if (typeof data['requestId'] !== 'string' || data['requestId'] !== requestId) {
    throw new OpsHostUnavailableError('运维控制代理提交响应无效');
  }
  const state = data['state'] === 'existing' ? 'existing' : 'queued';
  return { requestId: data['requestId'], state };
}

/** 解析查询响应。 */
function parseLookup(data: Record<string, unknown>): OpsHostLookup {
  const result = data['result'];
  const request = data['request'];
  const recent = data['recent'];
  if (result === undefined && request === undefined && recent === undefined) {
    throw new OpsHostUnavailableError('运维控制代理查询响应无效');
  }
  return {
    result: result ?? null,
    request: request ?? null,
    recent: recent ?? null,
  };
}

/**
 * 创建 Unix socket 代理客户端。
 *
 * @param options socket 路径与超时。
 * @returns `OpsHostPort` 实现。
 */
export function createProxyOpsHost(options: ProxyOpsHostOptions): OpsHostPort {
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  return {
    async getStatus(): Promise<OpsHostStatusSnapshot> {
      const data = await callProxy(options.socketPath, timeoutMs, { op: 'status' });
      return parseStatus(data);
    },
    async submit(request: OpsHostRequest): Promise<OpsHostSubmitResult> {
      const data = await callProxy(options.socketPath, timeoutMs, {
        op: 'submit',
        request: { schemaVersion: SCHEMA_VERSION, ...request },
      });
      return parseSubmit(data, request.requestId);
    },
    async get(requestId: string): Promise<OpsHostLookup> {
      const data = await callProxy(options.socketPath, timeoutMs, { op: 'get', requestId });
      return parseLookup(data);
    },
  };
}
