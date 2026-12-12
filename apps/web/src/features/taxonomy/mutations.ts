/**
 * 分类/标签目录写操作（家庭作用域）。
 *
 * 约束：
 * - 系统分类不可写：调用方在 UI 层按 `isSystem` 禁用；服务端对系统分类返回 403，本层不吞错；
 * - 创建/删除为幂等写（幂等键由 `writeIdempotent` 补齐）；改名/移动为条件写无 If-Match（目录无版本）；
 * - 成功后失效目录与物品族：分类/标签会影响物品的 `categoryPath`、`tags` 与引用计数，
 *   也会影响搜索索引读取，因此一并失效物品列表与首页聚合；
 * - 本层不构造 DTO、不做重名预判（同层重名由服务端 409 裁决，界面就地展示原因）。
 */
import { useMutation, useQueryClient, type UseMutationResult } from "@tanstack/react-query";
import type {
  CategoryResponse,
  CreateCategoryRequest,
  CreateTagRequest,
  PatchCategoryRequest,
  PatchTagRequest,
  TagResponse,
} from "@guiwei/shared";

import { useDataSource } from "../../data/datasource/context";
import type { AppError } from "../../data/http/app-error";
import { invalidateTaxonomyWrite } from "../../data/query/invalidation";

/** 新建家庭分类（父分类可为系统分类或本家庭分类；深度 ≤2）。 */
export function useCreateCategoryMutation(): UseMutationResult<CategoryResponse, AppError, CreateCategoryRequest> {
  const dataSource = useDataSource();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input) => (await dataSource.taxonomy.createCategory(input)).data,
    onSuccess: () => {
      void invalidateTaxonomyWrite(queryClient);
    },
  });
}

/** 改名/移动/排序家庭分类。 */
export function usePatchCategoryMutation(): UseMutationResult<
  CategoryResponse,
  AppError,
  { categoryId: string; patch: PatchCategoryRequest }
> {
  const dataSource = useDataSource();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ categoryId, patch }) =>
      (await dataSource.taxonomy.patchCategory(categoryId, patch)).data,
    onSuccess: () => {
      void invalidateTaxonomyWrite(queryClient);
    },
  });
}

/** 删除家庭分类（子分类上移父级、物品分类置空）。 */
export function useRemoveCategoryMutation(): UseMutationResult<void, AppError, { categoryId: string }> {
  const dataSource = useDataSource();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ categoryId }) => {
      await dataSource.taxonomy.removeCategory(categoryId);
    },
    onSuccess: () => {
      void invalidateTaxonomyWrite(queryClient);
    },
  });
}

/** 新建家庭标签（家庭内唯一）。 */
export function useCreateTagMutation(): UseMutationResult<TagResponse, AppError, CreateTagRequest> {
  const dataSource = useDataSource();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input) => (await dataSource.taxonomy.createTag(input)).data,
    onSuccess: () => {
      void invalidateTaxonomyWrite(queryClient);
    },
  });
}

/** 改名/改色/排序家庭标签。 */
export function usePatchTagMutation(): UseMutationResult<
  TagResponse,
  AppError,
  { tagId: string; patch: PatchTagRequest }
> {
  const dataSource = useDataSource();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ tagId, patch }) => (await dataSource.taxonomy.patchTag(tagId, patch)).data,
    onSuccess: () => {
      void invalidateTaxonomyWrite(queryClient);
    },
  });
}

/** 删除家庭标签（级联移除物品上的标签）。 */
export function useRemoveTagMutation(): UseMutationResult<void, AppError, { tagId: string }> {
  const dataSource = useDataSource();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ tagId }) => {
      await dataSource.taxonomy.removeTag(tagId);
    },
    onSuccess: () => {
      void invalidateTaxonomyWrite(queryClient);
    },
  });
}
