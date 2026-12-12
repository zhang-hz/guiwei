/**
 * 柜体场景条件读缓存（`GET /cabinets/:id/scene` 的 ETag/304 复用数据）。
 *
 * 职责：保存最近一次 200 响应的 `{etag, data}`，供下一次条件读携带 `If-None-Match`；
 * 304 时返回上一次数据，避免 3D 场景重建闪白。full/summary 两档分开存放。
 *
 * 边界：
 * - 只缓存场景响应，不做失效判断、不发请求；是否复用 ETag 由查询层决定；
 * - 生命周期 = 应用内存（模块级），登出/整库清空时由调用方清理；
 * - 依赖方向：本模块属于数据层，不得反向依赖 features；features 的读取端只消费导出函数。
 *
 * 关键不变量：**任何可能改变场景内容的写操作（柜体/房间/容器/物品/库存/照片/模型绑定）
 * 都必须清空本缓存，否则下一次 refetch 会带旧 ETag 换取 304 旧场景。** 失效矩阵
 * （`invalidation.ts`）负责集中触发 {@link clearSceneConditionalCache}。
 */
import type { SceneDetail, SceneResponse, SceneSummaryResponse } from "@guiwei/shared";

/** 完整场景条件缓存条目。 */
export interface SceneConditionalEntry {
  etag: string;
  data: SceneResponse;
}

/** 摘要场景条件缓存条目。 */
export interface SceneSummaryConditionalEntry {
  etag: string;
  data: SceneSummaryResponse;
}

/** 单个缓存条数上限：单人项目同时打开的柜体很少，限制内存并淘汰最旧条目。 */
const SCENE_CACHE_LIMIT = 16;

const fullCache = new Map<string, SceneConditionalEntry>();
const summaryCache = new Map<string, SceneSummaryConditionalEntry>();

/** 缓存键：柜体 id + 场景详细度。 */
function sceneCacheKey(cabinetId: string, detail: "summary" | "full"): string {
  return `${cabinetId}:${detail}`;
}

/** 通用 LRU 式写入：删除后重插保证最近使用在尾部，超限淘汰最旧。 */
function remember<T>(
  cache: Map<string, T>,
  key: string,
  value: T,
): void {
  cache.delete(key);
  cache.set(key, value);
  while (cache.size > SCENE_CACHE_LIMIT) {
    const oldest = cache.keys().next().value;
    if (oldest === undefined) break;
    cache.delete(oldest);
  }
}

/**
 * 记录一次完整场景 200 响应（无 ETag 的响应不缓存）。
 *
 * @param cabinetId 柜体 id。
 * @param detail 详细度（`full` 或 `summary`）。
 * @param result 响应数据与 ETag。
 */
export function rememberScene(
  cabinetId: string,
  detail: "full",
  result: { etag: string | null; data: SceneResponse },
): void;
export function rememberScene(
  cabinetId: string,
  detail: "summary",
  result: { etag: string | null; data: SceneSummaryResponse },
): void;
export function rememberScene(
  cabinetId: string,
  detail: SceneDetail,
  result: { etag: string | null; data: SceneResponse | SceneSummaryResponse },
): void {
  if (!result.etag) return;
  const key = sceneCacheKey(cabinetId, detail);
  if (detail === "summary") {
    remember(summaryCache, key, { etag: result.etag, data: result.data as SceneSummaryResponse });
    return;
  }
  remember(fullCache, key, { etag: result.etag, data: result.data as SceneResponse });
}

/**
 * 读取完整场景条件缓存（查询层据此决定是否携带 `If-None-Match`）。
 *
 * @param cabinetId 柜体 id。
 * @param detail 详细度。
 * @returns 缓存条目；不存在时为 undefined。
 */
export function peekSceneConditionalCache(
  cabinetId: string,
  detail: "full",
): SceneConditionalEntry | undefined;
export function peekSceneConditionalCache(
  cabinetId: string,
  detail: "summary",
): SceneSummaryConditionalEntry | undefined;
export function peekSceneConditionalCache(
  cabinetId: string,
  detail: SceneDetail,
): SceneConditionalEntry | SceneSummaryConditionalEntry | undefined {
  const key = sceneCacheKey(cabinetId, detail);
  return detail === "summary" ? summaryCache.get(key) : fullCache.get(key);
}

/**
 * 清空场景条件缓存。
 *
 * 触发时机：任一可能改变场景内容的写操作成功后（由失效矩阵统一调用），
 * 以及会话切换/登出。清空后下一次场景读取不再携带 `If-None-Match`，强制拿到 200 新数据。
 */
export function clearSceneConditionalCache(): void {
  fullCache.clear();
  summaryCache.clear();
}
