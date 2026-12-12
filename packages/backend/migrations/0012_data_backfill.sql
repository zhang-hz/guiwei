-- 0012 一次性数据回填与历史 cell_key 映射。
--
-- 初始迁移在空库上执行时无历史数据，本迁移只做「有数据才报告」的守卫式检查，不修改任何行：
-- - 历史 cell_key 的映射规则依赖真实存量数据形态；缺少样本时无法安全自动改写，需在导入阶段按
--   `cabinet_structure_revisions.migration_report` 记录一次性映射结果（data-and-api.md §10.1）。
-- - 空库/全新库执行时本迁移为 no-op，版本照常写入 schema_migrations。
--
-- 权威文档：docs/architecture/implementation/backend.md §10.1（数据迁移与回填）、§10.2（0012）。

DO $$
DECLARE
  legacy_cell_count bigint;
  legacy_revision_count bigint;
BEGIN
  SELECT count(*) INTO legacy_cell_count
    FROM cells
   WHERE cell_key !~ '^cab-';

  SELECT count(*) INTO legacy_revision_count
    FROM cabinet_structure_revisions
   WHERE migration_report = '{}'::jsonb;

  IF legacy_cell_count > 0 THEN
    RAISE NOTICE '0012_data_backfill: 发现 % 个非 cab- 前缀的历史 cell_key，需按迁移报告规则一次性映射', legacy_cell_count;
  END IF;

  IF legacy_revision_count > 0 THEN
    RAISE NOTICE '0012_data_backfill: 发现 % 条结构修订缺少 migration_report，需在数据导入时补写', legacy_revision_count;
  END IF;
END $$;
