/**
 * 通知任务目标投影集成测试（真实数据库，独立 schema）。
 *
 * 覆盖：`selectJobTargetProjections` 从新模型库表 `models` 读取对象展示名（旧模型域表不再读取）；
 * 对象被清理/不存在时展示名回落 null。
 *
 * 隔离：使用 `guiwei_test` 库并在用例前重建 `public` schema；测试串行执行。
 */
import { randomUUID } from 'node:crypto';

import type { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import type { SqlExecutor } from '../../src/db/query';
import { selectJobTargetProjections } from '../../src/modules/notify/repository';
import {
  closeTestPool,
  createFamilyFixture,
  prepareMigratedDatabase,
} from '../support/database-fixture';

let pool: Pool;

beforeAll(async () => {
  pool = await prepareMigratedDatabase();
});

afterAll(async () => {
  await closeTestPool(pool);
});

describe('通知任务目标投影', () => {
  it('模型名取自新 models 表；模型不存在时 object_name 为 null', async () => {
    const family = await createFamilyFixture(pool);
    const modelId = randomUUID();
    await pool.query(
      `INSERT INTO models (id, scope, family_id, name, version, created_by)
       VALUES ($1, 'family', $2, '玻璃金字塔', 1, $3)`,
      [modelId, family.familyId, family.userId],
    );
    const jobId = randomUUID();
    await pool.query(
      `INSERT INTO jobs (id, family_id, type, payload, status)
       VALUES ($1, $2, 'clay.generate', $3::jsonb, 'done')`,
      [jobId, family.familyId, JSON.stringify({ modelId })],
    );
    const missingModelId = randomUUID();
    const missingJobId = randomUUID();
    await pool.query(
      `INSERT INTO jobs (id, family_id, type, payload, status)
       VALUES ($1, $2, 'clay.generate', $3::jsonb, 'done')`,
      [missingJobId, family.familyId, JSON.stringify({ modelId: missingModelId })],
    );

    const rows = await selectJobTargetProjections(pool as unknown as SqlExecutor, [
      jobId,
      missingJobId,
    ]);
    const found = rows.find((row) => row.job_id === jobId);
    const missing = rows.find((row) => row.job_id === missingJobId);
    expect(found?.model_id).toBe(modelId);
    expect(found?.object_name).toBe('玻璃金字塔');
    // 投影保留 payload 中的对象 id（任务侧身份），模型行不存在时展示名回落 null。
    expect(missing?.model_id).toBe(missingModelId);
    expect(missing?.object_name).toBeNull();
  });
});
