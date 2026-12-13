/**
 * 物品详情/编辑测试夹具（仅测试使用）。
 *
 * 生产代码不引用本文件；集中一份 DTO 夹具，避免各测试重复手写 40 个字段。
 */
import { ItemDTO } from "@guiwei/shared";
import type { ItemDTO as ItemDTOType, ItemHistoryEvent, ItemPhoto } from "@guiwei/shared";

/** 物品 DTO 夹具：默认有位置、尺寸、一张主图与一个扩展属性键。 */
export function makeItemDTO(overrides: Partial<ItemDTOType> = {}): ItemDTOType {
  return ItemDTO.parse({
    id: "item-1",
    cabinetId: "cab-1",
    roomId: "room-1",
    cellKey: "s0:r0:c0",
    containerId: null,
    name: "保温杯",
    description: "放在上层",
    categoryId: null,
    categoryPath: "厨房 / 杯具",
    tags: [{ id: "tag-1", name: "常备", color: null }],
    quantity: 2,
    unit: "件",
    status: "stored",
    brand: null,
    barcode: null,
    color: "#C9805C",
    material: null,
    dimensionsCm: { w: 7, h: 22, d: 7 },
    attributes: { customFlag: true },
    packaging: null,
    specs: [{ label: "容量", value: "500ml" }],
    purchaseDate: null,
    purchasePriceCents: null,
    currency: null,
    warrantyUntil: null,
    expiresAt: null,
    model: null,
    photos: [makePhoto()],
    isFavorite: false,
    inventory: null,
    lots: [],
    lastUsedAt: null,
    lastMovedAt: null,
    splitFromItemId: null,
    deletedAt: null,
    purgeAt: null,
    deletedBy: null,
    version: 3,
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:00:00Z",
    ...overrides,
  });
}

/** 照片夹具。 */
export function makePhoto(overrides: Partial<ItemPhoto> = {}): ItemPhoto {
  return {
    id: "photo-1",
    fileId: "file-1",
    sortOrder: 0,
    isPrimary: true,
    url: "https://example.test/photo-1.jpg",
    thumbUrl: "https://example.test/photo-1-thumb.jpg",
    width: 1200,
    height: 900,
    ...overrides,
  };
}

/** 模型绑定夹具。 */
export function makeModelRef(
  overrides: Partial<NonNullable<ItemDTOType["model"]>> = {},
): NonNullable<ItemDTOType["model"]> {
  return {
    modelId: "model-doc-1",
    modelName: "示例模型",
    scope: "system",
    revisionDigest: "sha256:2222222222222222222222222222222222222222222222222222222222222222",
    currentRevisionDigest: "sha256:3333333333333333333333333333333333333333333333333333333333333333",
    thumbUrl: null,
    manifestUrl: "/api/v1/models/model-doc-1/revisions/sha256:2222222222222222222222222222222222222222222222222222222222222222",
    overrides: {},
    resolvedStatus: "exact",
    unavailableReason: null,
    ...overrides,
  };
}

/** 历史事件夹具。 */
export function makeHistoryEvent(overrides: Partial<ItemHistoryEvent> = {}): ItemHistoryEvent {
  return {
    id: "event-1",
    type: "model_changed",
    at: "2026-01-01T00:00:00Z",
    actor: { memberId: "member-1", displayName: "林先生" },
    data: {},
    ...overrides,
  };
}
