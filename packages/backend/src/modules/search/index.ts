/**
 * 检索域后端模块入口（P3g）：索引管线、关键词/混合检索与建议词。
 *
 * 权威文档：`data-and-api.md` §7.9；`search-and-ai.md`；ADR-161（items 投影读取 + 补水）。
 */
export {
  createItemProjectionReader,
  type ItemProjectionReader,
  type ItemSearchProjection,
} from '../items/projection.js';
export { createItemLocationReader } from '../spaces/index.js';
export {
  createIndexService,
  createSearchService,
  IndexService,
  SearchService,
  type IndexServiceOptions,
  type SearchServiceOptions,
} from './service.js';
export {
  decodeSearchCursor,
  encodeSearchCursor,
  listIndexedItemIdsByFamily,
  removeIndexItem,
  selectIndexedRows,
  selectSuggestions,
  upsertIndexItem,
  type IndexedSearchRow,
  type SearchIndexProjection,
} from './repository.js';
export { createSearchAiPort } from './ai-adapter.js';
