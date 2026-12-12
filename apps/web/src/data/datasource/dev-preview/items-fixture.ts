/**
 * DEV 预览物品夹具（仅 DEV，生产构建不包含本模块）。
 *
 * 职责：为物品详情/列表/回收站/借还/分类标签预览提供契约一致的种子物品与稳定时间戳。
 * 边界：不做任何写操作；写路径与状态机在 `items.ts` 与 `taxonomy.ts`。
 */
import { previewItemModelRef } from "./model-content-fixtures";
import type { ItemDTO } from "@guiwei/shared";

import type { PreviewPlacementResolver } from "./items";

/** 固定时间戳：夹具时间必须稳定，避免同一次运行内列表排序抖动。 */
export const BASE_TIME = "2026-01-01T00:00:00Z";

/** 一天毫秒数（回收站夹具按当前时间推导，保证始终处于 30 天保留期内）。 */
const DAY_MS = 24 * 60 * 60 * 1000;

/** 回收站夹具：2 天前删除、28 天后到期。 */
export const DELETED_AT = new Date(Date.now() - 2 * DAY_MS).toISOString();

/** 回收站计划清理时间。 */
const PURGE_AT = new Date(Date.now() + 28 * DAY_MS).toISOString();

/** 借出夹具：10 天前借出、3 天前到期（逾期），用于验证借还/逾期提示。 */
const BORROW_OUT_AT = new Date(Date.now() - 10 * DAY_MS).toISOString();
const BORROW_DUE_AT = new Date(Date.now() - 3 * DAY_MS).toISOString();

/** 临期夹具：3 天后到期，验证临期筛选与提示。 */
const EXPIRES_SOON_AT = new Date(Date.now() + 3 * DAY_MS).toISOString();

/** 预览分类 id（与 `taxonomy.ts` 的种子目录一致）。 */
export const PREVIEW_CATEGORY = {
  kitchen: "cat-sys-kitchen",
  docs: "cat-sys-docs",
  digital: "cat-sys-digital",
  camping: "cat-sys-camping",
  medicine: "cat-sys-medicine",
  familyOutdoor: "cat-fam-outdoor",
  familyTravelDocs: "cat-fam-travel-docs",
  familyCharger: "cat-fam-charger",
} as const;

/** 预览标签 id（与 `taxonomy.ts` 的种子标签一致）。 */
export const PREVIEW_TAG = {
  important: "tag-preview-important",
  travel: "tag-preview-travel",
  consumable: "tag-preview-consumable",
  camping: "tag-preview-camping",
} as const;

/** 由预览内容构造物品 DTO；`ItemResponse.parse` 在页面层兜底校验。 */
export function itemBase(id: string, overrides: Partial<ItemDTO>): ItemDTO {
  return {
    id,
    cabinetId: null,
    roomId: null,
    cellKey: null,
    containerId: null,
    name: "预览物品",
    description: null,
    categoryId: null,
    categoryPath: null,
    tags: [],
    quantity: 1,
    unit: "件",
    status: "stored",
    brand: null,
    barcode: null,
    manufacturer: null,
    modelName: null,
    color: null,
    material: null,
    dimensionsCm: null,
    attributes: {},
    packaging: null,
    specs: [],
    purchaseDate: null,
    purchasePriceCents: null,
    currency: null,
    warrantyUntil: null,
    expiresAt: null,
    model: null,
    photos: [],
    isFavorite: false,
    activeBorrow: null,
    inventory: null,
    lots: [],
    lastUsedAt: null,
    lastMovedAt: null,
    splitFromItemId: null,
    deletedAt: null,
    purgeAt: null,
    deletedBy: null,
    version: 1,
    createdAt: BASE_TIME,
    updatedAt: BASE_TIME,
    ...overrides,
  };
}

/** 种子夹具构造参数（位置与照片地址由预览装配提供）。 */
export interface PreviewSeedOptions {
  campingCellKey: string;
  campingBoxId: string | null;
  bedroomRoomId: string;
  hallRoomId: string;
  photoUrl: string;
  resolvePlacement: PreviewPlacementResolver;
}

/** 构建预览种子物品（含借出中与临期两条边界夹具）。 */
export function buildPreviewSeedItems(options: PreviewSeedOptions): ItemDTO[] {
  const { campingCellKey, campingBoxId, bedroomRoomId, hallRoomId, photoUrl } = options;
  const camping: ItemDTO = itemBase("item-preview-camping", {
    name: "露营头灯",
    description: "露营打包用，电池放在收纳盒里",
    categoryId: PREVIEW_CATEGORY.familyOutdoor,
    categoryPath: "露营 / 露营装备",
    tags: [
      { id: PREVIEW_TAG.important, name: "重要", color: null },
      { id: PREVIEW_TAG.camping, name: "露营", color: null },
    ],
    roomId: bedroomRoomId,
    cellKey: campingCellKey,
    containerId: campingBoxId,
    brand: "山力士",
    color: "#c9805c",
    dimensionsCm: { w: 6, h: 5, d: 3 },
    specs: [{ label: "亮度", value: "400lm" }],
    photos: [
      {
        id: "photo-preview-camping",
        fileId: "file-preview-camping",
        sortOrder: 0,
        isPrimary: true,
        url: photoUrl,
        thumbUrl: photoUrl,
        width: 96,
        height: 96,
      },
    ],
    model: previewItemModelRef({
      modelId: "model-preview-lamp",
      name: "预览头灯",
      scope: "system",
      seed: "lamp",
    }),
    inventory: {
      itemId: "item-preview-camping",
      total: 10,
      remaining: 3,
      unit: "节",
      lowThreshold: 4,
      effectiveThreshold: 4,
      low: true,
      version: 1,
      updatedAt: BASE_TIME,
    },
  });

  const passport: ItemDTO = itemBase("item-preview-passport", {
    name: "护照",
    description: "出行证件",
    categoryId: PREVIEW_CATEGORY.familyTravelDocs,
    categoryPath: "证件 / 旅行证件",
    tags: [{ id: PREVIEW_TAG.travel, name: "出行", color: null }],
    roomId: hallRoomId,
    quantity: 2,
    purchaseDate: "2024-03-01",
    warrantyUntil: null,
    photos: [],
  });

  const charger: ItemDTO = itemBase("item-preview-charger", {
    name: "旅行充电器",
    description: "65W 氮化镓，出差常带",
    categoryId: PREVIEW_CATEGORY.familyCharger,
    categoryPath: "数码 / 充电配件",
    tags: [{ id: PREVIEW_TAG.travel, name: "出行", color: null }],
    roomId: hallRoomId,
    isFavorite: true,
    updatedAt: "2026-01-03T00:00:00Z",
  });

  const mug: ItemDTO = itemBase("item-preview-mug", {
    name: "保温杯",
    description: "厨房抽屉里的备用杯",
    categoryId: PREVIEW_CATEGORY.kitchen,
    categoryPath: "厨房",
    roomId: hallRoomId,
    cellKey: null,
    updatedAt: "2026-01-02T00:00:00Z",
  });

  const cable: ItemDTO = itemBase("item-preview-cable", {
    name: "旧数据线",
    description: "已损坏待清理",
    categoryId: PREVIEW_CATEGORY.digital,
    categoryPath: "数码",
    roomId: hallRoomId,
    quantity: 2,
    deletedAt: DELETED_AT,
    purgeAt: PURGE_AT,
    deletedBy: { id: "member-preview", displayName: "林太" },
    version: 2,
    updatedAt: "2026-01-05T00:00:00Z",
  });

  // 借出中：验证详情借还卡、逾期提示与「借出中」筛选。
  const tent: ItemDTO = itemBase("item-preview-tent", {
    name: "双人帐篷",
    description: "借给阿哲露营用，约定 3 天前还",
    categoryId: PREVIEW_CATEGORY.familyOutdoor,
    categoryPath: "露营 / 露营装备",
    tags: [{ id: PREVIEW_TAG.camping, name: "露营", color: null }],
    roomId: bedroomRoomId,
    status: "lent",
    quantity: 1,
    unit: "顶",
    activeBorrow: {
      id: "borrow-preview-tent",
      borrowerMemberId: "member-preview-2",
      borrowerName: "阿哲",
      quantity: 1,
      outAt: BORROW_OUT_AT,
      dueAt: BORROW_DUE_AT,
      overdue: true,
    },
    updatedAt: BORROW_OUT_AT,
  });

  // 临期：验证临期筛选与到期提示（非库存型按 expiresAt 计算）。
  const medicine: ItemDTO = itemBase("item-preview-medicine", {
    name: "感冒药",
    description: "常备药，注意有效期",
    categoryId: PREVIEW_CATEGORY.medicine,
    categoryPath: "药品",
    tags: [{ id: PREVIEW_TAG.consumable, name: "消耗品", color: null }],
    roomId: hallRoomId,
    quantity: 2,
    unit: "盒",
    expiresAt: EXPIRES_SOON_AT.slice(0, 10),
    updatedAt: "2026-01-04T00:00:00Z",
  });

  return [camping, passport, charger, mug, cable, tent, medicine];
}
