/**
 * 迁移 0047/0048/0050（标签模板升级 60×40、清空打印历史与恢复 40×30 系统模板）真实数据库集成测试。
 *
 * 职责：验证空库全量迁移后的 4 套系统模板（每 kind 的 40×30 与 60×40）与空打印记录；
 * 0046→0047 的家庭模板迁移与校准派生；0048 只清空 label_prints、不动 codes/code_bindings/
 * label_templates；0050 只新增 40×30 系统模板、保留现有 60×40 模板与打印记录；迁移幂等复跑无变化；
 * 升级后新打印记录对两种尺寸都可写可读。
 *
 * 边界：不渲染真实图片（渲染契约由 label-render 测试覆盖）；不修改历史迁移文件；
 * 只使用 `guiwei_test` 测试库与迁移运行器。
 *
 * 依赖方向：测试 → 迁移运行器、标签测试夹具、共享 schema；禁止进入生产代码。
 */
import { randomUUID } from 'node:crypto';
import { cp, mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  LabelPrintListResponse,
  LabelTemplateSpec,
  formatLabelCode,
  type LabelPrintListQuery,
} from '@guiwei/shared';

import { closePool } from '../../src/db/pool';
import { MIGRATIONS_DIRECTORY, applyMigrations } from '../../src/migrations/runner';
import { createFamilyFixture } from '../support/database-fixture';
import { createLabelTestContext, testMeta } from '../support/label-fixtures';
import { createTestPool, resetPublicSchema } from '../support/test-database';

/** 系统物品模板 id（0028 种子）。 */
const SYSTEM_ITEM_ID = 'a1b2c3d4-0001-4000-8000-000000002801';
/** 系统收纳盒模板 id（0028 种子）。 */
const SYSTEM_CONTAINER_ID = 'a1b2c3d4-0002-4000-8000-000000002802';
/** 新增 40×30 系统物品模板 id（0050）。 */
const SYSTEM_ITEM_40X30_ID = 'a1b2c3d4-0003-4000-8000-000000002803';
/** 新增 40×30 系统收纳盒模板 id（0050）。 */
const SYSTEM_CONTAINER_40X30_ID = 'a1b2c3d4-0004-4000-8000-000000002804';

let pool: Pool;

beforeAll(() => {
  pool = createTestPool();
});

afterAll(async () => {
  await closePool(pool);
});

/** 重置为空库。 */
async function freshDatabase(): Promise<void> {
  await resetPublicSchema(pool);
}

/** 复制指定版本（含）之前的迁移到临时目录。 */
async function migrationsUpTo(version: string): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), 'guiwei-label-0047-'));
  const names = (await readdir(MIGRATIONS_DIRECTORY))
    .filter((name) => /^\d{4}_[a-z0-9_]+\.sql$/u.test(name))
    .sort();
  for (const name of names) {
    if (name.slice(0, 4) <= version) {
      await cp(join(MIGRATIONS_DIRECTORY, name), join(directory, name));
    }
  }
  return directory;
}

/** 查询 label_prints 行数。 */
async function labelPrintCount(): Promise<number> {
  const result = await pool.query<{ count: string }>('SELECT count(*)::text AS count FROM label_prints');
  return Number(result.rows[0]?.count ?? '0');
}

describe('迁移 0047/0048/0050：60×40 模板升级、打印历史清空与 40×30 系统模板', () => {
  it('空库全量迁移：4 套系统模板（40×30 与 60×40），打印记录为空', async () => {
    await freshDatabase();
    await applyMigrations(pool, { embeddingEnabled: false });

    const result = await pool.query<{
      id: string;
      kind: string;
      name: string;
      spec: {
        size: { widthDots: number; heightDots: number };
        media: { presetId: string; paper: string; print: { widthMm: number; heightMm: number } };
        fields: {
          name: { sizePt: number; maxLines: number };
          location: { sizePt: number; maxLines: number };
          meta: { enabled: boolean; sizePt: number };
          footer: { enabled: boolean };
          separator: boolean;
        };
      };
    }>('SELECT id, kind, name, spec FROM label_templates WHERE family_id IS NULL ORDER BY kind, name');
    expect(result.rows).toHaveLength(4);
    expect(result.rows.map((row) => [row.id, row.name])).toEqual([
      [SYSTEM_CONTAINER_40X30_ID, 'container-standard-40x30'],
      [SYSTEM_CONTAINER_ID, 'container-standard-60x40'],
      [SYSTEM_ITEM_40X30_ID, 'item-standard-40x30'],
      [SYSTEM_ITEM_ID, 'item-standard-60x40'],
    ]);
    for (const row of result.rows) {
      const is40 = row.name.endsWith('-40x30');
      expect(row.spec.size).toEqual(
        is40 ? { widthDots: 320, heightDots: 240 } : { widthDots: 480, heightDots: 320 },
      );
      expect(row.spec.media).toMatchObject({
        presetId: is40 ? 'media-40x30-gap' : 'media-60x40-gap',
        paper: 'gap',
        print: is40 ? { widthMm: 40, heightMm: 30 } : { widthMm: 60, heightMm: 40 },
      });
      expect(row.spec.fields.name).toMatchObject({ sizePt: 8, maxLines: 4 });
      expect(row.spec.fields.location).toMatchObject({ sizePt: 6.5, maxLines: 2 });
      expect(row.spec.fields.meta).toMatchObject({
        enabled: row.kind === 'container',
        sizePt: 5.5,
      });
      expect(row.spec.fields.footer.enabled).toBe(false);
      expect(row.spec.fields.separator).toBe(false);
    }
    expect(await labelPrintCount()).toBe(0);
  }, 120_000);

  it('0046→0050：家庭模板迁移、0048 仅清空打印记录且幂等、0050 仅新增 40×30 系统模板', async () => {
    await freshDatabase();
    const directory = await migrationsUpTo('0046');
    try {
      await applyMigrations(pool, { embeddingEnabled: false, directory });
      const family = await createFamilyFixture(pool);

      const oldSystem = await pool.query<{ spec: Record<string, unknown> }>(
        'SELECT spec FROM label_templates WHERE id = $1',
        [SYSTEM_ITEM_ID],
      );
      const oldTemplateSpec = {
        format: 1,
        dpi: 203,
        kind: 'item',
        layout: 'standard',
        size: { widthDots: 384, heightDots: 240 },
        media: {
          presetId: 'media-48x30-gap',
          paper: 'continuous',
          material: 'synthetic',
          print: {
            widthMm: 50.4,
            heightMm: 29.4,
            widthCorrectionPermille: 50,
            heightCorrectionPermille: -20,
          },
          offsetDots: { x: 4, y: -3 },
          calibratedAt: '2025-02-03T04:05:06.000Z',
          note: '旧家庭模板',
        },
        fields: {
          name: { enabled: true, sizePt: 9, maxLines: 2, align: 'left' },
          location: { enabled: false, sizePt: 7, maxLines: 1, align: 'left' },
          meta: { enabled: true, sizePt: 6 },
          footer: { enabled: true, text: '旧页脚', sizePt: 5.5 },
          separator: true,
        },
      };
      const familyTemplateId = randomUUID();
      const createdBy = family.userId;
      await pool.query(
        `INSERT INTO label_templates
           (id, family_id, kind, name, spec, is_default, created_by, created_at, updated_at)
         VALUES ($1, $2, 'item', '旧家庭模板', $3::jsonb, true, $4, '2025-01-01T00:00:00Z', '2025-01-02T00:00:00Z')`,
        [familyTemplateId, family.familyId, JSON.stringify(oldTemplateSpec), createdBy],
      );

      const entityId = randomUUID();
      const code = formatLabelCode('4321', 1, 1);
      const codeId = randomUUID();
      await pool.query(
        `INSERT INTO code_namespaces (id, family_id, prefix) VALUES ($1, $2, '4321')`,
        [randomUUID(), family.familyId],
      );
      await pool.query(
        `INSERT INTO items (id, family_id, name, quantity, unit) VALUES ($1, $2, '旧物品', 1, '件')`,
        [entityId, family.familyId],
      );
      await pool.query(
        `INSERT INTO codes (id, family_id, namespace, type, serial, code) VALUES ($1, $2, '4321', 1, 1, $3)`,
        [codeId, family.familyId, code],
      );
      await pool.query(
        `INSERT INTO code_bindings (id, family_id, code_id, entity_type, entity_id, entity_name_snapshot)
         VALUES ($1, $2, $3, 'item', $4, '旧物品')`,
        [randomUUID(), family.familyId, codeId, entityId],
      );
      const printId = randomUUID();
      await pool.query(
        `INSERT INTO label_prints
           (id, family_id, code_id, template_id, template_name_snapshot, template_snapshot,
            entity_type, entity_id, entity_name_snapshot, fields_snapshot,
            action, variant, width_dots, height_dots, render_key, renderer_version, actor_user_id, created_at)
         VALUES ($1, $2, $3, $4, 'item-standard-40x30', $5::jsonb,
                 'item', $6, '旧物品', $7::jsonb,
                 'exported', 'png_2x', 320, 240, $8, 'label-renderer/5', $9, '2025-03-04T05:06:07Z')`,
        [
          printId,
          family.familyId,
          codeId,
          SYSTEM_ITEM_ID,
          JSON.stringify(oldSystem.rows[0]?.spec ?? {}),
          entityId,
          JSON.stringify({
            name: '旧物品',
            location: '书房 · 收纳柜 · 第 1 层',
            meta: null,
            footer: null,
            shortCode: code,
            displayWidths: { name: 6, location: 24, meta: 0, footer: 0 },
          }),
          'a'.repeat(64),
          family.userId,
        ],
      );
      expect(await labelPrintCount()).toBe(1);

      const codesBefore = await pool.query('SELECT to_jsonb(c) AS row FROM codes c ORDER BY id');
      const bindingsBefore = await pool.query('SELECT to_jsonb(b) AS row FROM code_bindings b ORDER BY id');

      // 0047：标签模板升级；历史记录此时保留，由 0048 明确清空。
      await cp(join(MIGRATIONS_DIRECTORY, '0047_label_60x40.sql'), join(directory, '0047_label_60x40.sql'));
      const upgraded47 = await applyMigrations(pool, { embeddingEnabled: false, directory });
      expect(upgraded47.applied).toEqual(['0047']);

      const systemRows = await pool.query<{ id: string; name: string; spec: Record<string, unknown> }>(
        'SELECT id, name, spec FROM label_templates WHERE family_id IS NULL ORDER BY kind',
      );
      expect(systemRows.rows.map((row) => [row.id, row.name])).toEqual([
        [SYSTEM_CONTAINER_ID, 'container-standard-60x40'],
        [SYSTEM_ITEM_ID, 'item-standard-60x40'],
      ]);
      for (const row of systemRows.rows) {
        expect(row.spec).toMatchObject({
          size: { widthDots: 480, heightDots: 320 },
          media: { presetId: 'media-60x40-gap', paper: 'gap', print: { widthMm: 60, heightMm: 40 } },
        });
      }

      const migratedFamily = await pool.query<{
        name: string;
        family_id: string;
        is_default: boolean;
        created_by: string;
        created_at: Date;
        spec: {
          size: { widthDots: number; heightDots: number };
          media: {
            presetId: string;
            paper: string;
            material: string;
            print: { widthMm: number; heightMm: number; widthCorrectionPermille: number; heightCorrectionPermille: number };
            offsetDots: { x: number; y: number };
            calibratedAt: string;
            note: string;
          };
          fields: typeof oldTemplateSpec.fields;
        };
      }>('SELECT * FROM label_templates WHERE id = $1', [familyTemplateId]);
      const familyRow = migratedFamily.rows[0]!;
      expect(familyRow.name).toBe('旧家庭模板');
      expect(familyRow.family_id).toBe(family.familyId);
      expect(familyRow.is_default).toBe(true);
      expect(familyRow.created_by).toBe(createdBy);
      expect(familyRow.created_at.toISOString()).toBe('2025-01-01T00:00:00.000Z');
      expect(familyRow.spec.size).toEqual({ widthDots: 480, heightDots: 320 });
      expect(familyRow.spec.media).toMatchObject({
        presetId: 'media-60x40-gap',
        paper: 'gap',
        material: 'synthetic',
        print: {
          widthMm: 63,
          heightMm: 39.2,
          widthCorrectionPermille: 50,
          heightCorrectionPermille: -20,
        },
        offsetDots: { x: 4, y: -3 },
        calibratedAt: '2025-02-03T04:05:06.000Z',
        note: '旧家庭模板',
      });
      expect(familyRow.spec.fields).toEqual(oldTemplateSpec.fields);
      expect(await labelPrintCount()).toBe(1);

      // 0048：仅清空 label_prints；码、绑定与模板行保留。
      const templatesBefore48 = await pool.query(
        'SELECT id, name, spec, updated_at FROM label_templates ORDER BY id',
      );
      await cp(
        join(MIGRATIONS_DIRECTORY, '0048_label_print_history_reset.sql'),
        join(directory, '0048_label_print_history_reset.sql'),
      );
      const upgraded48 = await applyMigrations(pool, { embeddingEnabled: false, directory });
      expect(upgraded48.applied).toEqual(['0048']);
      expect(await labelPrintCount()).toBe(0);
      const codesAfter = await pool.query('SELECT to_jsonb(c) AS row FROM codes c ORDER BY id');
      const bindingsAfter = await pool.query('SELECT to_jsonb(b) AS row FROM code_bindings b ORDER BY id');
      expect(codesAfter.rows).toEqual(codesBefore.rows);
      expect(bindingsAfter.rows).toEqual(bindingsBefore.rows);
      const templatesAfter = await pool.query('SELECT id, name, spec, updated_at FROM label_templates ORDER BY id');
      expect(templatesAfter.rows).toEqual(templatesBefore48.rows);

      // 幂等复跑：两份 SQL 再次执行不改变模板、码、绑定或空打印表。
      const sql47 = await readFile(join(MIGRATIONS_DIRECTORY, '0047_label_60x40.sql'), 'utf8');
      const sql48 = await readFile(join(MIGRATIONS_DIRECTORY, '0048_label_print_history_reset.sql'), 'utf8');
      await pool.query(sql47);
      await pool.query(sql48);
      const templatesAfterRerun = await pool.query('SELECT id, name, spec, updated_at FROM label_templates ORDER BY id');
      expect(templatesAfterRerun.rows).toEqual(templatesAfter.rows);
      expect(await labelPrintCount()).toBe(0);
      expect((await pool.query('SELECT to_jsonb(c) AS row FROM codes c ORDER BY id')).rows).toEqual(codesBefore.rows);
      expect((await pool.query('SELECT to_jsonb(b) AS row FROM code_bindings b ORDER BY id')).rows).toEqual(
        bindingsBefore.rows,
      );

      // 新记录：用当前迁移后的家族模板走真实渲染/记录服务写入，并沿当前 schema 读取。
      const labelContext = await createLabelTestContext(pool);
      const scope = {
        familyId: family.familyId,
        userId: family.userId,
        memberId: family.memberId,
        role: 'owner' as const,
      };
      const rendered = await labelContext.renders.renderPng(scope, codeId, { scale: 2 });
      expect(rendered.widthDots).toBe(480);
      expect(rendered.heightDots).toBe(320);
      const written = await labelContext.prints.create(
        scope,
        {
          action: 'exported',
          variant: 'png_2x',
          items: [{ codeId, renderKey: rendered.renderKey }],
        },
        testMeta(),
      );
      expect(written.items).toHaveLength(1);
      expect(written.items[0]).toMatchObject({
        templateNameSnapshot: '旧家庭模板',
        widthDots: 480,
        heightDots: 320,
      });
      expect(written.items[0]?.templateSnapshot.size).toEqual({ widthDots: 480, heightDots: 320 });
      expect(written.items[0]?.templateSnapshot.media.presetId).toBe('media-60x40-gap');

      const listed = await labelContext.prints.list(scope, {
        range: 'all',
        limit: 20,
      } satisfies LabelPrintListQuery);
      const parsed = LabelPrintListResponse.parse(listed);
      expect(parsed.items).toHaveLength(1);
      const record = parsed.items[0]!;
      expect(record.id).not.toBe(printId);
      expect(record.templateNameSnapshot).toBe('旧家庭模板');
      expect(record.templateSnapshot.size).toEqual({ widthDots: 480, heightDots: 320 });
      expect(LabelTemplateSpec.safeParse(record.templateSnapshot).success).toBe(true);

      // 0050：只新增 40×30 系统模板；既有 60×40 系统/家庭模板与刚写入的打印记录保持不变。
      const before50 = await pool.query('SELECT * FROM label_templates ORDER BY id');
      const printsBefore50 = await pool.query('SELECT * FROM label_prints ORDER BY id');
      await cp(join(MIGRATIONS_DIRECTORY, '0050_label_40x30.sql'), join(directory, '0050_label_40x30.sql'));
      const upgraded50 = await applyMigrations(pool, { embeddingEnabled: false, directory });
      expect(upgraded50.applied).toEqual(['0050']);

      const after50 = await pool.query<{
        id: string;
        family_id: string | null;
        kind: string;
        name: string;
        spec: { size: { widthDots: number; heightDots: number }; media: { presetId: string } };
      }>('SELECT id, family_id, kind, name, spec FROM label_templates ORDER BY id');
      const originalRows = before50.rows as unknown as {
        id: string;
        family_id: string | null;
        kind: string;
        name: string;
        spec: { size: { widthDots: number; heightDots: number }; media: { presetId: string } };
      }[];
      for (const original of originalRows) {
        expect(after50.rows.find((row) => row.id === original.id)).toMatchObject({
          family_id: original.family_id,
          kind: original.kind,
          name: original.name,
          spec: { size: original.spec.size, media: { presetId: original.spec.media.presetId } },
        });
      }
      expect(
        after50.rows
          .filter((row) => row.family_id === null)
          .map((row) => [row.id, row.kind, row.name, row.spec.size, row.spec.media.presetId]),
      ).toEqual([
        [SYSTEM_ITEM_ID, 'item', 'item-standard-60x40', { widthDots: 480, heightDots: 320 }, 'media-60x40-gap'],
        [SYSTEM_CONTAINER_ID, 'container', 'container-standard-60x40', { widthDots: 480, heightDots: 320 }, 'media-60x40-gap'],
        [SYSTEM_ITEM_40X30_ID, 'item', 'item-standard-40x30', { widthDots: 320, heightDots: 240 }, 'media-40x30-gap'],
        [SYSTEM_CONTAINER_40X30_ID, 'container', 'container-standard-40x30', { widthDots: 320, heightDots: 240 }, 'media-40x30-gap'],
      ]);
      expect(await labelPrintCount()).toBe(1);
      expect((await pool.query('SELECT * FROM label_prints ORDER BY id')).rows).toEqual(printsBefore50.rows);

      // 0050 幂等复跑：不新增、不更新任何模板行（含 updated_at）。
      const templatesAfter50 = await pool.query('SELECT * FROM label_templates ORDER BY id');
      const sql50 = await readFile(join(MIGRATIONS_DIRECTORY, '0050_label_40x30.sql'), 'utf8');
      await pool.query(sql50);
      expect((await pool.query('SELECT * FROM label_templates ORDER BY id')).rows).toEqual(
        templatesAfter50.rows,
      );
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  }, 180_000);
});
