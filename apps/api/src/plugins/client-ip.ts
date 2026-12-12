import { isIP } from 'node:net';

import type { FastifyRequest } from 'fastify';

/**
 * 客户端来源 IP 解析（用于登录限流与审计）。
 *
 * 信任边界：公网入口只有 Caddy；Caddy 在反代 API 时用 `{remote_host}` 覆盖
 * `X-Forwarded-For`/`X-Real-IP`，因此 API 读取这两个头才代表真实客户端。API 端口不发布公网，
 * 直连 API 的内部容器若伪造该头只能影响自身限流统计，不能绕过账号凭证校验。
 *
 * 解析规则：优先 `X-Forwarded-For` 最右侧值（Caddy 追加/覆盖后的客户端地址），其次
 * `X-Real-IP`，最后回退连接对端地址；只接受合法 IPv4/IPv6，畸形头被忽略而非信任。
 *
 * 边界：本模块不判断代理是否可信（部署拓扑保证）、不写审计、不做限流；只返回字符串地址。
 */

/** 从头部值中取最后一个合法 IP。 */
function lastValidIp(raw: string | string[] | undefined): string | undefined {
  if (raw === undefined) {
    return undefined;
  }
  const text = Array.isArray(raw) ? raw.join(',') : raw;
  const parts = text.split(',');
  for (let index = parts.length - 1; index >= 0; index -= 1) {
    const candidate = parts[index]?.trim().replace(/^\[|\]$/gu, '');
    if (candidate !== undefined && candidate.length > 0 && isIP(candidate) !== 0) {
      return candidate;
    }
  }
  return undefined;
}

/**
 * 解析请求的来源 IP。
 *
 * @param request Fastify 请求（只需要 headers 与 ip）。
 * @returns 合法客户端 IP；全部缺失时回退 Fastify 的连接对端地址（可能为 undefined）。
 */
export function resolveClientIp(request: Pick<FastifyRequest, 'headers' | 'ip'>): string | undefined {
  return (
    lastValidIp(request.headers['x-forwarded-for']) ??
    lastValidIp(request.headers['x-real-ip']) ??
    request.ip
  );
}
