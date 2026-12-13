/**
 * DEV 预览商品目录夹具（仅 DEV）。
 *
 * 用途：`/scan`、`/add?barcode=` 与 `/admin/catalog` 商品目录在没有后端时验证：
 * - 命中（hit）→ 结果卡 → 跳转创建；
 * - 未收录（miss）→ 手动填写；
 * - 目录不可用（unavailable，`?catalog=unavailable`）→ 手动兜底；
 * - 商品图准备（prepare）→ 有图/无图两种条码交接；
 * - 家庭商品新建/编辑/停用（管理台商品目录）；
 * - 第三方目录只读与缓存删除（管理台商品目录）。
 *
 * 边界：条码只做精确匹配；第三方目录使用会话内夹具演示只读与删除，不实现 ShowAPI、缓存刷新
 * 或商品合并。写状态只存在当前会话。
 */
import {
  BarcodePrepareResponse,
  CatalogProductListResponse,
  CatalogProductResponse,
  ResolveResponse,
  type BarcodePrepareRequest,
  type CatalogProduct,
  type CatalogProductsQuery,
  type FamilyProductPatchRequest,
  type FamilyProductRequest,
} from "@guiwei/shared";

import { AppError } from "../../http/app-error";
import type { CatalogApi } from "../types";

/** 商品目录预览模拟状态。 */
export type PreviewCatalogMode = "auto" | "miss" | "unavailable";

/** 演示商品：系统与家庭条目对齐 P0 种子目录，第三方条目演示缓存删除。 */
const PRODUCTS: CatalogProduct[] = [
  {
    id: "product-preview-lamp",
    scope: "system",
    name: "山力士露营头灯",
    brand: "山力士",
    manufacturer: null,
    description: null,
    category: "户外 / 照明",
    specs: [
      { label: "亮度", value: "400lm" },
      { label: "防水", value: "IPX4" },
    ],
    packaging: null,
    color: "#C9805C",
    sizeCm: [6, 5, 3],
    suggestedStock: 2,
    suggestedPlace: "次卧衣柜 · 第 1 层",
    tags: ["户外", "露营"],
    barcodes: ["6901028089296"],
    status: "active",
    mergedIntoId: null,
    version: 1,
  },
  {
    id: "product-preview-thermos",
    scope: "system",
    name: "旅行保温杯",
    brand: "膳魔师",
    manufacturer: null,
    description: null,
    category: "厨房 / 饮用",
    specs: [{ label: "容量", value: "500ml" }],
    packaging: null,
    color: "#7D8F72",
    sizeCm: [7, 22, 7],
    suggestedStock: 1,
    suggestedPlace: "厨房吊柜 · 第 1 层",
    tags: ["厨房", "出行"],
    barcodes: ["6904423901187"],
    status: "active",
    mergedIntoId: null,
    version: 1,
  },
  {
    id: "product-preview-cable",
    scope: "system",
    name: "USB-C 编织数据线",
    brand: "绿联",
    manufacturer: null,
    description: null,
    category: "数码 / 线材",
    specs: [{ label: "长度", value: "1m" }],
    packaging: null,
    color: "#6F8199",
    sizeCm: [10, 10, 2],
    suggestedStock: 2,
    suggestedPlace: "玄关鞋柜 · 第 2 层",
    tags: ["数码"],
    barcodes: ["6905123456786"],
    status: "active",
    mergedIntoId: null,
    version: 1,
  },
  {
    id: "product-preview-family-tape",
    scope: "family",
    name: "家庭装透明胶带",
    brand: "得力",
    manufacturer: null,
    description: null,
    category: "文具 / 耗材",
    specs: [{ label: "宽度", value: "18mm" }],
    packaging: null,
    color: null,
    sizeCm: null,
    suggestedStock: 2,
    suggestedPlace: "书房抽屉",
    tags: ["文具"],
    barcodes: [],
    status: "active",
    mergedIntoId: null,
    version: 2,
  },
  {
    id: "product-preview-third-party-coffee",
    scope: "third_party_cache",
    name: "冷萃咖啡液",
    brand: "永璞",
    manufacturer: "上海永璞文化创意有限公司",
    description: "即饮冷萃咖啡液，常温保存。",
    category: "食品 / 饮品",
    specs: [{ label: "规格", value: "10 条" }],
    packaging: null,
    color: null,
    sizeCm: null,
    suggestedStock: null,
    suggestedPlace: null,
    tags: ["咖啡", "即饮"],
    barcodes: ["6900000000017"],
    status: "active",
    mergedIntoId: null,
    version: 3,
  },
  {
    id: "product-preview-third-party-tissue",
    scope: "third_party_cache",
    name: "原生木浆抽纸",
    brand: "维达",
    manufacturer: "维达纸业（中国）有限公司",
    description: null,
    category: "纸品",
    specs: [{ label: "规格", value: "3 层 100 抽" }],
    packaging: null,
    color: null,
    sizeCm: null,
    suggestedStock: null,
    suggestedPlace: null,
    tags: ["纸品"],
    barcodes: ["6900000000024"],
    status: "active",
    mergedIntoId: null,
    version: 2,
  },
];

/** 预览商品图：有图条目演示「商品图末位照片」，未列出的条目演示无图降级。 */
const PRODUCT_IMAGES: Record<string, { fileId: string; width: number; height: number }> = {
  "product-preview-lamp": {
    fileId: "file-preview-product-lamp",
    width: 800,
    height: 800,
  },
  "product-preview-third-party-coffee": {
    fileId: "file-preview-product-coffee",
    width: 960,
    height: 960,
  },
};

/** 创建预览目录端口。 */
export function createPreviewCatalogApi(mode: PreviewCatalogMode): Pick<
  CatalogApi,
  | "resolve"
  | "prepare"
  | "listProducts"
  | "createFamilyProduct"
  | "patchFamilyProduct"
  | "deprecateFamilyProduct"
  | "deleteThirdPartyProduct"
> {
  let products = PRODUCTS.map((product) => ({ ...product }));
  let sequence = 0;

  const findProduct = (productId: string): CatalogProduct => {
    const product = products.find((entry) => entry.id === productId);
    if (!product) {
      throw new AppError({ code: "NOT_FOUND", status: 404, title: "预览商品不存在" });
    }
    return product;
  };

  const versionOf = (options: { ifMatch?: number | string | null } | undefined): number | null => {
    const value = options?.ifMatch;
    if (typeof value === "number") return value;
    if (typeof value === "string") {
      const parsed = Number(value.replace(/[^0-9]/gu, ""));
      return Number.isFinite(parsed) ? parsed : null;
    }
    return null;
  };

  const ensureVersion = (
    product: CatalogProduct,
    options: { ifMatch?: number | string | null } | undefined,
  ): void => {
    const version = versionOf(options);
    if (version !== null && version !== product.version) {
      throw new AppError({ code: "CONFLICT", status: 409, title: "商品已被其他成员修改" });
    }
  };

  /** 删除前的版本必填校验：与真实端点一致，缺失 If-Match 返回 428。 */
  const requireVersion = (options: {
    ifMatch?: number | string | null;
  }): number => {
    const version = versionOf(options);
    if (version === null) {
      throw new AppError({
        code: "PRECONDITION_REQUIRED",
        status: 428,
        title: "缺少商品版本",
      });
    }
    return version;
  };

  return {
    async resolve(barcode) {
      if (mode === "unavailable") {
        return {
          data: ResolveResponse.parse({
            barcode,
            format: barcode.length === 8 ? "ean8" : "ean13",
            status: "unavailable",
            product: null,
            fallback: "manual",
            message: "商品目录暂不可用（预览模拟）",
          }),
          etag: null,
          notModified: false as const,
        };
      }
      const product = mode === "auto" ? products.find((entry) => entry.barcodes.includes(barcode)) : undefined;
      return {
        data: ResolveResponse.parse({
          barcode,
          format: barcode.length === 8 ? "ean8" : "ean13",
          status: product ? "hit" : "miss",
          product: product ?? null,
          fallback: product ? null : "manual",
          message: product ? null : "商品库暂未收录该条码",
        }),
        etag: null,
        notModified: false as const,
      };
    },

    async prepare(input: BarcodePrepareRequest) {
      const barcode = input.barcode.trim();
      const product =
        mode === "auto" ? products.find((entry) => entry.barcodes.includes(barcode)) : undefined;
      if (!product) {
        return {
          data: BarcodePrepareResponse.parse({
            barcode,
            imageFileId: null,
            width: null,
            height: null,
            warning: "商品图没能下载，仍可保存",
          }),
          etag: null,
          replayed: false,
        };
      }
      const image = PRODUCT_IMAGES[product.id];
      if (!image) {
        return {
          data: BarcodePrepareResponse.parse({
            barcode,
            imageFileId: null,
            width: null,
            height: null,
            warning: "这条商品没有可用的商品图",
          }),
          etag: null,
          replayed: false,
        };
      }
      return {
        data: BarcodePrepareResponse.parse({
          barcode,
          imageFileId: image.fileId,
          width: image.width,
          height: image.height,
          warning: null,
        }),
        etag: null,
        replayed: false,
      };
    },

    async listProducts(query?: CatalogProductsQuery) {
      const keyword = query?.q?.trim().toLowerCase() ?? "";
      const items = products.filter((product) => {
        if (query?.scope && product.scope !== query.scope) return false;
        if (!keyword) return true;
        return (
          product.name.toLowerCase().includes(keyword) ||
          (product.brand ?? "").toLowerCase().includes(keyword) ||
          product.barcodes.some((barcode) => barcode.includes(keyword))
        );
      });
      return {
        data: CatalogProductListResponse.parse({
          items,
          nextCursor: null,
          hasMore: false,
        }),
        etag: null,
        notModified: false as const,
      };
    },

    async createFamilyProduct(input: FamilyProductRequest) {
      sequence += 1;
      const product: CatalogProduct = {
        id: `product-preview-family-${sequence}`,
        scope: "family",
        name: input.name,
        brand: input.brand ?? null,
        manufacturer: input.manufacturer ?? null,
        description: input.description ?? null,
        category: input.category ?? null,
        specs: input.specs,
        packaging: input.packaging ?? null,
        color: input.color ?? null,
        sizeCm: input.sizeCm ?? null,
        suggestedStock: input.suggestedStock ?? null,
        suggestedPlace: input.suggestedPlace ?? null,
        tags: input.tags,
        barcodes: input.barcode ? [input.barcode] : [],
        status: "active",
        mergedIntoId: null,
        version: 1,
      };
      products = [product, ...products];
      return {
        data: CatalogProductResponse.parse({ product }),
        etag: null,
        replayed: false,
      };
    },

    async patchFamilyProduct(
      productId: string,
      input: FamilyProductPatchRequest,
      options?: { ifMatch?: number | string | null },
    ) {
      const current = findProduct(productId);
      ensureVersion(current, options);
      const next: CatalogProduct = {
        ...current,
        ...(input.name === undefined ? {} : { name: input.name }),
        ...(input.brand === undefined ? {} : { brand: input.brand }),
        ...(input.manufacturer === undefined ? {} : { manufacturer: input.manufacturer }),
        ...(input.description === undefined ? {} : { description: input.description }),
        ...(input.category === undefined ? {} : { category: input.category }),
        ...(input.specs === undefined ? {} : { specs: input.specs }),
        ...(input.packaging === undefined ? {} : { packaging: input.packaging ?? null }),
        ...(input.color === undefined ? {} : { color: input.color }),
        ...(input.sizeCm === undefined ? {} : { sizeCm: input.sizeCm }),
        ...(input.suggestedStock === undefined ? {} : { suggestedStock: input.suggestedStock }),
        ...(input.suggestedPlace === undefined ? {} : { suggestedPlace: input.suggestedPlace }),
        ...(input.tags === undefined ? {} : { tags: input.tags }),
        ...(input.barcode === undefined
          ? {}
          : { barcodes: input.barcode ? [input.barcode] : [] }),
        version: current.version + 1,
      };
      products = products.map((entry) => (entry.id === productId ? next : entry));
      return {
        data: CatalogProductResponse.parse({ product: next }),
        etag: null,
        replayed: false,
      };
    },

    async deprecateFamilyProduct(
      productId: string,
      options?: { ifMatch?: number | string | null },
    ) {
      const current = findProduct(productId);
      ensureVersion(current, options);
      products = products.map((entry) =>
        entry.id === productId
          ? { ...entry, status: "deprecated" as const, version: entry.version + 1 }
          : entry,
      );
      return { data: undefined, etag: null, replayed: false };
    },

    async deleteThirdPartyProduct(
      productId: string,
      options: { ifMatch: number | string },
    ) {
      const version = requireVersion(options);
      const current = products.find(
        (entry) => entry.id === productId && entry.scope === "third_party_cache",
      );
      if (!current) {
        throw new AppError({
          code: "NOT_FOUND",
          status: 404,
          title: "第三方缓存条目不存在",
        });
      }
      if (current.version !== version) {
        throw new AppError({ code: "CONFLICT", status: 409, title: "商品已被其他成员修改" });
      }
      products = products.filter((entry) => entry.id !== productId);
      return { data: undefined, etag: null, replayed: false };
    },
  };
}
