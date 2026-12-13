/**
 * 分类与标签目录（物品域实体化目录读写）。
 *
 * 职责：提供分类/标签的目录 CRUD（`/categories`、`/tags`）与物品写入前的归属校验；
 * 系统分类（`family_id IS NULL`）只读，家庭分类/标签在家庭作用域内维护。
 *
 * 边界：不写物品（物品的 categoryId/tagIds 仍由 items 变更模块写入）；不负责搜索索引重建
 * （物品写入后由搜索事件刷新）；不做跨家庭读取或管理台批量治理。
 *
 * 依赖方向：只依赖 `UnitOfWork`、`ItemScope/ItemMeta/ItemDomainError` 与共享契约类型；
 * 禁止依赖 admin/API 模块。物品变更模块可反向调用本文件的归属校验函数。
 *
 * 关键不变量：
 * - 分类同名唯一键为 `(family_id, parent_id, name)`（库里 NULLS NOT DISTINCT）；层级最多 3 级（depth 0–2）。
 * - 标签同名唯一键为 `(family_id, name)`；标签 id 列表去重后必须全部属于当前家庭，否则 422。
 * - 所有写操作在家庭作用域事务内完成并写 `audit_logs`；跨家庭目标统一 404/403，不泄露存在性。
 *
 * 权威文档：`docs/architecture/implementation/data-and-api.md` §4.3、§7.6；迁移 0027。
 */
import { randomUUID } from 'node:crypto';

import type {
  CategoryDTO,
  CategoryListResponse,
  CategoryResponse,
  CreateCategoryRequest,
  CreateTagRequest,
  PatchCategoryRequest,
  PatchTagRequest,
  TagListResponse,
  TagResponse,
} from '@guiwei/shared';

import type { SqlExecutor } from '../../db/query.js';
import type { UnitOfWork } from '../../db/uow.js';
import { createFamilyScope } from '../../db/scope.js';
import { ItemDomainError, type ItemMeta, type ItemScope } from './item-core.js';
import { insertItemAudit } from './item-audit.js';

/** UUID 形态校验（避免把非 uuid 文本交给 `::uuid` 转换产生 500）。 */
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;

/** 分类最大层级深度（根 0，最多 3 级）。 */
const MAX_CATEGORY_DEPTH = 2;

/** 分类/标签原始行（目录读取）。 */
interface CategoryRow {
  id: string;
  family_id: string | null;
  parent_id: string | null;
  name: string;
  icon: string | null;
  color: string | null;
  sort_order: number;
  is_system: boolean;
  item_count: number;
}

/** 标签原始行（目录读取）。 */
interface TagRow {
  id: string;
  name: string;
  color: string | null;
  sort_order: number;
  item_count: number;
}

/** 分类原始行（单条读取，用于写入校验）。 */
interface CategoryRecordRow {
  id: string;
  family_id: string | null;
  parent_id: string | null;
  name: string;
  icon: string | null;
  color: string | null;
  sort_order: number;
  is_system: boolean;
}

/** 目录服务选项。 */
export interface TaxonomyServiceOptions {
  /** 事务边界。 */
  readonly uow: UnitOfWork;
}

/** 分类路径参数形态校验。 */
function assertUuid(value: string, field: string): void {
  if (!UUID_PATTERN.test(value)) {
    throw new ItemDomainError('VALIDATION_FAILED', `${field} 必须是 uuid`, 422, { field });
  }
}

/** 家庭作用域事务。 */
function familyScope(scope: ItemScope) {
  return createFamilyScope({
    familyId: scope.familyId,
    userId: scope.userId,
    memberId: scope.memberId,
    role: scope.role,
  });
}

/** 把分类行转换为 DTO（path/depth/itemCount 由调用方按树计算）。 */
function toCategoryDto(
  row: CategoryRecordRow | CategoryRow,
  path: string,
  depth: number,
  itemCount: number,
): CategoryDTO {
  return {
    id: row.id,
    name: row.name,
    parentId: row.parent_id,
    path,
    depth,
    icon: row.icon,
    color: row.color,
    sortOrder: row.sort_order,
    isSystem: row.is_system,
    itemCount,
  };
}

/**
 * 读取分类目录（系统分类 + 当前家庭分类，深度优先按 sortOrder/名称排序）。
 *
 * @param executor 只读执行器。
 * @param familyId 家庭作用域。
 * @returns 契约 `CategoryListResponse`。
 */
export async function listCategoryRows(executor: SqlExecutor, familyId: string): Promise<CategoryListResponse> {
  const result = await executor.query<CategoryRow>(
    `SELECT c.id, c.family_id, c.parent_id, c.name, c.icon, c.color, c.sort_order, c.is_system,
            (SELECT count(*)::int FROM items i
              WHERE i.family_id = $1 AND i.deleted_at IS NULL AND i.category_id = c.id) AS item_count
       FROM categories c
      WHERE c.family_id IS NULL OR c.family_id = $1`,
    [familyId],
  );
  const rows = result.rows;
  const children = new Map<string | null, CategoryRow[]>();
  for (const row of rows) {
    const list = children.get(row.parent_id) ?? [];
    list.push(row);
    children.set(row.parent_id, list);
  }
  const compare = (left: CategoryRow, right: CategoryRow): number => {
    if (left.is_system !== right.is_system) return left.is_system ? -1 : 1;
    return left.sort_order - right.sort_order || left.name.localeCompare(right.name, 'zh-Hans-CN');
  };
  const items: CategoryDTO[] = [];
  const walk = (parentId: string | null, parentPath: string | null, depth: number): void => {
    const list = [...(children.get(parentId) ?? [])].sort(compare);
    for (const row of list) {
      const path = parentPath === null ? row.name : `${parentPath} / ${row.name}`;
      items.push(toCategoryDto(row, path, depth, Number(row.item_count)));
      walk(row.id, path, depth + 1);
    }
  };
  walk(null, null, 0);
  // 防御：异常数据（环/孤儿）未从根遍历到时不进入目录，避免伪造路径；交给运维审计。
  return { items };
}

/**
 * 读取单条家庭分类（跨家庭/系统返回 null 由调用方决定 404/403）。
 *
 * @param executor 执行器。
 * @param familyId 家庭作用域。
 * @param categoryId 分类 id。
 * @returns 原始行；不存在返回 null。
 */
async function getFamilyCategory(
  executor: SqlExecutor,
  familyId: string,
  categoryId: string,
): Promise<CategoryRecordRow | null> {
  const result = await executor.query<CategoryRecordRow>(
    `SELECT id, family_id, parent_id, name, icon, color, sort_order, is_system
       FROM categories WHERE id = $1 AND family_id = $2`,
    [categoryId, familyId],
  );
  return result.rows[0] ?? null;
}

/** 读取分类所在路径（用于响应组装；父链最多 3 级）。 */
async function categoryPathOf(
  executor: SqlExecutor,
  familyId: string,
  row: CategoryRecordRow,
): Promise<{ path: string; depth: number }> {
  if (row.parent_id === null) return { path: row.name, depth: 0 };
  const parent = await executor.query<{ id: string; name: string; parent_id: string | null; family_id: string | null }>(
    `SELECT id, name, parent_id, family_id FROM categories WHERE id = $1 AND (family_id IS NULL OR family_id = $2)`,
    [row.parent_id, familyId],
  );
  const parentRow = parent.rows[0];
  if (parentRow === undefined) return { path: row.name, depth: 0 };
  if (parentRow.parent_id === null) return { path: `${parentRow.name} / ${row.name}`, depth: 1 };
  const grand = await executor.query<{ name: string }>(
    `SELECT name FROM categories WHERE id = $1 AND (family_id IS NULL OR family_id = $2)`,
    [parentRow.parent_id, familyId],
  );
  const grandName = grand.rows[0]?.name;
  return grandName === undefined
    ? { path: `${parentRow.name} / ${row.name}`, depth: 1 }
    : { path: `${grandName} / ${parentRow.name} / ${row.name}`, depth: 2 };
}

/**
 * 校验分类可被当前家庭物品引用（系统分类或本家庭分类）。
 *
 * @param executor 事务/池执行器（调用方事务内）。
 * @param familyId 家庭作用域。
 * @param categoryId 分类 id。
 * @throws {@link ItemDomainError} 422 `VALIDATION_FAILED`（非法 uuid 或不存在/跨家庭）。
 */
export async function assertCategoryAssignable(
  executor: SqlExecutor,
  familyId: string,
  categoryId: string,
): Promise<void> {
  assertUuid(categoryId, 'categoryId');
  const result = await executor.query(
    `SELECT 1 FROM categories WHERE id = $1 AND (family_id IS NULL OR family_id = $2)`,
    [categoryId, familyId],
  );
  if (result.rowCount === 0) {
    throw new ItemDomainError('VALIDATION_FAILED', '分类不存在或不属于当前家庭', 422, { field: 'categoryId' });
  }
}

/**
 * 校验标签 id 列表全部属于当前家庭（去重后严格校验，不静默丢弃）。
 *
 * @param executor 事务/池执行器（调用方事务内）。
 * @param familyId 家庭作用域。
 * @param tagIds 标签 id 列表（≤20，可重复）。
 * @throws {@link ItemDomainError} 422 `VALIDATION_FAILED`（存在非法/跨家庭/不存在标签）。
 */
export async function assertTagsAssignable(
  executor: SqlExecutor,
  familyId: string,
  tagIds: readonly string[],
): Promise<void> {
  if (tagIds.length === 0) return;
  for (const tagId of tagIds) assertUuid(tagId, 'tagIds');
  const unique = [...new Set(tagIds)];
  const result = await executor.query<{ id: string }>(
    `SELECT id FROM tags WHERE family_id = $1 AND id = ANY($2::uuid[])`,
    [familyId, unique],
  );
  if (result.rows.length !== unique.length) {
    throw new ItemDomainError('VALIDATION_FAILED', '标签不存在或不属于当前家庭', 422, { field: 'tagIds' });
  }
}

/**
 * 物品目录服务（分类/标签 CRUD）。
 *
 * @remarks 写操作在 UoW 家庭事务内执行并写审计；读操作直接走连接池（无事务）。
 */
export class TaxonomyService {
  private readonly uow: UnitOfWork;

  /**
   * @param options 事务边界。
   */
  public constructor(options: TaxonomyServiceOptions) {
    this.uow = options.uow;
  }

  /** 只读执行器。 */
  private executor(): SqlExecutor {
    return this.uow.pool as unknown as SqlExecutor;
  }

  /**
   * 分类目录（系统 + 家庭）。
   *
   * @param scope 家庭作用域。
   * @returns 契约 `CategoryListResponse`。
   */
  public async listCategories(scope: ItemScope): Promise<CategoryListResponse> {
    return listCategoryRows(this.executor(), scope.familyId);
  }

  /**
   * 创建家庭分类。
   *
   * @param scope 家庭作用域（editor 及以上）。
   * @param input 名称/父分类/图标/颜色/排序。
   * @param meta 请求元信息（审计）。
   * @returns 契约 `CategoryResponse`。
   * @throws {@link ItemDomainError} 422 父分类非法/层级过深；409 同层重名；403 系统分类只读。
   */
  public async createCategory(
    scope: ItemScope,
    input: CreateCategoryRequest,
    meta: ItemMeta,
  ): Promise<CategoryResponse> {
    return this.uow.run(familyScope(scope), { requestId: meta.requestId }, async (tx) => {
      const parentId = input.parentId ?? null;
      if (parentId !== null) await this.assertParent(tx, scope.familyId, parentId);
      const duplicate = await tx.query(
        `SELECT 1 FROM categories WHERE family_id = $1 AND parent_id IS NOT DISTINCT FROM $2 AND name = $3`,
        [scope.familyId, parentId, input.name],
      );
      if (duplicate.rowCount !== 0) {
        throw new ItemDomainError('CONFLICT', '同层已存在同名分类', 409);
      }
      const sortOrder =
        input.sortOrder ??
        (
          await tx.query<{ next: number }>(
            `SELECT COALESCE(MAX(sort_order), -1) + 1 AS next FROM categories
              WHERE family_id = $1 AND parent_id IS NOT DISTINCT FROM $2`,
            [scope.familyId, parentId],
          )
        ).rows[0]?.next ??
        0;
      const id = randomUUID();
      const inserted = await tx.query<CategoryRecordRow>(
        `INSERT INTO categories (id, family_id, parent_id, name, icon, color, sort_order, is_system)
         VALUES ($1, $2, $3, $4, $5, $6, $7, false)
         RETURNING id, family_id, parent_id, name, icon, color, sort_order, is_system`,
        [id, scope.familyId, parentId, input.name, input.icon ?? null, input.color ?? null, sortOrder],
      );
      const row = inserted.rows[0]!;
      const { path, depth } = await categoryPathOf(tx, scope.familyId, row);
      await insertItemAudit(tx, {
        familyId: scope.familyId,
        actorUserId: scope.userId,
        action: 'category.create',
        entityType: 'category',
        entityId: id,
        requestId: meta.requestId,
        summary: { name: input.name, parentId },
      });
      return { category: toCategoryDto(row, path, depth, 0) };
    });
  }

  /**
   * 更新家庭分类（系统分类只读）。
   *
   * @param scope 家庭作用域（editor 及以上）。
   * @param categoryId 分类 id。
   * @param input 可改字段。
   * @param meta 请求元信息（审计）。
   * @returns 契约 `CategoryResponse`。
   * @throws {@link ItemDomainError} 404 不存在/跨家庭；403 系统分类；422 父分类非法/成环；409 重名。
   */
  public async patchCategory(
    scope: ItemScope,
    categoryId: string,
    input: PatchCategoryRequest,
    meta: ItemMeta,
  ): Promise<CategoryResponse> {
    assertUuid(categoryId, 'id');
    return this.uow.run(familyScope(scope), { requestId: meta.requestId }, async (tx) => {
      const current = await getFamilyCategory(tx, scope.familyId, categoryId);
      if (current === null) {
        const exists = await tx.query<{ family_id: string | null }>(
          `SELECT family_id FROM categories WHERE id = $1`,
          [categoryId],
        );
        if (exists.rows[0]?.family_id === null) {
          throw new ItemDomainError('FORBIDDEN', '系统分类不可修改', 403);
        }
        throw new ItemDomainError('NOT_FOUND', '分类不存在', 404);
      }
      if (current.is_system) throw new ItemDomainError('FORBIDDEN', '系统分类不可修改', 403);
      const nextParent = input.parentId === undefined ? current.parent_id : input.parentId;
      if (nextParent !== null) {
        if (nextParent === categoryId) {
          throw new ItemDomainError('VALIDATION_FAILED', '分类不能作为自己的父分类', 422, { field: 'parentId' });
        }
        await this.assertParent(tx, scope.familyId, nextParent);
        await this.assertNoCycle(tx, scope.familyId, categoryId, nextParent);
      }
      const duplicate = await tx.query(
        `SELECT 1 FROM categories
          WHERE family_id = $1 AND parent_id IS NOT DISTINCT FROM $2 AND name = $3 AND id <> $4`,
        [scope.familyId, nextParent, input.name ?? current.name, categoryId],
      );
      if (duplicate.rowCount !== 0) throw new ItemDomainError('CONFLICT', '同层已存在同名分类', 409);
      const updated = await tx.query<CategoryRecordRow>(
        `UPDATE categories
            SET name = $3, parent_id = $4, icon = $5, color = $6, sort_order = $7
          WHERE id = $1 AND family_id = $2
          RETURNING id, family_id, parent_id, name, icon, color, sort_order, is_system`,
        [
          categoryId,
          scope.familyId,
          input.name ?? current.name,
          nextParent,
          input.icon === undefined ? current.icon : input.icon,
          input.color === undefined ? current.color : input.color,
          input.sortOrder ?? current.sort_order,
        ],
      );
      const row = updated.rows[0]!;
      const { path, depth } = await categoryPathOf(tx, scope.familyId, row);
      const itemCount = (
        await tx.query<{ count: string }>(
          `SELECT count(*)::text AS count FROM items
            WHERE family_id = $1 AND deleted_at IS NULL AND category_id = $2`,
          [scope.familyId, categoryId],
        )
      ).rows[0]?.count;
      await insertItemAudit(tx, {
        familyId: scope.familyId,
        actorUserId: scope.userId,
        action: 'category.update',
        entityType: 'category',
        entityId: categoryId,
        requestId: meta.requestId,
        summary: { name: row.name, parentId: row.parent_id },
      });
      return { category: toCategoryDto(row, path, depth, Number(itemCount ?? '0')) };
    });
  }

  /**
   * 删除家庭分类：子分类上移到被删分类的父级，物品变成未分类。
   *
   * @param scope 家庭作用域（editor 及以上）。
   * @param categoryId 分类 id。
   * @param meta 请求元信息（审计）。
   * @returns 无返回值（路由 204）。
   * @throws {@link ItemDomainError} 404 不存在/跨家庭；403 系统分类。
   */
  public async deleteCategory(scope: ItemScope, categoryId: string, meta: ItemMeta): Promise<void> {
    assertUuid(categoryId, 'id');
    await this.uow.run(familyScope(scope), { requestId: meta.requestId }, async (tx) => {
      const current = await getFamilyCategory(tx, scope.familyId, categoryId);
      if (current === null) {
        const exists = await tx.query<{ family_id: string | null }>(
          `SELECT family_id FROM categories WHERE id = $1`,
          [categoryId],
        );
        if (exists.rows[0]?.family_id === null) {
          throw new ItemDomainError('FORBIDDEN', '系统分类不可删除', 403);
        }
        throw new ItemDomainError('NOT_FOUND', '分类不存在', 404);
      }
      await tx.query(`UPDATE categories SET parent_id = $3 WHERE family_id = $1 AND parent_id = $2`, [
        scope.familyId,
        categoryId,
        current.parent_id,
      ]);
      await tx.query(`DELETE FROM categories WHERE id = $1 AND family_id = $2`, [categoryId, scope.familyId]);
      await insertItemAudit(tx, {
        familyId: scope.familyId,
        actorUserId: scope.userId,
        action: 'category.delete',
        entityType: 'category',
        entityId: categoryId,
        requestId: meta.requestId,
        summary: { name: current.name },
      });
    });
  }

  /**
   * 标签目录（当前家庭）。
   *
   * @param scope 家庭作用域。
   * @returns 契约 `TagListResponse`。
   */
  public async listTags(scope: ItemScope): Promise<TagListResponse> {
    const result = await this.executor().query<TagRow>(
      `SELECT t.id, t.name, t.color, t.sort_order,
              (SELECT count(*)::int FROM item_tags it JOIN items i ON i.id = it.item_id
                WHERE it.tag_id = t.id AND i.family_id = $1 AND i.deleted_at IS NULL) AS item_count
         FROM tags t
        WHERE t.family_id = $1
        ORDER BY t.sort_order, t.name`,
      [scope.familyId],
    );
    return {
      items: result.rows.map((row) => ({
        id: row.id,
        name: row.name,
        color: row.color,
        sortOrder: row.sort_order,
        itemCount: Number(row.item_count),
      })),
    };
  }

  /**
   * 创建家庭标签。
   *
   * @param scope 家庭作用域（editor 及以上）。
   * @param input 名称/颜色/排序。
   * @param meta 请求元信息（审计）。
   * @returns 契约 `TagResponse`。
   * @throws {@link ItemDomainError} 409 家庭内重名。
   */
  public async createTag(scope: ItemScope, input: CreateTagRequest, meta: ItemMeta): Promise<TagResponse> {
    return this.uow.run(familyScope(scope), { requestId: meta.requestId }, async (tx) => {
      const duplicate = await tx.query(`SELECT 1 FROM tags WHERE family_id = $1 AND name = $2`, [
        scope.familyId,
        input.name,
      ]);
      if (duplicate.rowCount !== 0) throw new ItemDomainError('CONFLICT', '已存在同名标签', 409);
      const sortOrder =
        input.sortOrder ??
        (
          await tx.query<{ next: number }>(`SELECT COALESCE(MAX(sort_order), -1) + 1 AS next FROM tags WHERE family_id = $1`, [
            scope.familyId,
          ])
        ).rows[0]?.next ??
        0;
      const id = randomUUID();
      const inserted = await tx.query<{ id: string; name: string; color: string | null; sort_order: number }>(
        `INSERT INTO tags (id, family_id, name, color, sort_order)
         VALUES ($1, $2, $3, $4, $5)
         RETURNING id, name, color, sort_order`,
        [id, scope.familyId, input.name, input.color ?? null, sortOrder],
      );
      const row = inserted.rows[0]!;
      await insertItemAudit(tx, {
        familyId: scope.familyId,
        actorUserId: scope.userId,
        action: 'tag.create',
        entityType: 'tag',
        entityId: id,
        requestId: meta.requestId,
        summary: { name: input.name },
      });
      return { tag: { id: row.id, name: row.name, color: row.color, sortOrder: row.sort_order, itemCount: 0 } };
    });
  }

  /**
   * 更新家庭标签。
   *
   * @param scope 家庭作用域（editor 及以上）。
   * @param tagId 标签 id。
   * @param input 可改字段。
   * @param meta 请求元信息（审计）。
   * @returns 契约 `TagResponse`。
   * @throws {@link ItemDomainError} 404 不存在/跨家庭；409 重名。
   */
  public async patchTag(scope: ItemScope, tagId: string, input: PatchTagRequest, meta: ItemMeta): Promise<TagResponse> {
    assertUuid(tagId, 'id');
    return this.uow.run(familyScope(scope), { requestId: meta.requestId }, async (tx) => {
      const current = await tx.query<{ id: string; name: string; color: string | null; sort_order: number }>(
        `SELECT id, name, color, sort_order FROM tags WHERE id = $1 AND family_id = $2`,
        [tagId, scope.familyId],
      );
      const row = current.rows[0];
      if (row === undefined) throw new ItemDomainError('NOT_FOUND', '标签不存在', 404);
      if (input.name !== undefined && input.name !== row.name) {
        const duplicate = await tx.query(`SELECT 1 FROM tags WHERE family_id = $1 AND name = $2 AND id <> $3`, [
          scope.familyId,
          input.name,
          tagId,
        ]);
        if (duplicate.rowCount !== 0) throw new ItemDomainError('CONFLICT', '已存在同名标签', 409);
      }
      const updated = await tx.query<{ id: string; name: string; color: string | null; sort_order: number }>(
        `UPDATE tags SET name = $3, color = $4, sort_order = $5
          WHERE id = $1 AND family_id = $2
          RETURNING id, name, color, sort_order`,
        [
          tagId,
          scope.familyId,
          input.name ?? row.name,
          input.color === undefined ? row.color : input.color,
          input.sortOrder ?? row.sort_order,
        ],
      );
      const next = updated.rows[0]!;
      const itemCount = (
        await tx.query<{ count: string }>(
          `SELECT count(*)::text AS count FROM item_tags it JOIN items i ON i.id = it.item_id
            WHERE it.tag_id = $1 AND i.family_id = $2 AND i.deleted_at IS NULL`,
          [tagId, scope.familyId],
        )
      ).rows[0]?.count;
      await insertItemAudit(tx, {
        familyId: scope.familyId,
        actorUserId: scope.userId,
        action: 'tag.update',
        entityType: 'tag',
        entityId: tagId,
        requestId: meta.requestId,
        summary: { name: next.name },
      });
      return {
        tag: {
          id: next.id,
          name: next.name,
          color: next.color,
          sortOrder: next.sort_order,
          itemCount: Number(itemCount ?? '0'),
        },
      };
    });
  }

  /**
   * 删除家庭标签（物品关联随 `item_tags` 级联删除）。
   *
   * @param scope 家庭作用域（editor 及以上）。
   * @param tagId 标签 id。
   * @param meta 请求元信息（审计）。
   * @returns 无返回值（路由 204）。
   * @throws {@link ItemDomainError} 404 不存在/跨家庭。
   */
  public async deleteTag(scope: ItemScope, tagId: string, meta: ItemMeta): Promise<void> {
    assertUuid(tagId, 'id');
    await this.uow.run(familyScope(scope), { requestId: meta.requestId }, async (tx) => {
      const current = await tx.query<{ name: string }>(
        `SELECT name FROM tags WHERE id = $1 AND family_id = $2`,
        [tagId, scope.familyId],
      );
      const row = current.rows[0];
      if (row === undefined) throw new ItemDomainError('NOT_FOUND', '标签不存在', 404);
      await tx.query(`DELETE FROM tags WHERE id = $1 AND family_id = $2`, [tagId, scope.familyId]);
      await insertItemAudit(tx, {
        familyId: scope.familyId,
        actorUserId: scope.userId,
        action: 'tag.delete',
        entityType: 'tag',
        entityId: tagId,
        requestId: meta.requestId,
        summary: { name: row.name },
      });
    });
  }

  /** 校验父分类存在、属于系统/本家庭且未达最大层级。 */
  private async assertParent(executor: SqlExecutor, familyId: string, parentId: string): Promise<void> {
    assertUuid(parentId, 'parentId');
    const result = await executor.query<{ is_system: boolean; parent_id: string | null }>(
      `SELECT is_system, parent_id FROM categories WHERE id = $1 AND (family_id IS NULL OR family_id = $2)`,
      [parentId, familyId],
    );
    const row = result.rows[0];
    if (row === undefined) {
      throw new ItemDomainError('VALIDATION_FAILED', '父分类不存在或不属于当前家庭', 422, { field: 'parentId' });
    }
    if (row.parent_id !== null) {
      const grand = await executor.query<{ parent_id: string | null }>(
        `SELECT parent_id FROM categories WHERE id = $1`,
        [row.parent_id],
      );
      if (grand.rows[0]?.parent_id !== null) {
        throw new ItemDomainError('VALIDATION_FAILED', '分类层级最多 3 级', 422, { field: 'parentId' });
      }
    }
  }

  /** 校验移动分类不会形成环（沿新父链向上查找自己）。 */
  private async assertNoCycle(
    executor: SqlExecutor,
    familyId: string,
    categoryId: string,
    parentId: string,
  ): Promise<void> {
    let cursor: string | null = parentId;
    for (let depth = 0; depth <= MAX_CATEGORY_DEPTH; depth += 1) {
      if (cursor === null) return;
      if (cursor === categoryId) {
        throw new ItemDomainError('VALIDATION_FAILED', '分类不能移动到自己的子分类下', 422, { field: 'parentId' });
      }
      const current: string = cursor;
      const result = await executor.query<{ parent_id: string | null }>(
        `SELECT parent_id FROM categories WHERE id = $1 AND (family_id IS NULL OR family_id = $2)`,
        [current, familyId],
      );
      cursor = result.rows[0]?.parent_id ?? null;
    }
  }
}

/**
 * 创建分类/标签目录服务。
 *
 * @param options 事务边界。
 * @returns 目录服务实例。
 */
export function createTaxonomyService(options: TaxonomyServiceOptions): TaxonomyService {
  return new TaxonomyService(options);
}
