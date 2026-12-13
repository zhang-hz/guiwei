/**
 * AI hybrid 端口适配：把 `SearchService` 结果映射为 `AiSearchPort`（AI 找物降级/混合检索共用）。
 *
 * 权威文档：`data-and-api.md` §7.10；ADR-161。
 */
import type { FamilyScope } from '../../db/scope.js';
import type { AiSearchPort } from '../ai/types.js';
import type { SearchService } from './service.js';

/**
 * 为指定家庭作用域创建 AI 检索端口。
 *
 * @param search 检索服务。
 * @param scope 家庭作用域（AI 请求所属家庭）。
 * @returns `AiSearchPort` 实现（与 `/search` 同源数据，不伪造命中）。
 */
export function createSearchAiPort(search: SearchService, scope: FamilyScope): AiSearchPort {
  return {
    async search(input) {
      const filters = input.filters ?? {};
      const response = await search.search(scope, {
        q: input.q,
        limit: input.limit,
        ...(typeof filters['roomId'] === 'string' ? { roomId: filters['roomId'] } : {}),
        ...(typeof filters['cabinetId'] === 'string' ? { cabinetId: filters['cabinetId'] } : {}),
        ...(typeof filters['containerId'] === 'string' ? { containerId: filters['containerId'] } : {}),
        ...(typeof filters['category'] === 'string' ? { category: filters['category'] } : {}),
        ...(typeof filters['tag'] === 'string' ? { tag: filters['tag'] } : {}),
      } as never);
      return { results: response.items, suggestions: response.suggestions };
    },
  };
}
