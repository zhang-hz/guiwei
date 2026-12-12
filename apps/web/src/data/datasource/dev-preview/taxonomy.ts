/**
 * DEV 预览的分类/标签目录与借还记录（仅 DEV）。
 *
 * 职责：
 * - 目录状态：系统分类 9 条 + 家庭分类 3 条、家庭标签 4 条；分类/标签 CRUD 在内存中真实生效；
 * - 物品投影：把 `categoryId` 解析为分类路径、`tagIds` 解析为标签（供物品写路径回填展示字段）；
 * - 引用计数：按物品仓库当前状态实时计算，删除分类/标签后计数立即变化；
 * - 借还记录：包装物品仓库的借出/归还，按状态筛选后游标分页。
 *
 * 边界：不做权限校验（真实端点由服务端裁决）；分类层级最多 3 级；不模拟并发写。
 */
import {
  BorrowRecordsResponse,
  CategoryListResponse,
  CategoryResponse,
  TagListResponse,
  TagResponse,
  type BorrowRecordsQuery,
  type CategoryDTO,
  type CreateCategoryRequest,
  type CreateTagRequest,
  type ItemDTO,
  type ItemTag,
  type PatchCategoryRequest,
  type PatchTagRequest,
  type TagDTO,
} from "@guiwei/shared";

import { AppError } from "../../http/app-error";
import type { BorrowsApi, TaxonomyApi } from "../types";
import type { PreviewItemStore, PreviewTaxonomyResolver } from "./items";
import { PREVIEW_CATEGORY, PREVIEW_TAG } from "./items-fixture";

/** 目录内存状态。 */
interface TaxonomyState {
  categories: CategoryDTO[];
  tags: TagDTO[];
  sequence: number;
}

/** 种子分类：系统 9 类 + 家庭 3 类（层级与迁移种子一致）。 */
function seedCategories(): CategoryDTO[] {
  const system = (id: string, name: string, sortOrder: number): CategoryDTO => ({
    id,
    name,
    parentId: null,
    path: name,
    depth: 0,
    icon: null,
    color: null,
    sortOrder,
    isSystem: true,
    itemCount: 0,
  });
  const family = (
    id: string,
    name: string,
    parentId: string,
    parentPath: string,
    sortOrder: number,
  ): CategoryDTO => ({
    id,
    name,
    parentId,
    path: `${parentPath} / ${name}`,
    depth: 1,
    icon: null,
    color: null,
    sortOrder,
    isSystem: false,
    itemCount: 0,
  });
  return [
    system(PREVIEW_CATEGORY.kitchen, "厨房", 1),
    system("cat-sys-clothing", "衣物", 2),
    system(PREVIEW_CATEGORY.docs, "证件", 3),
    system(PREVIEW_CATEGORY.digital, "数码", 4),
    system(PREVIEW_CATEGORY.camping, "露营", 5),
    system(PREVIEW_CATEGORY.medicine, "药品", 6),
    system("cat-sys-stationery", "文具", 7),
    system("cat-sys-home", "家居", 8),
    system("cat-sys-shoesbags", "鞋包", 9),
    family(PREVIEW_CATEGORY.familyOutdoor, "露营装备", PREVIEW_CATEGORY.camping, "露营", 1),
    family(PREVIEW_CATEGORY.familyTravelDocs, "旅行证件", PREVIEW_CATEGORY.docs, "证件", 1),
    family(PREVIEW_CATEGORY.familyCharger, "充电配件", PREVIEW_CATEGORY.digital, "数码", 1),
  ];
}

/** 种子标签：家庭标签（含颜色与排序）。 */
function seedTags(): TagDTO[] {
  return [
    { id: PREVIEW_TAG.important, name: "重要", color: null, sortOrder: 1, itemCount: 0 },
    { id: PREVIEW_TAG.travel, name: "出行", color: null, sortOrder: 2, itemCount: 0 },
    { id: PREVIEW_TAG.consumable, name: "消耗品", color: null, sortOrder: 3, itemCount: 0 },
    { id: PREVIEW_TAG.camping, name: "露营", color: null, sortOrder: 4, itemCount: 0 },
  ];
}

/** 构造目录状态。 */
export function createPreviewTaxonomyState(): TaxonomyState {
  return { categories: seedCategories(), tags: seedTags(), sequence: 0 };
}

/** 目录 → 物品投影解析器。 */
export function createPreviewTaxonomyResolver(state: TaxonomyState): PreviewTaxonomyResolver {
  return {
    categoryPath(categoryId) {
      return state.categories.find((category) => category.id === categoryId)?.path ?? null;
    },
    tags(tagIds) {
      const byId = new Map(state.tags.map((tag) => [tag.id, tag]));
      return tagIds
        .map((tagId) => byId.get(tagId))
        .filter((tag): tag is TagDTO => tag !== undefined)
        .map((tag): ItemTag => ({ id: tag.id, name: tag.name, color: tag.color }));
    },
  };
}

/** 分类引用计数：直接引用（不含子分类），与真实接口口径一致。 */
function categoryCounts(items: readonly ItemDTO[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const item of items) {
    if (item.deletedAt || !item.categoryId) continue;
    counts.set(item.categoryId, (counts.get(item.categoryId) ?? 0) + 1);
  }
  return counts;
}

/** 标签引用计数。 */
function tagCounts(items: readonly ItemDTO[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const item of items) {
    if (item.deletedAt) continue;
    for (const tag of item.tags) counts.set(tag.id, (counts.get(tag.id) ?? 0) + 1);
  }
  return counts;
}

function notFound(detail: string): AppError {
  return new AppError({ code: "NOT_FOUND", status: 404, title: "NOT_FOUND", detail });
}

function conflict(detail: string): AppError {
  return new AppError({ code: "CONFLICT", status: 409, title: "CONFLICT", detail });
}

/** 目录排序：按父/子树深度优先；同层 sortOrder、名称。 */
function orderedCategories(categories: readonly CategoryDTO[]): CategoryDTO[] {
  const byParent = new Map<string | null, CategoryDTO[]>();
  for (const category of categories) {
    const key = category.parentId;
    byParent.set(key, [...(byParent.get(key) ?? []), category]);
  }
  const compare = (left: CategoryDTO, right: CategoryDTO) =>
    left.sortOrder - right.sortOrder || left.name.localeCompare(right.name, "zh-Hans-CN");
  const result: CategoryDTO[] = [];
  const walk = (parentId: string | null) => {
    for (const category of [...(byParent.get(parentId) ?? [])].sort(compare)) {
      result.push(category);
      walk(category.id);
    }
  };
  walk(null);
  return result;
}

/** 分类路径重算（父级改名/移动后子分类路径需要更新）。 */
function refreshPaths(categories: CategoryDTO[]): CategoryDTO[] {
  const byId = new Map(categories.map((category) => [category.id, category]));
  return categories.map((category) => {
    const parent = category.parentId ? byId.get(category.parentId) : undefined;
    return {
      ...category,
      path: parent ? `${parent.path} / ${category.name}` : category.name,
      depth: parent ? parent.depth + 1 : 0,
    };
  });
}

/**
 * 创建预览目录 API。
 *
 * @param state 目录状态（与解析器共享）。
 * @param listItems 物品快照（引用计数）。
 */
export function createPreviewTaxonomyApi(
  state: TaxonomyState,
  listItems: () => readonly ItemDTO[],
): TaxonomyApi {
  return {
    async listCategories() {
      const counts = categoryCounts(listItems());
      const items = orderedCategories(state.categories).map((category) => ({
        ...category,
        itemCount: counts.get(category.id) ?? 0,
      }));
      return { data: CategoryListResponse.parse({ items }), etag: null, notModified: false as const };
    },

    async createCategory(input: CreateCategoryRequest) {
      const name = input.name.trim();
      if (state.categories.some((category) => category.parentId === (input.parentId ?? null) && category.name === name)) {
        throw conflict("同一层级下已有同名分类");
      }
      const parent = input.parentId ? state.categories.find((category) => category.id === input.parentId) : null;
      if (input.parentId && !parent) throw notFound("父分类不存在");
      if (parent && parent.depth >= 2) {
        throw new AppError({ code: "VALIDATION_FAILED", status: 422, title: "VALIDATION_FAILED", detail: "分类最多 3 级" });
      }
      state.sequence += 1;
      const category: CategoryDTO = {
        id: `cat-fam-preview-${state.sequence}`,
        name,
        parentId: parent?.id ?? null,
        path: parent ? `${parent.path} / ${name}` : name,
        depth: parent ? parent.depth + 1 : 0,
        icon: input.icon ?? null,
        color: input.color ?? null,
        sortOrder: input.sortOrder ?? 0,
        isSystem: false,
        itemCount: 0,
      };
      state.categories = refreshPaths([...state.categories, category]);
      return { data: CategoryResponse.parse({ category }), etag: null, replayed: false };
    },

    async patchCategory(categoryId: string, input: PatchCategoryRequest) {
      const target = state.categories.find((category) => category.id === categoryId);
      if (!target) throw notFound("分类不存在");
      if (target.isSystem) {
        throw new AppError({ code: "FORBIDDEN", status: 403, title: "FORBIDDEN", detail: "系统分类只读" });
      }
      const next = state.categories.map((category) => {
        if (category.id !== categoryId) return category;
        return {
          ...category,
          ...(input.name === undefined ? {} : { name: input.name.trim() }),
          ...(input.parentId === undefined ? {} : { parentId: input.parentId }),
          ...(input.icon === undefined ? {} : { icon: input.icon }),
          ...(input.color === undefined ? {} : { color: input.color }),
          ...(input.sortOrder === undefined ? {} : { sortOrder: input.sortOrder }),
        };
      });
      // 成环防护：父级不能是自己或自己的后代。
      const byId = new Map(next.map((category) => [category.id, category]));
      let cursor = byId.get(categoryId)?.parentId ?? null;
      const seen = new Set<string>();
      while (cursor) {
        if (cursor === categoryId || seen.has(cursor)) {
          throw new AppError({ code: "VALIDATION_FAILED", status: 422, title: "VALIDATION_FAILED", detail: "分类不能移动到自己的子分类下" });
        }
        seen.add(cursor);
        cursor = byId.get(cursor)?.parentId ?? null;
      }
      state.categories = refreshPaths(next);
      const updated = state.categories.find((category) => category.id === categoryId);
      return { data: CategoryResponse.parse({ category: updated }), etag: null, replayed: false };
    },

    async removeCategory(categoryId: string) {
      const target = state.categories.find((category) => category.id === categoryId);
      if (!target) throw notFound("分类不存在");
      if (target.isSystem) {
        throw new AppError({ code: "FORBIDDEN", status: 403, title: "FORBIDDEN", detail: "系统分类只读" });
      }
      // 子分类上移父级，物品分类置空（真实服务端由 FK SET NULL 完成）。
      const next = state.categories
        .filter((category) => category.id !== categoryId)
        .map((category) =>
          category.parentId === categoryId ? { ...category, parentId: target.parentId } : category,
        );
      state.categories = refreshPaths(next);
      return { data: undefined, etag: null, replayed: false };
    },

    async listTags() {
      const counts = tagCounts(listItems());
      const items = [...state.tags]
        .sort((left, right) => left.sortOrder - right.sortOrder || left.name.localeCompare(right.name))
        .map((tag) => ({ ...tag, itemCount: counts.get(tag.id) ?? 0 }));
      return { data: TagListResponse.parse({ items }), etag: null, notModified: false as const };
    },

    async createTag(input: CreateTagRequest) {
      const name = input.name.trim();
      if (state.tags.some((tag) => tag.name === name)) throw conflict("家庭内已有同名标签");
      state.sequence += 1;
      const tag: TagDTO = {
        id: `tag-preview-${state.sequence}`,
        name,
        color: input.color ?? null,
        sortOrder: input.sortOrder ?? state.tags.length + 1,
        itemCount: 0,
      };
      state.tags = [...state.tags, tag];
      return { data: TagResponse.parse({ tag }), etag: null, replayed: false };
    },

    async patchTag(tagId: string, input: PatchTagRequest) {
      const target = state.tags.find((tag) => tag.id === tagId);
      if (!target) throw notFound("标签不存在");
      const nextName = input.name?.trim();
      if (nextName !== undefined && state.tags.some((tag) => tag.id !== tagId && tag.name === nextName)) {
        throw conflict("家庭内已有同名标签");
      }
      const next = state.tags.map((tag) =>
        tag.id === tagId
          ? {
              ...tag,
              ...(nextName === undefined ? {} : { name: nextName }),
              ...(input.color === undefined ? {} : { color: input.color }),
              ...(input.sortOrder === undefined ? {} : { sortOrder: input.sortOrder }),
            }
          : tag,
      );
      state.tags = next;
      return { data: TagResponse.parse({ tag: next.find((tag) => tag.id === tagId) }), etag: null, replayed: false };
    },

    async removeTag(tagId: string) {
      if (!state.tags.some((tag) => tag.id === tagId)) throw notFound("标签不存在");
      state.tags = state.tags.filter((tag) => tag.id !== tagId);
      return { data: undefined, etag: null, replayed: false };
    },
  };
}

/** 借还记录游标（`preview-borrows-<offset>`）。 */
function cursorOffset(cursor: string | undefined): number {
  if (!cursor) return 0;
  const match = /^preview-borrows-(\d+)$/.exec(cursor);
  return match ? Number(match[1]) : 0;
}

/** 创建预览借还记录 API（包装物品仓库）。 */
export function createPreviewBorrowsApi(store: PreviewItemStore): BorrowsApi {
  return {
    async list(query?: BorrowRecordsQuery) {
      const status = query?.status ?? "active";
      const offset = cursorOffset(query?.cursor);
      const limit = query?.limit ?? 20;
      const all = store.borrowRecords(status);
      const page = all.slice(offset, offset + limit);
      const nextOffset = offset + page.length;
      const hasMore = nextOffset < all.length;
      return {
        data: BorrowRecordsResponse.parse({
          items: page,
          nextCursor: hasMore ? `preview-borrows-${nextOffset}` : null,
          hasMore,
          total: all.length,
        }),
        etag: null,
        notModified: false as const,
      };
    },
  };
}
