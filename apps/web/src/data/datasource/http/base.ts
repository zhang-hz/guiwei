/**
 * HTTP 分组实现的公共基类与路径/查询适配。
 *
 * 约束：
 * - 路径段一律 `encodeURIComponent`：`cellKey` 等不透明键可能包含冒号等字符；
 * - 查询参数来自共享 schema 的严格对象，结构上可安全序列化，这里只做一次显式转换，
 *   不做字段改名或类型放宽；
 * - 幂等写由 `writeIdempotent` 统一补键：端点按 data-and-api §7.17 判定是否必填。
 *   跨用户重试复用同一键是命令层职责，本层只保证「不缺失」。
 */
import { createIdempotencyKey } from "../../http/request-id";
import type { HttpClient, WriteCallOptions } from "../../http/client";
import type { QueryParams, ReadOptions, ReadResult, WriteMethod, WriteOptions, WriteResult } from "../../http/types";

/** 路径段编码：用于 id、token、cellKey 等不透明字符串。 */
export function segment(value: string | number): string {
  return encodeURIComponent(String(value));
}

/** 共享 schema 的查询对象 → HTTP 查询参数字典；undefined/null 键由 HTTP 层忽略。 */
export function toQuery(query: object | null | undefined): QueryParams | undefined {
  if (!query) return undefined;
  return query as unknown as QueryParams;
}

/** 分组实现基类：封装读/写/幂等写的统一调用形状。 */
export class HttpGroup {
  protected readonly http: HttpClient;

  constructor(http: HttpClient) {
    this.http = http;
  }

  protected read<T>(
    path: string,
    query?: object | null,
    options?: ReadOptions,
  ): Promise<ReadResult<T>> {
    return this.http.read<T>(path, { query: toQuery(query), ...options });
  }

  protected write<T>(
    method: WriteMethod,
    path: string,
    body?: unknown,
    options?: WriteCallOptions,
  ): Promise<WriteResult<T>> {
    return this.http.write<T>(method, path, { ...options, body });
  }

  /** 按 §7.17 需要幂等键的写：缺省时生成一个；调用方提供时原样复用。 */
  protected writeIdempotent<T>(
    method: WriteMethod,
    path: string,
    body?: unknown,
    options?: WriteOptions & { query?: QueryParams },
  ): Promise<WriteResult<T>> {
    return this.http.write<T>(method, path, {
      ...options,
      body,
      idempotencyKey: options?.idempotencyKey ?? createIdempotencyKey(),
    });
  }
}
