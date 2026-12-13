/**
 * 分类/标签目录的纯视图模型。
 *
 * 职责：把服务端 `CategoryDTO[]`（已按深度优先排序）投影为选择器选项、树形行与管理动作
 * 可用性；把 `TagDTO[]` 投影为标签选择项。所有函数无 React/网络/时钟依赖，便于单测。
 *
 * 边界：不判断成员权限（由页面传入 `canWrite`/`isOnline`）；不写目录（写操作在 `mutations.ts`）；
 * 系统分类只读判定只看服务端 `isSystem`，不按名称猜测。分类层级最多 3 级（深度 0–2），
 * 深度 2 的系统/家庭分类不可再挂子分类——与后端 `parent depth + 1 ≤ 2` 约束一致。
 */
import type { CategoryDTO, TagDTO } from "@guiwei/shared";

/** 分类最大深度（根 0；后端允许 0–2）。 */
export const CATEGORY_MAX_DEPTH = 2;

/** 分类选择项：展示用缩进路径 + 原始条目。 */
export interface CategoryOption {
  id: string;
  name: string;
  /** 全路径（如「厨房 / 饮用」）。 */
  path: string;
  depth: number;
  isSystem: boolean;
  itemCount: number;
  /** 是否可作为父分类（未达最大深度）。 */
  selectableAsParent: boolean;
}

/** 目录服务不可用时的稳定空数组（避免每次渲染产生新引用）。 */
const NO_CATEGORIES: readonly CategoryDTO[] = [];

/** 分类是否可被家庭维护（系统分类只读）。 */
export function isEditableCategory(category: Pick<CategoryDTO, "isSystem">): boolean {
  return !category.isSystem;
}

/** 分类是否还能挂子分类。 */
export function canHaveChildren(category: Pick<CategoryDTO, "depth">): boolean {
  return category.depth < CATEGORY_MAX_DEPTH;
}

/** 名称 → 分类（同层重名由服务端裁决；这里只用于展示当前值）。 */
export function categoryById(
  categories: readonly CategoryDTO[] | undefined,
  categoryId: string | null | undefined,
): CategoryDTO | null {
  if (!categoryId) return null;
  return (categories ?? NO_CATEGORIES).find((category) => category.id === categoryId) ?? null;
}

/** 分类选择项：保持服务端顺序，路径用于展示层级。 */
export function categoryOptions(categories: readonly CategoryDTO[] | undefined): CategoryOption[] {
  return (categories ?? NO_CATEGORIES).map((category) => ({
    id: category.id,
    name: category.name,
    path: category.path,
    depth: category.depth,
    isSystem: category.isSystem,
    itemCount: category.itemCount,
    selectableAsParent: canHaveChildren(category),
  }));
}

/** 选择器展示文案：服务端路径即「父 / 子」。 */
export function categoryOptionLabel(option: Pick<CategoryOption, "path">): string {
  return option.path;
}

/** 分类树节点（管理界面用）。 */
export interface CategoryTreeNode {
  category: CategoryDTO;
  children: CategoryTreeNode[];
}

/** 构建分类树：保持服务端深度优先顺序，孤儿节点（父不在列表）按根处理。 */
export function buildCategoryTree(categories: readonly CategoryDTO[] | undefined): CategoryTreeNode[] {
  const list = categories ?? NO_CATEGORIES;
  const byId = new Map(list.map((category) => [category.id, category]));
  const roots: CategoryTreeNode[] = [];
  const nodes = new Map<string, CategoryTreeNode>();
  for (const category of list) nodes.set(category.id, { category, children: [] });
  for (const category of list) {
    const node = nodes.get(category.id);
    if (!node) continue;
    const parent = category.parentId ? byId.get(category.parentId) : undefined;
    if (parent) nodes.get(parent.id)?.children.push(node);
    else roots.push(node);
  }
  return roots;
}

/** 树形行：用于扁平渲染（深度缩进）。 */
export interface CategoryTreeRow {
  category: CategoryDTO;
  depth: number;
  isLastChild: boolean;
}

/** 扁平化分类树（保留深度信息）；便于表格/列表逐行渲染。 */
export function flattenCategoryTree(tree: readonly CategoryTreeNode[]): CategoryTreeRow[] {
  const rows: CategoryTreeRow[] = [];
  const walk = (nodes: readonly CategoryTreeNode[], depth: number) => {
    nodes.forEach((node, index) => {
      rows.push({ category: node.category, depth, isLastChild: index === nodes.length - 1 });
      walk(node.children, depth + 1);
    });
  };
  walk(tree, 0);
  return rows;
}

/** 可作为父分类的选项（排除自身与自身后代，避免成环）。 */
export function parentCategoryOptions(
  categories: readonly CategoryDTO[] | undefined,
  excludeCategoryId?: string | null,
): CategoryOption[] {
  const options = categoryOptions(categories).filter((option) => option.selectableAsParent);
  if (!excludeCategoryId) return options;
  const excluded = new Set<string>([excludeCategoryId]);
  // 分类树是有限深度的简单父子结构：逐层展开后代的 id，全部排除。
  let changed = true;
  while (changed) {
    changed = false;
    for (const category of categories ?? NO_CATEGORIES) {
      if (category.parentId && excluded.has(category.parentId) && !excluded.has(category.id)) {
        excluded.add(category.id);
        changed = true;
      }
    }
  }
  return options.filter((option) => !excluded.has(option.id));
}

/** 删除分类的影响说明：子分类上移、物品未分类（服务端行为）。 */
export function categoryDeleteConfirmText(category: Pick<CategoryDTO, "name" | "itemCount">): string {
  return `删除分类「${category.name}」后，子分类上移到上一级，直接使用该分类的 ${category.itemCount} 件物品变为未分类；物品本身不会删除。`;
}

/** 分类操作的禁用原因；可操作返回 null。 */
export function categoryWriteReason(
  options: { online: boolean; canWrite: boolean },
): string | null {
  if (!options.online) return "当前离线，分类修改需要联网";
  if (!options.canWrite) return "你是只读成员，不能修改分类";
  return null;
}

/** 标签是否可移除（仅家庭标签可维护；服务端只有家庭标签）。 */
export function tagDeleteConfirmText(tag: Pick<TagDTO, "name" | "itemCount">): string {
  return `删除标签「${tag.name}」后，${tag.itemCount} 件物品上的这个标签会被移除；物品本身不会删除。`;
}

/** 标签排序：按 sortOrder、名称（与服务端顺序一致，防御性再排一次）。 */
export function sortTags(tags: readonly TagDTO[] | undefined): TagDTO[] {
  return [...(tags ?? [])].sort((left, right) => {
    if (left.sortOrder !== right.sortOrder) return left.sortOrder - right.sortOrder;
    return left.name.localeCompare(right.name, "zh-Hans-CN");
  });
}

/** 已选标签 id 列表 → 展示名（保持选择顺序）。 */
export function selectedTagNames(
  tags: readonly TagDTO[] | undefined,
  tagIds: readonly string[],
): string[] {
  const byId = new Map((tags ?? []).map((tag) => [tag.id, tag.name]));
  return tagIds.map((tagId) => byId.get(tagId) ?? tagId);
}

/** 标签选择可用性（最多 20 个，与 `CreateItemRequest.tagIds` 上限一致）。 */
export function canSelectMoreTags(selectedCount: number): boolean {
  return selectedCount < 20;
}

/** 目录计数文案。 */
export function taxonomyCountText(categoryCount: number, tagCount: number): string {
  return `${categoryCount} 个分类 · ${tagCount} 个标签`;
}
