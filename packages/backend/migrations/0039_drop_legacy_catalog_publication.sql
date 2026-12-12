-- 0039 删除旧模型目录/发布/发行/审查兼容表与系统库稳定键。
--
-- 目的：新模型库（`models`/`model_revisions` + 当前指针 + 目录读投影）已接管全部目录/发布/
-- 发行/审查语义；旧实现与 API/CLI 已退役。本迁移删除仅服务旧链路的表与列，为后续删除
-- `clay_models`/`clay_model_revisions`/`model_workspaces` 等生成/渲染内部仍依赖的旧表做准备。
--
-- 范围与边界：
-- - 删除表：catalog_entries、catalog_snapshot_entries、catalog_snapshots、clay_publications、
--   clay_library_releases、clay_library_batch_items、clay_library_batches、clay_library_targets、
--   model_reviews；
-- - 删除列：clay_models.library_key（含系统库稳定键约束/唯一索引），以及保留表中引用旧系统库
--   批次表的归因列 model_workspaces.library_batch_item_id / ai_usage.library_batch_id（列与 FK
--   一并删除，否则无法 DROP 旧批次表）；
-- - 不删除：clay_models、clay_model_revisions、model_workspaces、clay_render_* 等生成/渲染内部
--   仍依赖的旧表（列/数据后续任务清理，见 0037 文件末尾 P2-09 清单）；
-- - 不保留兼容视图/映射：新代码不再查询上述对象；无数据迁移（旧系统库内容为空，家庭数据已由
--   0037/0038 迁入新模型库）。
--
-- 幂等约定：全部 DROP ... IF EXISTS，可重复执行；迁移运行器包裹事务。
-- 前置：应用代码已无旧表读取（ML-P2-09a/09b）；执行前保留数据库备份与回滚点。
--
-- 权威文档：docs/architecture/implementation/model-library.md §3/§14；
-- docs/architecture/backend/database-invariants.md；0037 文件末尾 P2-09 删除清单。

-- ---------------------------------------------------------------------------
-- ① 保留表中指向旧系统库批次表的归因列（先删 FK/索引再删列）
-- ---------------------------------------------------------------------------
ALTER TABLE model_workspaces
  DROP CONSTRAINT IF EXISTS model_workspaces_library_batch_item_id_fkey;
DROP INDEX IF EXISTS ix_model_workspaces_library_batch_item;
ALTER TABLE model_workspaces
  DROP COLUMN IF EXISTS library_batch_item_id;

ALTER TABLE ai_usage
  DROP CONSTRAINT IF EXISTS ai_usage_library_batch_id_fkey;
DROP INDEX IF EXISTS ix_ai_usage_library_batch_id;
ALTER TABLE ai_usage
  DROP COLUMN IF EXISTS library_batch_id;

-- ---------------------------------------------------------------------------
-- ② 旧批次/发行/快照/目录/发布/审查表（按引用顺序删除）
-- ---------------------------------------------------------------------------
DROP TABLE IF EXISTS catalog_snapshot_entries CASCADE;
DROP TABLE IF EXISTS catalog_snapshots CASCADE;
DROP TABLE IF EXISTS catalog_entries CASCADE;
DROP TABLE IF EXISTS clay_publications CASCADE;
DROP TABLE IF EXISTS clay_library_releases CASCADE;
DROP TABLE IF EXISTS clay_library_batch_items CASCADE;
DROP TABLE IF EXISTS clay_library_batches CASCADE;
DROP TABLE IF EXISTS clay_library_targets CASCADE;
DROP TABLE IF EXISTS model_reviews CASCADE;

-- ---------------------------------------------------------------------------
-- ③ 系统库稳定业务键 `clay_models.library_key`（新模型库使用 `models.id` 全局不透明 id）
-- ---------------------------------------------------------------------------
DROP INDEX IF EXISTS uq_clay_models_system_library_key;
DROP INDEX IF EXISTS uq_clay_models_library_key;
ALTER TABLE clay_models
  DROP CONSTRAINT IF EXISTS clay_models_system_library_key_check;
ALTER TABLE clay_models
  DROP COLUMN IF EXISTS library_key;

-- ---------------------------------------------------------------------------
-- 迁移后对账（只读；执行后可重复运行）
-- ---------------------------------------------------------------------------
-- 期望：以下查询均返回 0 行。
-- SELECT table_name FROM information_schema.tables
--  WHERE table_schema = 'public'
--    AND table_name IN ('catalog_entries','catalog_snapshot_entries','catalog_snapshots',
--                       'clay_publications','clay_library_releases','clay_library_batch_items',
--                       'clay_library_batches','clay_library_targets','model_reviews');
-- SELECT column_name FROM information_schema.columns
--  WHERE table_schema = 'public'
--    AND ((table_name = 'clay_models' AND column_name = 'library_key')
--      OR (table_name = 'model_workspaces' AND column_name = 'library_batch_item_id')
--      OR (table_name = 'ai_usage' AND column_name = 'library_batch_id'));
