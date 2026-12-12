/**
 * 分类与标签目录 DTO（物品域分类/标签实体化）。
 *
 * 职责：`GET/POST/PATCH/DELETE /categories`、`GET/POST/PATCH/DELETE /tags` 的响应与请求契约；
 * 分类支持系统内置（只读，`family_id IS NULL`）与家庭自建两类，标签只有家庭作用域。
 *
 * 边界：目录只描述「有哪些分类/标签」与引用计数，不负责物品关联写入——物品的
 * `categoryId`/`tagIds` 仍经 `CreateItemRequest`/`PatchItemRequest` 写入；也不负责搜索索引，
 * 索引由物品写入后的事件重建。
 *
 * 权威文档：`docs/architecture/implementation/data-and-api.md` §4.3、§7.6、§7.16。
 *
 * 约束：分类与标签名称在各自作用域内唯一（分类按 `family_id + parent_id + name`，
 * 标签按 `family_id + name`）；系统分类不可改名/移动/删除；删除家庭分类时物品与子分类
 * 落到上级（物品为未分类），标签删除后物品的 `tags` 自动减少。
 */
import { z } from 'zod';

import '../zod-config.js';

/** 分类目录条目（系统与家庭分类共用 DTO）。 */
export const CategoryDTO = z.object({
  /** 分类 id。 */
  id: z.string(),
  /** 分类名（同层唯一）。 */
  name: z.string(),
  /** 父分类 id（根分类为 null）。 */
  parentId: z.string().nullable(),
  /** 展示路径（如「厨房 / 饮用」；根分类即名称）。 */
  path: z.string(),
  /** 层级深度（根分类 0，最多 2）。 */
  depth: z.number().int().min(0).max(2),
  /** 图标标识（可空；前端设计系统约定）。 */
  icon: z.string().nullable(),
  /** 颜色标识（可空；设计 token 名称）。 */
  color: z.string().nullable(),
  /** 同层排序值（升序）。 */
  sortOrder: z.number().int(),
  /** 是否为系统内置分类（只读）。 */
  isSystem: z.boolean(),
  /** 家庭内直接引用该分类的未删除物品数（不含子分类）。 */
  itemCount: z.number().int(),
});
/** {@link CategoryDTO} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type CategoryDTO = z.infer<typeof CategoryDTO>;

/** 分类目录响应（系统分类在前，同级按 sortOrder、名称排序）。 */
export const CategoryListResponse = z.object({
  /** 分类条目。 */
  items: z.array(CategoryDTO),
});
/** {@link CategoryListResponse} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type CategoryListResponse = z.infer<typeof CategoryListResponse>;

/** 创建家庭分类请求（幂等键必填）。 */
export const CreateCategoryRequest = z.strictObject({
  /** 分类名（1–40 字符，同层唯一）。 */
  name: z.string().trim().min(1).max(40),
  /** 父分类 id（可空 = 根分类；系统分类不可作为父分类以外的跨家庭目标）。 */
  parentId: z.string().nullable().optional(),
  /** 图标标识（≤40 字符，可空）。 */
  icon: z.string().max(40).nullable().optional(),
  /** 颜色标识（≤20 字符，可空）。 */
  color: z.string().max(20).nullable().optional(),
  /** 同层排序值（默认 0）。 */
  sortOrder: z.number().int().min(0).max(9999).optional(),
});
/** {@link CreateCategoryRequest} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type CreateCategoryRequest = z.infer<typeof CreateCategoryRequest>;

/** 更新分类请求（只允许家庭分类；系统分类返回 403）。 */
export const PatchCategoryRequest = z.strictObject({
  /** 分类名（1–40 字符）。 */
  name: z.string().trim().min(1).max(40).optional(),
  /** 父分类 id（可空 = 移到根；不能形成环）。 */
  parentId: z.string().nullable().optional(),
  /** 图标标识（可空）。 */
  icon: z.string().max(40).nullable().optional(),
  /** 颜色标识（可空）。 */
  color: z.string().max(20).nullable().optional(),
  /** 同层排序值。 */
  sortOrder: z.number().int().min(0).max(9999).optional(),
});
/** {@link PatchCategoryRequest} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type PatchCategoryRequest = z.infer<typeof PatchCategoryRequest>;

/** 分类路径参数。 */
export const CategoryIdParams = z.strictObject({
  /** 分类 id。 */
  id: z.string(),
});
/** {@link CategoryIdParams} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type CategoryIdParams = z.infer<typeof CategoryIdParams>;

/** 分类响应。 */
export const CategoryResponse = z.object({
  /** 分类条目。 */
  category: CategoryDTO,
});
/** {@link CategoryResponse} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type CategoryResponse = z.infer<typeof CategoryResponse>;

/** 标签目录条目。 */
export const TagDTO = z.object({
  /** 标签 id。 */
  id: z.string(),
  /** 标签名（家庭内唯一）。 */
  name: z.string(),
  /** 标签颜色（可空；设计 token 名称或色值）。 */
  color: z.string().nullable(),
  /** 排序值（升序）。 */
  sortOrder: z.number().int(),
  /** 家庭内引用该标签的未删除物品数。 */
  itemCount: z.number().int(),
});
/** {@link TagDTO} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type TagDTO = z.infer<typeof TagDTO>;

/** 标签目录响应（按 sortOrder、名称排序）。 */
export const TagListResponse = z.object({
  /** 标签条目。 */
  items: z.array(TagDTO),
});
/** {@link TagListResponse} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type TagListResponse = z.infer<typeof TagListResponse>;

/** 创建标签请求（幂等键必填）。 */
export const CreateTagRequest = z.strictObject({
  /** 标签名（1–20 字符，家庭内唯一）。 */
  name: z.string().trim().min(1).max(20),
  /** 标签颜色（≤20 字符，可空）。 */
  color: z.string().max(20).nullable().optional(),
  /** 排序值（默认 0）。 */
  sortOrder: z.number().int().min(0).max(9999).optional(),
});
/** {@link CreateTagRequest} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type CreateTagRequest = z.infer<typeof CreateTagRequest>;

/** 更新标签请求。 */
export const PatchTagRequest = z.strictObject({
  /** 标签名（1–20 字符）。 */
  name: z.string().trim().min(1).max(20).optional(),
  /** 标签颜色（可空）。 */
  color: z.string().max(20).nullable().optional(),
  /** 排序值。 */
  sortOrder: z.number().int().min(0).max(9999).optional(),
});
/** {@link PatchTagRequest} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type PatchTagRequest = z.infer<typeof PatchTagRequest>;

/** 标签路径参数。 */
export const TagIdParams = z.strictObject({
  /** 标签 id。 */
  id: z.string(),
});
/** {@link TagIdParams} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type TagIdParams = z.infer<typeof TagIdParams>;

/** 标签响应。 */
export const TagResponse = z.object({
  /** 标签条目。 */
  tag: TagDTO,
});
/** {@link TagResponse} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type TagResponse = z.infer<typeof TagResponse>;
