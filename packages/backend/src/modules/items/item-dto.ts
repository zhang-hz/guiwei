import type { ActiveBorrowRow, ItemDetailRow, ItemPhotoRow, ItemSummaryRow, Queryable } from './repository.js';
import { listItemPhotos, listItemTags } from './repository.js';
import type { ItemModelResolution } from './item-model-resolution.js';

/**
 * 物品模型 DTO（绑定 id 取物品行；渲染字段取回退链解析结果）。
 *
 * @param row 物品行（绑定字段）。
 * @param resolution 回退链解析结果（可空：非详情/旧调用未解析时退化为绑定值）。
 * @returns `ItemModelRef` 形状对象。
 */
export function modelRefDto(
  row: Pick<ItemDetailRow, 'model_id' | 'model_revision' | 'model_revision_digest' | 'model_override'>,
  resolution?: ItemModelResolution,
): Record<string, unknown> {
  const modelId = row.model_id as string;
  return {
    modelId,
    modelName: resolution?.modelName ?? null,
    scope: resolution?.scope ?? null,
    revisionDigest: resolution?.revisionDigest ?? row.model_revision_digest,
    currentRevisionDigest: resolution?.currentRevisionDigest ?? null,
    thumbUrl: resolution?.thumbUrl ?? null,
    manifestUrl: resolution?.manifestUrl ?? null,
    overrides: row.model_override,
    resolvedStatus: resolution?.status ?? 'unavailable',
    unavailableReason: resolution?.reason ?? null,
  };
}

/**
 * 当前借出状态 DTO（详情投影；`overdue` 由服务端按当前时间派生）。
 *
 * @param row 未归还借出记录行。
 * @param now 服务端当前时间（测试可注入）。
 * @returns `ItemDTO.activeBorrow` 形状对象。
 */
export function activeBorrowDto(row: ActiveBorrowRow, now: Date): Record<string, unknown> {
  return {
    id: row.id,
    borrowerMemberId: row.borrower_member_id,
    borrowerName: row.borrower_name,
    quantity: Number(row.quantity),
    outAt: row.out_at.toISOString(),
    dueAt: row.due_at?.toISOString() ?? null,
    overdue: row.due_at !== null && row.due_at.getTime() < now.getTime(),
  };
}

/** 照片 DTO（URL 由媒体端口/服务端生成，禁止客户端拼 storage key）。 */
export function photoDto(
  row: ItemPhotoRow,
  isPrimary: boolean,
  urls: { contentUrl(fileId: string): string; thumbUrl(fileId: string): string } = {
    contentUrl: (fileId) => `/api/v1/media/${fileId}/content`,
    thumbUrl: (fileId) => `/api/v1/media/${fileId}/content`,
  },
): Record<string, unknown> {
  return {
    id: row.id,
    fileId: row.file_id,
    sortOrder: row.sort_order,
    isPrimary,
    url: urls.contentUrl(row.file_id),
    thumbUrl: urls.thumbUrl(row.file_id),
    width: null,
    height: null,
  };
}

/**
 * 物品 DTO（详情）。
 *
 * @param db 执行器。
 * @param row 详情行。
 * @param urls 照片 URL 生成器（缺省固定内容路由）。
 * @param modelResolution 模型回退解析（仅详情传入；列表省略以保持契约可选字段缺省）。
 */
export async function itemDto(
  db: Queryable,
  row: ItemDetailRow,
  urls?: { contentUrl(fileId: string): string; thumbUrl(fileId: string): string },
  modelResolution?: ItemModelResolution,
): Promise<Record<string, unknown>> {
  const photos = await listItemPhotos(db as never, row.id);
  const tags = await listItemTags(db as never, row.id);
  return {
    id: row.id,
    cabinetId: row.cabinet_id,
    roomId: row.room_id ?? null,
    cellKey: row.cell_key ?? null,
    containerId: row.container_id,
    name: row.name,
    description: row.description,
    categoryId: row.category_id,
    categoryPath: row.category_path,
    tags: tags.map((tag) => ({ id: tag.id, name: tag.name, color: tag.color })),
    quantity: Number(row.quantity),
    unit: row.unit,
    status: row.status,
    brand: row.brand,
    barcode: row.barcode,
    manufacturer: row.manufacturer ?? null,
    modelName: row.model_name ?? null,
    color: row.color,
    material: row.material,
    dimensionsCm: row.dimensions_cm,
    attributes: row.attributes,
    packaging: row.packaging,
    specs: row.specs,
    purchaseDate: row.purchase_date,
    purchasePriceCents: row.purchase_price_cents,
    currency: row.currency,
    warrantyUntil: row.warranty_until,
    expiresAt: row.expires_at,
    model: row.model_id === null ? null : modelRefDto(row, modelResolution),
    photos: photos.map((photo, index) => photoDto(photo, index === 0, urls)),
    isFavorite: row.is_favorite,
    inventory: null,
    lots: [],
    lastUsedAt: row.last_used_at?.toISOString() ?? null,
    lastMovedAt: row.last_moved_at?.toISOString() ?? null,
    splitFromItemId: row.split_from_item_id,
    deletedAt: row.deleted_at?.toISOString() ?? null,
    purgeAt:
      row.deleted_at === null
        ? null
        : new Date(row.deleted_at.getTime() + 30 * 24 * 60 * 60 * 1000).toISOString(),
    deletedBy: null,
    version: row.version,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
  };
}

/** 物品摘要 DTO（列表）。 */
export function summaryDto(
  row: ItemSummaryRow,
  modelResolution?: ItemModelResolution,
): Record<string, unknown> {
  return {
    id: row.id,
    name: row.name,
    categoryPath: row.category_path,
    quantity: Number(row.quantity),
    unit: row.unit,
    status: row.status,
    cellKey: row.cell_key,
    containerId: row.container_id,
    photos: [],
    model: row.model_id === null ? null : modelRefDto(row, modelResolution),
    isFavorite: row.is_favorite,
    inventory: null,
    deletedAt: row.deleted_at?.toISOString() ?? null,
    purgeAt:
      row.deleted_at === null
        ? null
        : new Date(row.deleted_at.getTime() + 30 * 24 * 60 * 60 * 1000).toISOString(),
    deletedBy: null,
    version: row.version,
    updatedAt: row.updated_at.toISOString(),
  };
}

/** cursor 编解码（keyset：sortKey + id）。 */
export function encodeCursor(sortKey: string, id: string): string {
  return Buffer.from(JSON.stringify({ k: sortKey, id }), 'utf8').toString('base64url');
}

/** 解析 cursor；非法返回 null。 */
export function decodeItemCursor(cursor: string | undefined): { keys: string[]; id: string } | null {
  if (cursor === undefined) return null;
  try {
    const parsed = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')) as {
      k?: unknown;
      id?: unknown;
    };
    if (typeof parsed.k !== 'string' || typeof parsed.id !== 'string') return null;
    return { keys: [parsed.k], id: parsed.id };
  } catch {
    return null;
  }
}

/** 物品服务。 */
