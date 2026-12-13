import type { Queryable } from './repository.js';

/**
 * 物品检索投影（ADR-161 方案 B）：items 模块对 search 模块暴露的只读数据面。
 *
 * 职责：按家庭作用域批量读取物品的检索所需字段（名称/状态/分类路径/标签/备注/结构化位置/
 * 深链/主图/版本），供 `search.index.item` 索引器写入 `item_search_index` 与查询命中后补水组装
 * `SearchHit`；缺失或跨家庭 id 返回 null，不抛错，便于批量页补水。
 *
 * 边界：
 * - 只读 items 自有表（items/item_tags/tags/item_photos/categories）与注入的位置端口；
 *   不直读 spaces 的 rooms/cabinets/cells/containers 表（BIM-4），位置名称/pathText 由
 *   {@link ItemLocationReader} 端口提供（生产由 spaces 模块实现并注入）。
 * - 照片 URL 由注入的 `photoUrl` 生成（生产用 media 的 `FileAccessService.fileUrl`），
 *   本模块不拼 storage key。
 * - 不负责相关度分数/匹配原因：这些属于 search 查询期字段。
 *
 * 权威文档：`docs/architecture/decisions.md` ADR-161；`data-and-api.md` §7.6/§7.9；
 * `backend.md` §4.3；`search-and-ai.md` §3。
 */

/** 物品位置快照（由 spaces 模块的位置端口返回）。 */
export interface ItemLocationSnapshot {
  /** 房间 id。 */
  roomId: string | null;
  /** 房间名称。 */
  roomName: string | null;
  /** 柜体 id。 */
  cabinetId: string | null;
  /** 柜体名称。 */
  cabinetName: string | null;
  /** 格位 key。 */
  cellKey: string | null;
  /** 容器 id。 */
  containerId: string | null;
  /** 完整中文位置路径（如「书房 · 抽屉柜 · 第 2 层 · 文件盒」）；待归位时返回「待归位」。 */
  pathText: string;
}

/**
 * 位置读取端口：把物品位置 id 解析为可展示的名称/路径。
 *
 * @remarks 生产实现由 spaces 模块提供（读 rooms/cabinets/cells/containers 表），items 只做
 * 结构化字段拼接与深链；避免跨模块 SQL。
 */
export interface ItemLocationReader {
  /**
   * 描述物品位置。
   *
   * @param familyId 家庭 id（作用域过滤）。
   * @param target 位置 id 组合（cabinetId/cellId/containerId 可空）。
   * @returns 位置快照；无位置（待归位）时各 id 为 null 且 pathText 为「待归位」。
   */
  describeLocation(
    familyId: string,
    target: { cabinetId: string | null; cellId: string | null; containerId: string | null },
  ): Promise<ItemLocationSnapshot>;
}

/** 物品检索投影（`SearchHit` 的数据侧超集；查询期字段由 search 模块补齐）。 */
export interface ItemSearchProjection {
  /** 物品 id。 */
  itemId: string;
  /** 物品名称。 */
  name: string;
  /** 物品状态（stored/lent/lost/discarded/donated/wishlist）。 */
  status: string;
  /** 分类路径（父/当前，可能多级；无分类为 null）。 */
  categoryPath: string | null;
  /** 分类路径的 SearchHit 同名别名（search 模块可直接映射到 `category`）。 */
  category: string | null;
  /** 标签名称（按名称排序）。 */
  tags: string[];
  /** 备注文本（当前取物品描述；空串表示无备注）。 */
  noteText: string;
  /** 结构化位置 + 中文路径。 */
  location: ItemLocationSnapshot;
  /** 3D 深链：有柜体时聚焦柜内物品，否则回落到物品详情。 */
  deepLink: string;
  /** 主图文件 id（无照片为 null）。 */
  fileId: string | null;
  /** 主图缩略图 URL（无照片为 null；服务端生成，禁止客户端拼 storage key）。 */
  thumbUrl: string | null;
  /** 物品版本（索引版本核对/幂等键）。 */
  itemVersion: number;
  /**
   * 收藏标记。
   *
   * @remarks 语义取决于读取上下文：
   * - 成员作用域（`ItemService.getSearchProjections(scope,...)` 或 reader 显式配置 `memberId`）：
   *   表示**当前成员**是否收藏该物品（`item_favorites.member_id = 成员`，ADR-145 成员级收藏）；
   * - 无成员上下文（`createItemProjectionReader` 未配置 `memberId`，Worker 索引快照）：
   *   表示**家庭内任一成员**收藏该物品（家庭级聚合，仅用于索引/诊断，不用于成员过滤）。
   */
  favorite: boolean;
  /** 软删时间（ISO；未删除为 null）；索引器应据此移除索引项。 */
  deletedAt: string | null;
}

/** 投影读取器（Worker `search.index.item` 组合根注入）。 */
export interface ItemProjectionReader {
  /**
   * 读取单条投影。
   *
   * @param familyId 家庭 id。
   * @param itemId 物品 id。
   * @returns 投影；不存在/跨家庭/已彻底删除时 null。
   */
  get(familyId: string, itemId: string): Promise<ItemSearchProjection | null>;
  /**
   * 批量读取投影（顺序与入参一致，缺失项为 null）。
   *
   * @param familyId 家庭 id。
   * @param itemIds 物品 id 列表。
   * @returns 与 itemIds 等长的投影数组。
   */
  getMany(familyId: string, itemIds: readonly string[]): Promise<Array<ItemSearchProjection | null>>;
}

/** 投影读取器选项。 */
export interface ItemProjectionReaderOptions {
  /** 数据库/UoW（只用 `pool` 只读查询）。 */
  readonly db: Queryable;
  /** 位置读取端口（spaces 模块实现）。 */
  readonly location: ItemLocationReader;
  /** 照片 URL 生成（默认 `/api/v1/media/<fileId>/content`）。 */
  readonly photoUrl?: (fileId: string) => string;
  /**
   * 可选成员 id：配置后投影 `favorite` 为该成员的收藏状态；未配置时 `favorite` 为家庭内
   * 任一成员收藏的家庭级聚合（Worker 索引快照语义）。
   */
  readonly memberId?: string;
}

/** 投影查询原始行。 */
interface ProjectionRow {
  id: string;
  name: string;
  status: string;
  description: string | null;
  version: number;
  deleted_at: Date | null;
  cabinet_id: string | null;
  cell_id: string | null;
  container_id: string | null;
  category_path: string | null;
  tags: string[] | null;
  photo_file_id: string | null;
  favorite: boolean;
}

/**
 * 成员收藏读取端口（供 search 的 favorite 过滤注入，BIM-4：只经 service 查询）。
 *
 * @remarks `favorite=1` 是成员级语义（ADR-145）；search 在候选窗口内批量查询本端口后过滤，
 * 不把成员收藏写入家庭级索引。未注入时 search 安全降级为空结果（backend-platform 负责）。
 */
export interface FavoriteItemReader {
  /**
   * 批量查询成员已收藏的物品 id。
   *
   * @param familyId 家庭作用域（防止跨家庭 id 命中）。
   * @param memberId 成员 id（`item_favorites.member_id`）。
   * @param itemIds 候选物品 id 列表。
   * @returns 已收藏物品 id 集合（无收藏为空集）。
   */
  getFavoritedItemIds(
    familyId: string,
    memberId: string,
    itemIds: readonly string[],
  ): Promise<ReadonlySet<string>>;
}

/** 收藏读取器选项。 */
export interface FavoriteItemReaderOptions {
  /** 数据库/UoW（只读查询）。 */
  readonly db: Queryable;
}

/** 默认照片 URL（与 media 内容路由一致）。 */
function defaultPhotoUrl(fileId: string): string {
  return `/api/v1/media/${fileId}/content`;
}

/**
 * 组装深链。
 *
 * @param cabinetId 柜体 id（可空）。
 * @param itemId 物品 id。
 * @returns 柜内深链或物品详情深链。
 */
export function itemDeepLink(cabinetId: string | null, itemId: string): string {
  return cabinetId === null
    ? `/items/${itemId}`
    : `/cabinets/${cabinetId}?focus=${itemId}`;
}

/**
 * 批量加载并组装检索投影。
 *
 * @param db 数据库执行器（Pool/事务）。
 * @param familyId 家庭作用域。
 * @param itemIds 物品 id 列表。
 * @param location 位置读取端口。
 * @param photoUrl 照片 URL 生成（默认 content 路由）。
 * @returns 与 itemIds 等长、缺失项为 null 的投影数组。
 */
export async function loadItemSearchProjections(
  db: Queryable,
  familyId: string,
  itemIds: readonly string[],
  location: ItemLocationReader,
  photoUrl: (fileId: string) => string = defaultPhotoUrl,
  favoriteMemberId: string | null = null,
): Promise<Array<ItemSearchProjection | null>> {
  if (itemIds.length === 0) return [];
  const unique = [...new Set(itemIds)];
  const result = await db.query<ProjectionRow>(
    `SELECT i.id, i.name, i.status, i.description, i.version, i.deleted_at,
            i.cabinet_id, i.cell_id, i.container_id,
            cat.path AS category_path,
            tag.names AS tags,
            photo.file_id AS photo_file_id,
            EXISTS (
              SELECT 1 FROM item_favorites f
               WHERE f.item_id = i.id
                 AND ($3::uuid IS NULL OR f.member_id = $3::uuid)
            ) AS favorite
       FROM items i
       LEFT JOIN LATERAL (
         WITH RECURSIVE chain AS (
           SELECT c.id, c.name, c.parent_id, 0 AS depth
             FROM categories c WHERE c.id = i.category_id
           UNION ALL
           SELECT p.id, p.name, p.parent_id, chain.depth + 1
             FROM categories p JOIN chain ON p.id = chain.parent_id
         )
         SELECT string_agg(chain.name, ' / ' ORDER BY chain.depth DESC) AS path FROM chain
       ) cat ON true
       LEFT JOIN LATERAL (
         SELECT array_agg(t.name ORDER BY t.name) AS names
           FROM item_tags it JOIN tags t ON t.id = it.tag_id
          WHERE it.item_id = i.id
       ) tag ON true
       LEFT JOIN LATERAL (
         SELECT p.file_id FROM item_photos p
          WHERE p.item_id = i.id
          ORDER BY p.sort_order ASC, p.created_at ASC
          LIMIT 1
       ) photo ON true
      WHERE i.family_id = $1 AND i.id = ANY($2::uuid[])`,
    [familyId, unique, favoriteMemberId],
  );
  const byId = new Map(result.rows.map((row) => [row.id, row]));
  const projections = await Promise.all(
    itemIds.map(async (itemId) => {
      const row = byId.get(itemId);
      if (row === undefined) return null;
      const locationSnapshot = await location.describeLocation(familyId, {
        cabinetId: row.cabinet_id,
        cellId: row.cell_id,
        containerId: row.container_id,
      });
      return {
        itemId: row.id,
        name: row.name,
        status: row.status,
        categoryPath: row.category_path,
        category: row.category_path,
        tags: row.tags ?? [],
        noteText: row.description ?? '',
        location: locationSnapshot,
        deepLink: itemDeepLink(row.cabinet_id, row.id),
        fileId: row.photo_file_id,
        thumbUrl: row.photo_file_id === null ? null : photoUrl(row.photo_file_id),
        itemVersion: row.version,
        favorite: row.favorite,
        deletedAt: row.deleted_at?.toISOString() ?? null,
      } satisfies ItemSearchProjection;
    }),
  );
  return projections;
}

/**
 * 创建 Worker 可注入的投影读取器（不依赖 HTTP/Fastify）。
 *
 * @param options 数据库、位置端口与照片 URL 生成。
 * @returns 投影读取器。
 */
export function createItemProjectionReader(options: ItemProjectionReaderOptions): ItemProjectionReader {
  const favoriteMemberId = options.memberId ?? null;
  return {
    async get(familyId, itemId) {
      const [projection] = await loadItemSearchProjections(
        options.db,
        familyId,
        [itemId],
        options.location,
        options.photoUrl,
        favoriteMemberId,
      );
      return projection ?? null;
    },
    async getMany(familyId, itemIds) {
      return loadItemSearchProjections(
        options.db,
        familyId,
        itemIds,
        options.location,
        options.photoUrl,
        favoriteMemberId,
      );
    },
  };
}

/**
 * 批量查询成员收藏物品 id（search favorite 过滤端口实现）。
 *
 * @param db 数据库执行器。
 * @param familyId 家庭作用域（join items 防跨家庭命中）。
 * @param memberId 成员 id。
 * @param itemIds 候选物品 id 列表（空数组返回空集）。
 * @returns 已收藏物品 id 集合。
 */
export async function loadFavoritedItemIds(
  db: Queryable,
  familyId: string,
  memberId: string,
  itemIds: readonly string[],
): Promise<ReadonlySet<string>> {
  if (itemIds.length === 0) return new Set();
  const result = await db.query<{ item_id: string }>(
    `SELECT f.item_id
       FROM item_favorites f
       JOIN items i ON i.id = f.item_id
      WHERE f.member_id = $1 AND i.family_id = $2 AND f.item_id = ANY($3::uuid[])`,
    [memberId, familyId, [...new Set(itemIds)]],
  );
  return new Set(result.rows.map((row) => row.item_id));
}

/**
 * 创建成员收藏读取器（API/Worker 组合根注入 search 的 `favorites` 端口，BIM-4）。
 *
 * @param options 数据库只读执行器。
 * @returns 收藏读取器；签名与 backend-platform 的 `FavoriteItemReader` 端口一致：
 * `getFavoritedItemIds(familyId, memberId, itemIds): Promise<ReadonlySet<string>>`。
 */
export function createFavoriteItemReader(options: FavoriteItemReaderOptions): FavoriteItemReader {
  return {
    getFavoritedItemIds(familyId, memberId, itemIds) {
      return loadFavoritedItemIds(options.db, familyId, memberId, itemIds);
    },
  };
}
