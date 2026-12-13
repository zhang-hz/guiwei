/**
 * 分类/标签目录纯逻辑测试：树投影、父级候选（防成环）、只读判定与删除后果文案。
 */
import { describe, expect, it } from "vitest";
import type { CategoryDTO, TagDTO } from "@guiwei/shared";

import {
  buildCategoryTree,
  canHaveChildren,
  canSelectMoreTags,
  categoryDeleteConfirmText,
  categoryOptions,
  categoryWriteReason,
  flattenCategoryTree,
  isEditableCategory,
  parentCategoryOptions,
  selectedTagNames,
  sortTags,
  tagDeleteConfirmText,
  taxonomyCountText,
} from "./model";

/** 分类夹具：系统 1 + 家庭 2 + 孙分类 1。 */
const categories: CategoryDTO[] = [
  { id: "cat-sys", name: "厨房", parentId: null, path: "厨房", depth: 0, icon: null, color: null, sortOrder: 1, isSystem: true, itemCount: 2 },
  { id: "cat-root", name: "户外", parentId: null, path: "户外", depth: 0, icon: null, color: null, sortOrder: 2, isSystem: false, itemCount: 0 },
  { id: "cat-child", name: "露营", parentId: "cat-root", path: "户外 / 露营", depth: 1, icon: null, color: null, sortOrder: 1, isSystem: false, itemCount: 3 },
  { id: "cat-leaf", name: "炊具", parentId: "cat-child", path: "户外 / 露营 / 炊具", depth: 2, icon: null, color: null, sortOrder: 1, isSystem: false, itemCount: 1 },
];

/** 标签夹具：乱序输入。 */
const tags: TagDTO[] = [
  { id: "tag-b", name: "出行", color: null, sortOrder: 2, itemCount: 1 },
  { id: "tag-a", name: "重要", color: null, sortOrder: 1, itemCount: 4 },
  { id: "tag-c", name: "露营", color: null, sortOrder: 2, itemCount: 0 },
];

describe("分类树投影", () => {
  it("按父级构建树并保持服务端顺序", () => {
    const tree = buildCategoryTree(categories);
    expect(tree.map((node) => node.category.id)).toEqual(["cat-sys", "cat-root"]);
    expect(tree[1]?.children[0]?.category.id).toBe("cat-child");
    expect(tree[1]?.children[0]?.children[0]?.category.id).toBe("cat-leaf");
  });

  it("扁平化保留深度，供缩进渲染", () => {
    const rows = flattenCategoryTree(buildCategoryTree(categories));
    expect(rows.map((row) => [row.category.id, row.depth])).toEqual([
      ["cat-sys", 0],
      ["cat-root", 0],
      ["cat-child", 1],
      ["cat-leaf", 2],
    ]);
  });

  it("选择项顺序与服务端一致，深度 2 不可再挂子分类", () => {
    expect(categoryOptions(categories).map((option) => option.path)).toEqual([
      "厨房",
      "户外",
      "户外 / 露营",
      "户外 / 露营 / 炊具",
    ]);
    const leaf = categories.find((category) => category.id === "cat-leaf");
    expect(leaf && canHaveChildren(leaf)).toBe(false);
  });

  it("系统分类只读；家庭分类可编辑", () => {
    expect(isEditableCategory(categories[0]!)).toBe(false);
    expect(isEditableCategory(categories[1]!)).toBe(true);
  });

  it("父级候选排除自身与后代，避免成环", () => {
    const options = parentCategoryOptions(categories, "cat-child");
    const ids = options.map((option) => option.id);
    expect(ids).toContain("cat-sys");
    expect(ids).toContain("cat-root");
    expect(ids).not.toContain("cat-child");
    expect(ids).not.toContain("cat-leaf");
  });
});

describe("标签与文案", () => {
  it("标签按 sortOrder 与名称排序", () => {
    expect(sortTags(tags).map((tag) => tag.id)).toEqual(["tag-a", "tag-b", "tag-c"]);
  });

  it("已选标签按选择顺序展示名称", () => {
    expect(selectedTagNames(tags, ["tag-c", "tag-a"])).toEqual(["露营", "重要"]);
    expect(selectedTagNames(tags, ["missing"])).toEqual(["missing"]);
  });

  it("标签上限 20 个", () => {
    expect(canSelectMoreTags(19)).toBe(true);
    expect(canSelectMoreTags(20)).toBe(false);
  });

  it("删除文案说明子分类上移与物品未分类", () => {
    expect(categoryDeleteConfirmText({ name: "户外", itemCount: 2 })).toContain("子分类上移");
    expect(categoryDeleteConfirmText({ name: "户外", itemCount: 2 })).toContain("2 件物品");
    expect(tagDeleteConfirmText({ name: "重要", itemCount: 4 })).toContain("4 件物品");
  });

  it("目录写入门槛与计数文案", () => {
    expect(categoryWriteReason({ online: false, canWrite: true })).toContain("离线");
    expect(categoryWriteReason({ online: true, canWrite: false })).toContain("只读");
    expect(categoryWriteReason({ online: true, canWrite: true })).toBeNull();
    expect(taxonomyCountText(9, 4)).toBe("9 个分类 · 4 个标签");
  });
});
