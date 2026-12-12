/**
 * DEV 预览物品夹具与内存写实现（仅 DEV，生产构建不包含本模块）。
 *
 * 职责：为 `/add`、`/inbox`、`/trash`、`/items`、`/items/:id` 等页面提供契约一致的物品读写：
 * - 读路径按 `ItemsQuery` 的 `inbox/trash/favorite/cabinetId/categoryId/tagId/low/expiring/borrowed/q/sort`
 *   过滤并游标分页；
 * - 写路径（创建/编辑/移动/收藏/软删/恢复/彻底删除/拆分/借出/归还）在内存中真实生效，
 *   让交互、缓存失效与成功页动作可以在没有后端时被 E2E 断言；
 * - 所有响应经共享 schema 构造或由页面层校验，避免夹具字段漂移。
 *
 * 边界：夹具生命周期与页面会话一致，刷新即重置；不模拟并发写与真实容量计算。
 */
import {
  BorrowRecordDTO,
  BorrowResponse,
  FavoriteResponse,
  HistoryResponse,
  ItemDeleteResponse,
  ItemListResponse,
  ItemMoveResponse,
  ItemResponse,
  SplitItemResponse,
  type AddPhotosRequest,
  type BorrowRecordStatusFilter,
  type BorrowRequest,
  type CreateItemRequest,
  type FavoriteRequest,
  type HistoryQuery,
  type ItemDTO,
  type ItemPhoto,
  type ItemsQuery,
  type ItemTag,
  type MoveItemRequest,
  type PatchItemModelRequest,
  type PatchItemRequest,
  type ReturnRequest,
  type SplitItemRequest,
  type UpdatePhotoRequest,
} from "@guiwei/shared";

import { AppError } from "../../http/app-error";
import { BASE_TIME, DELETED_AT, buildPreviewSeedItems, itemBase } from "./items-fixture";
import { previewDigest, previewManifestUrl, previewSvg } from "./model-content-fixtures";
import { cursorOffset, filterItems, sortItems } from "./items-query";
import {
  createdEvent,
  modelEvent,
  movedEvent,
  photosOf,
  statusEvent,
} from "./items-history";

/** 物品位置解析：把格位/容器 key 映射回柜体与房间（由预览位置树提供）。 */
export interface PreviewPlacementResolver {
  cell(cellKey: string): { cabinetId: string; roomId: string } | null;
  container(containerId: string): { cellKey: string; cabinetId: string; roomId: string } | null;
}

/**
 * 分类/标签解析器：把实体 id 投影为物品摘要需要的路径与标签（由预览目录提供）。
 *
 * 真实后端把该投影放在 DTO 组装层；预览把同一职责交给目录模块，避免物品仓库
 * 再维护第二份目录。缺失 id 时返回 null/空数组（不伪造分类）。
 */
export interface PreviewTaxonomyResolver {
  categoryPath(categoryId: string): string | null;
  tags(tagIds: readonly string[]): ItemTag[];
}

/** 物品夹具的构造参数。 */
export interface PreviewItemStoreOptions {
  /** 首页/详情夹具引用的格位 key（由预览位置树生成）。 */
  campingCellKey: string;
  /** 首页/详情夹具引用的收纳盒 id。 */
  campingBoxId: string | null;
  /** 次卧房间 id（格位所在房间）。 */
  bedroomRoomId: string;
  /** 玄关房间 id（待归位物品所在房间）。 */
  hallRoomId: string;
  /** 内联照片地址（避免图片请求 404）。 */
  photoUrl: string;
  /** 位置解析器；缺失格位/容器时保留 inbox 语义。 */
  resolvePlacement: PreviewPlacementResolver;
  /** 是否模拟 409 版本冲突（`?conflict=1`）。 */
  conflict: () => boolean;
  /** 分类/标签目录解析器。 */
  taxonomy: PreviewTaxonomyResolver;
}

/** 物品内存仓库：页面八类写操作与列表/详情/历史读。 */
export interface PreviewItemStore {
  list(query?: Partial<ItemsQuery>): ItemListResponse;
  get(itemId: string): ItemDTO;
  create(input: CreateItemRequest): ItemResponse;
  patch(itemId: string, input: PatchItemRequest): ItemResponse;
  /** 绑定模型到物品（预览只更新展示引用，不改位置/库存）。 */
  patchModel(itemId: string, input: PatchItemModelRequest, ifMatch?: number | string | null): ItemResponse;
  /** 挂接已上传照片（预览把文件 id 挂到内存照片，不处理真实内容）。 */
  addPhotos(itemId: string, input: AddPhotosRequest): { photos: ItemPhoto[] };
  /** 更新照片排序或设为主图（与真实端点的整体重排语义一致）。 */
  updatePhoto(itemId: string, photoId: string, input: UpdatePhotoRequest): { photos: ItemPhoto[] };
  /** 删除照片并把最小 sortOrder 升为主图。 */
  deletePhoto(itemId: string, photoId: string): { photos: ItemPhoto[] };
  move(itemId: string, input: MoveItemRequest): ItemMoveResponse;
  favorite(itemId: string, input: FavoriteRequest): FavoriteResponse;
  remove(itemId: string): ItemDeleteResponse;
  restore(itemId: string): ItemResponse;
  purge(itemId: string): void;
  split(itemId: string, input: SplitItemRequest): SplitItemResponse;
  history(itemId: string, query?: HistoryQuery): HistoryResponse;
  /** 首页最近归位摘要使用的种子快照（不含删除项）。 */
  seedItems(): readonly ItemDTO[];
  /** 全部物品（含回收站；目录引用计数与借还列表使用）。 */
  allItems(): readonly ItemDTO[];
  /** 登记借出（状态置 lent；同物品重复借出 409）。 */
  borrow(itemId: string, input: BorrowRequest): BorrowResponse;
  /** 登记归还（状态回 stored；无未归还记录 409）。 */
  returnItem(itemId: string, input: ReturnRequest): BorrowResponse;
  /** 借还记录（逾期由读取时按当前时间派生）。 */
  borrowRecords(status: BorrowRecordStatusFilter): BorrowRecordDTO[];
}

/**
 * 创建请求 → 分类路径与标签的展示投影。
 *
 * 有实体 id 时按目录解析（与真实 DTO 一致）；否则回退旧文字属性（识别草稿/兼容数据）。
 */
function attributesOf(
  input: CreateItemRequest,
  taxonomy: PreviewTaxonomyResolver,
): { categoryPath: string | null; tags: ItemTag[] } {
  const categoryLabel = input.attributes["categoryLabel"];
  const tagLabels = input.attributes["tagLabels"];
  const entityPath = input.categoryId ? taxonomy.categoryPath(input.categoryId) : null;
  const entityTags = input.tagIds.length > 0 ? taxonomy.tags(input.tagIds) : [];
  return {
    categoryPath:
      entityPath ?? (typeof categoryLabel === "string" && categoryLabel.length > 0 ? categoryLabel : null),
    tags:
      entityTags.length > 0
        ? entityTags
        : Array.isArray(tagLabels)
          ? tagLabels
              .filter((label): label is string => typeof label === "string")
              .map((label, index) => ({ id: `tag-preview-${index}`, name: label, color: null }))
          : [],
  };
}

/** 页面创建后位置的回填：格位/容器解析失败时退回待归位，避免出现悬空位置。 */
function placementOf(
  input: CreateItemRequest,
  resolvePlacement: PreviewPlacementResolver,
): Pick<ItemDTO, "cabinetId" | "roomId" | "cellKey" | "containerId"> {
  const placement = input.placement;
  if ("cellKey" in placement) {
    const cell = resolvePlacement.cell(placement.cellKey);
    return {
      cabinetId: cell?.cabinetId ?? null,
      roomId: cell?.roomId ?? null,
      cellKey: placement.cellKey,
      containerId: null,
    };
  }
  if ("containerId" in placement) {
    const container = resolvePlacement.container(placement.containerId);
    return {
      cabinetId: container?.cabinetId ?? null,
      roomId: container?.roomId ?? null,
      cellKey: container?.cellKey ?? null,
      containerId: placement.containerId,
    };
  }
  return { cabinetId: null, roomId: null, cellKey: null, containerId: null };
}

/** 当前时间（写操作用；仅预览，不做确定性断言）。 */
function nowIso(): string {
  return new Date().toISOString();
}

/** 物品不存在（与真实 API 同码）。 */
function notFound(itemId: string): AppError {
  return new AppError({
    code: "NOT_FOUND",
    status: 404,
    title: "NOT_FOUND",
    detail: `物品 ${itemId} 不存在或已被删除`,
  });
}

/** 版本冲突（`?conflict=1` 时模拟）。 */
function conflict(): AppError {
  return new AppError({
    code: "CONFLICT",
    status: 409,
    title: "CONFLICT",
    detail: "物品已被其他成员修改（预览模拟冲突）",
  });
}

/** 创建预览物品仓库。 */
export function createPreviewItemStore(options: PreviewItemStoreOptions): PreviewItemStore {
  const { resolvePlacement, taxonomy, photoUrl } = options;
  const items = new Map<string, ItemDTO>(
    buildPreviewSeedItems(options).map((item) => [item.id, item] as const),
  );

  /** 借还记录快照：状态由物品 `activeBorrow` 与归还时间派生（读取时计算 overdue）。 */
  const borrowRecords = new Map<
    string,
    {
      id: string;
      itemId: string;
      borrowerMemberId: string | null;
      borrowerName: string;
      quantity: number;
      outAt: string;
      dueAt: string | null;
      returnedAt: string | null;
      note: string | null;
      version: number;
    }
  >();
  const tentSeed = items.get("item-preview-tent");
  if (tentSeed?.activeBorrow) {
    const active = tentSeed.activeBorrow;
    borrowRecords.set(active.id, {
      id: active.id,
      itemId: tentSeed.id,
      borrowerMemberId: active.borrowerMemberId,
      borrowerName: active.borrowerName,
      quantity: active.quantity,
      outAt: active.outAt,
      dueAt: active.dueAt,
      returnedAt: null,
      note: "露营结束后归还",
      version: 1,
    });
  }
  let borrowSequence = borrowRecords.size;

  let createdSequence = 0;
  let splitSequence = 0;
  let photoSequence = 0;

  const requireItem = (itemId: string): ItemDTO => {
    const item = items.get(itemId);
    if (!item) throw notFound(itemId);
    return item;
  };

  const replace = (next: ItemDTO): ItemDTO => {
    items.set(next.id, next);
    return next;
  };

  return {
    list(query = {}) {
      const offset = cursorOffset(query.cursor);
      const limit = query.limit ?? 20;
      const sort = query.sort ?? "updatedAt";
      const filtered = sortItems(filterItems([...items.values()], query), sort);
      const page = filtered.slice(offset, offset + limit);
      const nextOffset = offset + page.length;
      const hasMore = nextOffset < filtered.length;
      return ItemListResponse.parse({
        items: page.map((item) => item),
        nextCursor: hasMore ? `preview-items-${nextOffset}` : null,
        hasMore,
        total: filtered.length,
      });
    },

    get(itemId) {
      return requireItem(itemId);
    },

    create(input) {
      createdSequence += 1;
      const { categoryPath, tags } = attributesOf(input, taxonomy);
      const placement = placementOf(input, resolvePlacement);
      const createdAt = nowIso();
      const photos = input.photoFileIds.map((fileId, index) => ({
        id: `photo-preview-${createdSequence}-${index}`,
        fileId,
        sortOrder: index,
        isPrimary: index === 0,
        url: photoUrl,
        thumbUrl: photoUrl,
        width: 96,
        height: 96,
      }));
      const inventory =
        input.inventory === null || input.inventory === undefined
          ? null
          : {
              itemId: `item-preview-created-${createdSequence}`,
              total: input.inventory.total,
              remaining: input.inventory.total,
              unit: input.inventory.unit,
              lowThreshold: input.inventory.lowThreshold ?? null,
              effectiveThreshold: input.inventory.lowThreshold ?? 0,
              low: false,
              version: 1,
              updatedAt: createdAt,
            };
      // 创建请求的初始批次在预览里落成可读批次行，详情页库存卡据此展示。
      const lots = (input.lots ?? []).map((lot, index) => ({
        id: `lot-preview-created-${createdSequence}-${index}`,
        batchNo: lot.batchNo ?? null,
        expiresAt: lot.expiresAt ?? null,
        quantity: lot.quantity,
        note: lot.note ?? null,
        version: 1,
        createdAt,
        updatedAt: createdAt,
      }));
      const item = itemBase(`item-preview-created-${createdSequence}`, {
        ...placement,
        name: input.name,
        description: input.description ?? null,
        categoryId: input.categoryId,
        categoryPath,
        tags,
        quantity: input.quantity,
        unit: input.unit,
        brand: input.brand ?? null,
        barcode: input.barcode ?? null,
        color: input.color ?? null,
        material: input.material ?? null,
        dimensionsCm: input.dimensionsCm ?? null,
        attributes: input.attributes,
        packaging: input.packaging ?? null,
        specs: input.specs,
        purchaseDate: input.purchaseDate ?? null,
        purchasePriceCents: input.purchasePriceCents ?? null,
        currency: input.currency ?? null,
        warrantyUntil: input.warrantyUntil ?? null,
        expiresAt: input.expiresAt ?? null,
        photos,
        inventory,
        lots,
        splitFromItemId: input.splitFromItemId ?? null,
        createdAt,
        updatedAt: createdAt,
      });
      replace(item);
      return ItemResponse.parse({ item });
    },

    patch(itemId, input) {
      if (options.conflict()) throw conflict();
      const current = requireItem(itemId);
      const next: ItemDTO = {
        ...current,
        ...(input.name === undefined ? {} : { name: input.name }),
        ...(input.description === undefined ? {} : { description: input.description }),
        ...(input.brand === undefined ? {} : { brand: input.brand }),
        ...(input.barcode === undefined ? {} : { barcode: input.barcode }),
        ...(input.color === undefined ? {} : { color: input.color }),
        ...(input.material === undefined ? {} : { material: input.material }),
        ...(input.dimensionsCm === undefined ? {} : { dimensionsCm: input.dimensionsCm }),
        ...(input.attributes === undefined ? {} : { attributes: input.attributes }),
        ...(input.packaging === undefined ? {} : { packaging: input.packaging }),
        ...(input.quantity === undefined ? {} : { quantity: input.quantity }),
        ...(input.status === undefined ? {} : { status: input.status }),
        ...(input.categoryId === undefined
          ? {}
          : {
              categoryId: input.categoryId,
              categoryPath: input.categoryId ? taxonomy.categoryPath(input.categoryId) : null,
            }),
        ...(input.tagIds === undefined ? {} : { tags: taxonomy.tags(input.tagIds) }),
        ...(input.unit === undefined ? {} : { unit: input.unit }),
        ...(input.purchaseDate === undefined ? {} : { purchaseDate: input.purchaseDate }),
        ...(input.warrantyUntil === undefined ? {} : { warrantyUntil: input.warrantyUntil }),
        ...(input.expiresAt === undefined ? {} : { expiresAt: input.expiresAt }),
        ...(input.specs === undefined ? {} : { specs: input.specs }),
        ...(input.manufacturer === undefined ? {} : { manufacturer: input.manufacturer }),
        ...(input.modelName === undefined ? {} : { modelName: input.modelName }),
        ...(input.purchasePriceCents === undefined ? {} : { purchasePriceCents: input.purchasePriceCents }),
        ...(input.currency === undefined ? {} : { currency: input.currency }),
        version: current.version + 1,
        updatedAt: nowIso(),
      };
      return ItemResponse.parse({ item: replace(next) });
    },

    addPhotos(itemId, input) {
      const current = requireItem(itemId);
      if (current.photos.length + input.fileIds.length > 10) {
        throw new AppError({
          code: "VALIDATION_FAILED",
          status: 422,
          title: "照片过多",
          detail: "每个物品最多 10 张照片",
        });
      }
      photoSequence += 1;
      const start = current.photos.reduce((max, photo) => Math.max(max, photo.sortOrder + 1), 0);
      const added: ItemPhoto[] = input.fileIds.map((fileId, index) => ({
        id: `photo-preview-${photoSequence}-${index}`,
        fileId,
        sortOrder: start + index,
        isPrimary: false,
        url: photoUrl,
        thumbUrl: photoUrl,
        width: 96,
        height: 96,
      }));
      const photos = photosOf([...current.photos, ...added]);
      replace({ ...current, photos });
      return { photos };
    },

    updatePhoto(itemId, photoId, input) {
      const current = requireItem(itemId);
      const target = current.photos.find((photo) => photo.id === photoId);
      if (!target) throw notFound(itemId);
      let photos = current.photos.map((photo) => ({ ...photo }));
      if (input.isPrimary === true) {
        photos = photos.map((photo) => ({ ...photo, sortOrder: photo.sortOrder + 1 }));
        const promoted = photos.find((photo) => photo.id === photoId);
        if (promoted) promoted.sortOrder = 0;
      } else if (input.sortOrder !== undefined) {
        const moved = photos.find((photo) => photo.id === photoId);
        if (moved) moved.sortOrder = input.sortOrder;
      }
      const next = photosOf(photos);
      replace({ ...current, photos: next });
      return { photos: next };
    },

    deletePhoto(itemId, photoId) {
      const current = requireItem(itemId);
      const remaining = photosOf(current.photos.filter((photo) => photo.id !== photoId)).map(
        (photo, index) => ({ ...photo, sortOrder: index }),
      );
      replace({ ...current, photos: remaining });
      return { photos: photosOf(remaining) };
    },

    patchModel(itemId, input, ifMatch) {
      const current = requireItem(itemId);
      if (ifMatch !== undefined && ifMatch !== null && current.version !== Number(ifMatch)) {
        throw conflict();
      }
      const next: ItemDTO = {
        ...current,
        model:
          input.modelId === null
            ? null
            : {
                modelId: input.modelId,
                modelName: "预览模型",
                scope: "family",
                revisionDigest: input.revisionDigest ?? previewDigest(`${input.modelId}:revision`),
                currentRevisionDigest: input.revisionDigest ?? previewDigest(`${input.modelId}:revision`),
                thumbUrl: previewSvg("预览模型", "hero"),
                manifestUrl: previewManifestUrl({
                  modelId: input.modelId,
                  contentDigest: input.revisionDigest ?? previewDigest(`${input.modelId}:revision`),
                  name: "预览模型",
                }),
                overrides: input.overrides ?? {},
                resolvedStatus: "exact",
                unavailableReason: null,
              },
        version: current.version + 1,
        updatedAt: nowIso(),
      };
      return ItemResponse.parse({ item: replace(next) });
    },

    move(itemId, input) {
      if (options.conflict()) throw conflict();
      const current = requireItem(itemId);
      const from = {
        cabinetId: current.cabinetId,
        cellKey: current.cellKey,
        containerId: current.containerId,
      };
      let placement: Pick<ItemDTO, "cabinetId" | "roomId" | "cellKey" | "containerId">;
      if ("cellKey" in input.to) {
        const cell = resolvePlacement.cell(input.to.cellKey);
        placement = {
          cabinetId: cell?.cabinetId ?? null,
          roomId: cell?.roomId ?? null,
          cellKey: input.to.cellKey,
          containerId: null,
        };
      } else if ("containerId" in input.to) {
        const container = resolvePlacement.container(input.to.containerId);
        placement = {
          cabinetId: container?.cabinetId ?? null,
          roomId: container?.roomId ?? null,
          cellKey: container?.cellKey ?? null,
          containerId: input.to.containerId,
        };
      } else {
        placement = { cabinetId: null, roomId: null, cellKey: null, containerId: null };
      }
      const next: ItemDTO = {
        ...current,
        ...placement,
        lastMovedAt: nowIso(),
        version: current.version + 1,
        updatedAt: nowIso(),
      };
      replace(next);
      return ItemMoveResponse.parse({
        item: next,
        from,
        capacity: null,
        version: next.version,
      });
    },

    favorite(itemId, input) {
      const current = requireItem(itemId);
      const next: ItemDTO = {
        ...current,
        isFavorite: input.isFavorite,
        version: current.version + 1,
        updatedAt: nowIso(),
      };
      replace(next);
      return FavoriteResponse.parse({
        itemId,
        isFavorite: next.isFavorite,
        version: next.version,
      });
    },

    remove(itemId) {
      const current = requireItem(itemId);
      const deletedAt = nowIso();
      const next: ItemDTO = {
        ...current,
        deletedAt,
        purgeAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString(),
        deletedBy: { id: "member-preview", displayName: "林太" },
        version: current.version + 1,
        updatedAt: deletedAt,
      };
      replace(next);
      return ItemDeleteResponse.parse({ ok: true, version: next.version, deletedAt });
    },

    restore(itemId) {
      const current = requireItem(itemId);
      const next: ItemDTO = {
        ...current,
        deletedAt: null,
        purgeAt: null,
        deletedBy: null,
        version: current.version + 1,
        updatedAt: nowIso(),
      };
      return ItemResponse.parse({ item: replace(next) });
    },

    purge(itemId) {
      const current = requireItem(itemId);
      if (!current.deletedAt) {
        throw new AppError({
          code: "CONFLICT",
          status: 409,
          title: "CONFLICT",
          detail: "只有回收站中的物品可以彻底删除",
        });
      }
      items.delete(itemId);
    },

    split(itemId, input) {
      const current = requireItem(itemId);
      if (current.inventory) {
        throw new AppError({
          code: "VALIDATION_FAILED",
          status: 422,
          title: "VALIDATION_FAILED",
          detail: "库存型物品不能拆分",
        });
      }
      if (input.splitCount >= current.quantity) {
        throw new AppError({
          code: "VALIDATION_FAILED",
          status: 422,
          title: "VALIDATION_FAILED",
          detail: "拆出数量必须小于原数量",
        });
      }
      splitSequence += 1;
      const source = replace({
        ...current,
        quantity: current.quantity - input.splitCount,
        version: current.version + 1,
        updatedAt: nowIso(),
      });
      const created = replace({
        ...current,
        id: `item-preview-split-${splitSequence}`,
        name: current.name,
        quantity: input.splitCount,
        isFavorite: false,
        splitFromItemId: current.id,
        version: 1,
        createdAt: nowIso(),
        updatedAt: nowIso(),
      });
      return SplitItemResponse.parse({ sourceItem: source, newItems: [created] });
    },

    history(itemId, query) {
      requireItem(itemId);
      if (itemId === "item-preview-camping") {
        const page2 = query?.cursor === "preview-page-2";
        return HistoryResponse.parse({
          items: page2
            ? [createdEvent("event-preview-3", BASE_TIME)]
            : [
                modelEvent("event-preview-model", "2026-01-05T00:00:00Z"),
                movedEvent("event-preview-2", DELETED_AT),
                statusEvent("event-preview-1", "2026-01-04T00:00:00Z"),
              ],
          nextCursor: page2 ? null : "preview-page-2",
          hasMore: !page2,
        });
      }
      return HistoryResponse.parse({
        items: [createdEvent(`event-preview-${itemId}`, BASE_TIME)],
        nextCursor: null,
        hasMore: false,
      });
    },

    seedItems() {
      return [...items.values()].filter((item) => !item.deletedAt);
    },

    allItems() {
      return [...items.values()];
    },

    borrow(itemId, input) {
      const current = requireItem(itemId);
      if (current.activeBorrow) {
        throw new AppError({
          code: "CONFLICT",
          status: 409,
          title: "CONFLICT",
          detail: "这件物品已经借出，先归还后再借出",
        });
      }
      if (current.deletedAt) {
        throw new AppError({ code: "NOT_FOUND", status: 404, title: "NOT_FOUND" });
      }
      const borrowerName =
        input.borrowerName?.trim() ||
        (input.borrowerMemberId === "member-preview-2" ? "阿哲" : "家庭成员");
      const quantity = input.quantity ?? 1;
      if (quantity > current.quantity) {
        throw new AppError({
          code: "VALIDATION_FAILED",
          status: 422,
          title: "VALIDATION_FAILED",
          detail: "借出数量超过物品当前数量",
        });
      }
      const outAt = nowIso();
      const dueAt = input.dueAt ?? null;
      if (dueAt && Date.parse(dueAt) <= Date.now()) {
        throw new AppError({
          code: "VALIDATION_FAILED",
          status: 422,
          title: "VALIDATION_FAILED",
          detail: "约定归还日不能早于现在",
        });
      }
      borrowSequence += 1;
      const record = {
        id: `borrow-preview-${borrowSequence}`,
        itemId,
        borrowerMemberId: input.borrowerMemberId ?? null,
        borrowerName,
        quantity,
        outAt,
        dueAt,
        returnedAt: null,
        note: input.note ?? null,
        version: 1,
      };
      borrowRecords.set(record.id, record);
      const next: ItemDTO = {
        ...current,
        status: "lent",
        activeBorrow: {
          id: record.id,
          borrowerMemberId: record.borrowerMemberId,
          borrowerName,
          quantity,
          outAt,
          dueAt,
          overdue: false,
        },
        version: current.version + 1,
        updatedAt: outAt,
      };
      replace(next);
      return BorrowResponse.parse({
        item: next,
        borrowRecord: {
          id: record.id,
          outAt,
          dueAt,
          borrowerMemberId: record.borrowerMemberId,
          borrowerName,
        },
      });
    },

    returnItem(itemId, input) {
      const current = requireItem(itemId);
      if (!current.activeBorrow) {
        throw new AppError({
          code: "CONFLICT",
          status: 409,
          title: "CONFLICT",
          detail: "这件物品没有未归还的借出记录",
        });
      }
      const active = current.activeBorrow;
      const returnedAt = nowIso();
      const record = borrowRecords.get(active.id);
      if (record) {
        record.returnedAt = returnedAt;
        record.version += 1;
        if (input.note) record.note = input.note;
      }
      const next: ItemDTO = {
        ...current,
        status: "stored",
        activeBorrow: null,
        version: current.version + 1,
        updatedAt: returnedAt,
      };
      replace(next);
      return BorrowResponse.parse({
        item: next,
        borrowRecord: {
          id: active.id,
          outAt: active.outAt,
          dueAt: active.dueAt,
          borrowerMemberId: active.borrowerMemberId,
          borrowerName: active.borrowerName,
        },
      });
    },

    borrowRecords(status) {
      const now = Date.now();
      const rows = [...borrowRecords.values()].filter((record) => {
        const overdue = record.returnedAt === null && record.dueAt !== null && Date.parse(record.dueAt) < now;
        switch (status) {
          case "active":
            return record.returnedAt === null;
          case "overdue":
            return overdue;
          case "returned":
            return record.returnedAt !== null;
          default:
            return true;
        }
      });
      return rows.map((record) => {
        const item = items.get(record.itemId);
        const overdue =
          record.returnedAt === null && record.dueAt !== null && Date.parse(record.dueAt) < now;
        return BorrowRecordDTO.parse({
          id: record.id,
          itemId: record.itemId,
          itemName: item?.name ?? "已删除物品",
          itemThumbUrl: item?.photos[0]?.thumbUrl ?? null,
          borrowerMemberId: record.borrowerMemberId,
          borrowerName: record.borrowerName,
          quantity: record.quantity,
          outAt: record.outAt,
          dueAt: record.dueAt,
          returnedAt: record.returnedAt,
          note: record.note,
          overdue,
          version: record.version,
        });
      });
    },
  };
}
