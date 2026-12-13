import { describe, it } from 'vitest';

import {
  CategoryDTO,
  CategoryListResponse,
  CreateCategoryRequest,
  CreateTagRequest,
  PatchCategoryRequest,
  TagDTO,
} from './taxonomy.js';
import { expectRejects, expectShapeKeys, parseSample } from './__fixtures__/contract-helpers.js';

/**
 * 分类/标签目录契约测试。
 *
 * 覆盖：DTO 字段形状、层级/排序/引用计数、创建/更新请求的边界（空名、超长、非法字段拒绝）；
 * 不依赖数据库与路由。
 */

/** 合法分类样例（家庭分类，二级）。 */
const categorySample = {
  id: '11111111-1111-5111-8111-111111111111',
  name: '收纳',
  parentId: '22222222-2222-5222-8222-222222222222',
  path: '家居 / 收纳',
  depth: 1,
  icon: 'box',
  color: 'sage',
  sortOrder: 2,
  isSystem: false,
  itemCount: 3,
};

/** 合法标签样例。 */
const tagSample = { id: '33333333-3333-5333-8333-333333333333', name: '常备', color: 'amber', sortOrder: 0, itemCount: 5 };

describe('分类目录契约', () => {
  it('分类 DTO 字段与文档一致', () => {
    expectShapeKeys(CategoryDTO, [
      'id',
      'name',
      'parentId',
      'path',
      'depth',
      'icon',
      'color',
      'sortOrder',
      'isSystem',
      'itemCount',
    ]);
    parseSample(CategoryDTO, categorySample);
    expectRejects(CategoryDTO, [{ ...categorySample, depth: 3 }]);
    expectRejects(CategoryDTO, [{ ...categorySample, depth: undefined }]);
  });

  it('分类列表响应与创建/更新请求边界', () => {
    expectShapeKeys(CategoryListResponse, ['items']);
    parseSample(CategoryListResponse, { items: [categorySample] });
    parseSample(CreateCategoryRequest, { name: '收纳' });
    expectRejects(CreateCategoryRequest, [{ name: '' }]);
    expectRejects(CreateCategoryRequest, [{ name: 'x'.repeat(41) }]);
    expectRejects(CreateCategoryRequest, [{ name: '收纳', unknown: true }]);
    parseSample(PatchCategoryRequest, { parentId: null });
    expectRejects(PatchCategoryRequest, [{ sortOrder: -1 }]);
  });
});

describe('标签目录契约', () => {
  it('标签 DTO 与列表/创建请求', () => {
    expectShapeKeys(TagDTO, ['id', 'name', 'color', 'sortOrder', 'itemCount']);
    parseSample(TagDTO, tagSample);
    parseSample(CreateTagRequest, { name: '常备', color: null });
    expectRejects(CreateTagRequest, [{ name: '' }]);
    expectRejects(CreateTagRequest, [{ name: '出'.repeat(21) }]);
  });
});
