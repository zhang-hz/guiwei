-- 0019 Clay 域外键索引补齐（0016 重建表与 0018 渲染租约表的 23 个外键首列缺口）。
--
-- 背景：PostgreSQL 不会自动为外键列建索引；父表 DELETE/UPDATE 的 FK 检查与按外键过滤的
-- 清理/统计查询会退化为全表扫描。0016 重建 catalog_entries/catalog_snapshot_entries/
-- model_reviews 并新增 clay_models/clay_model_revisions/clay_publications，0018 新增
-- clay_render_clients/clay_render_tasks；这些表的外键首列缺少索引。
--
-- 设计（与 0015 口径一致）：
-- - 单列外键建单列 btree；复合外键按外键列顺序建复合 btree（前缀可服务首列查询）；
-- - 只对「外键首列无任何有效索引」的缺口建索引，已有等价首列索引的列（如
--   clay_model_revisions.model_id 由主键/既有索引覆盖）不重复创建；
-- - 全部 `CREATE INDEX IF NOT EXISTS`，只加索引，不改表结构/数据/业务逻辑，可重复执行。
--
-- 前向迁移：已有库由部署阶段的迁移包按版本顺序应用；本迁移在运行器事务内串行建索引，
-- 当前数据规模下锁表时间可接受。数据量显著增长后如需并发建索引，需先扩展运行器的非事务
-- 迁移模式再单独拆分，不把 `CREATE INDEX CONCURRENTLY` 混入本文件。
-- 回滚：逐条 `DROP INDEX IF EXISTS <name>;`（见文件末尾注释；无数据变更，可安全回退）。

-- catalog_entries（0016 重建）
CREATE INDEX IF NOT EXISTS ix_catalog_entries_preview_confirmed_by
  ON catalog_entries (preview_confirmed_by);
CREATE INDEX IF NOT EXISTS ix_catalog_entries_published_by
  ON catalog_entries (published_by);
CREATE INDEX IF NOT EXISTS ix_catalog_entries_publication_id
  ON catalog_entries (publication_id);

-- catalog_snapshot_entries（0016 重建）
CREATE INDEX IF NOT EXISTS ix_catalog_snapshot_entries_catalog_entry_id
  ON catalog_snapshot_entries (catalog_entry_id);

-- clay_model_revisions（0016 新增；model_id 已由主键与既有索引覆盖）
CREATE INDEX IF NOT EXISTS ix_clay_model_revisions_created_by
  ON clay_model_revisions (created_by);
CREATE INDEX IF NOT EXISTS ix_clay_model_revisions_run_id
  ON clay_model_revisions (run_id);
CREATE INDEX IF NOT EXISTS ix_clay_model_revisions_thumb_file_id
  ON clay_model_revisions (thumb_file_id);

-- clay_models（0016 新增；family_id 已由部分唯一索引覆盖）
CREATE INDEX IF NOT EXISTS ix_clay_models_cover_file_id
  ON clay_models (cover_file_id);
CREATE INDEX IF NOT EXISTS ix_clay_models_created_by
  ON clay_models (created_by);
CREATE INDEX IF NOT EXISTS ix_clay_models_packaging_of
  ON clay_models (packaging_of);
CREATE INDEX IF NOT EXISTS ix_clay_models_updated_by
  ON clay_models (updated_by);

-- clay_publications（0016 新增；entry_id/model_id/family_id 已由既有索引覆盖）
CREATE INDEX IF NOT EXISTS ix_clay_publications_approved_by
  ON clay_publications (approved_by);
CREATE INDEX IF NOT EXISTS ix_clay_publications_published_by
  ON clay_publications (published_by);
CREATE INDEX IF NOT EXISTS ix_clay_publications_snapshot_id
  ON clay_publications (snapshot_id);
CREATE INDEX IF NOT EXISTS ix_clay_publications_superseded_by
  ON clay_publications (superseded_by);

-- clay_render_clients（0018 新增；family_id 已由在线租约索引覆盖）
CREATE INDEX IF NOT EXISTS ix_clay_render_clients_user_id
  ON clay_render_clients (user_id);

-- clay_render_tasks（0018 新增；family_id 已由活跃任务唯一索引覆盖）
CREATE INDEX IF NOT EXISTS ix_clay_render_tasks_user_id
  ON clay_render_tasks (user_id);
CREATE INDEX IF NOT EXISTS ix_clay_render_tasks_model_id
  ON clay_render_tasks (model_id);
CREATE INDEX IF NOT EXISTS ix_clay_render_tasks_model_id_revision
  ON clay_render_tasks (model_id, revision);
CREATE INDEX IF NOT EXISTS ix_clay_render_tasks_claimed_by
  ON clay_render_tasks (claimed_by);
CREATE INDEX IF NOT EXISTS ix_clay_render_tasks_fallback_job_id
  ON clay_render_tasks (fallback_job_id);

-- model_reviews（0016 重建；family_id/model_id 已由既有索引覆盖）
CREATE INDEX IF NOT EXISTS ix_model_reviews_reviewer_user_id
  ON model_reviews (reviewer_user_id);
CREATE INDEX IF NOT EXISTS ix_model_reviews_run_id
  ON model_reviews (run_id);

-- 回滚（按需逐条执行；本迁移无数据变更）：
-- DROP INDEX IF EXISTS ix_catalog_entries_preview_confirmed_by;
-- DROP INDEX IF EXISTS ix_catalog_entries_published_by;
-- DROP INDEX IF EXISTS ix_catalog_entries_publication_id;
-- DROP INDEX IF EXISTS ix_catalog_snapshot_entries_catalog_entry_id;
-- DROP INDEX IF EXISTS ix_clay_model_revisions_created_by;
-- DROP INDEX IF EXISTS ix_clay_model_revisions_run_id;
-- DROP INDEX IF EXISTS ix_clay_model_revisions_thumb_file_id;
-- DROP INDEX IF EXISTS ix_clay_models_cover_file_id;
-- DROP INDEX IF EXISTS ix_clay_models_created_by;
-- DROP INDEX IF EXISTS ix_clay_models_packaging_of;
-- DROP INDEX IF EXISTS ix_clay_models_updated_by;
-- DROP INDEX IF EXISTS ix_clay_publications_approved_by;
-- DROP INDEX IF EXISTS ix_clay_publications_published_by;
-- DROP INDEX IF EXISTS ix_clay_publications_snapshot_id;
-- DROP INDEX IF EXISTS ix_clay_publications_superseded_by;
-- DROP INDEX IF EXISTS ix_clay_render_clients_user_id;
-- DROP INDEX IF EXISTS ix_clay_render_tasks_user_id;
-- DROP INDEX IF EXISTS ix_clay_render_tasks_model_id;
-- DROP INDEX IF EXISTS ix_clay_render_tasks_model_id_revision;
-- DROP INDEX IF EXISTS ix_clay_render_tasks_claimed_by;
-- DROP INDEX IF EXISTS ix_clay_render_tasks_fallback_job_id;
-- DROP INDEX IF EXISTS ix_model_reviews_reviewer_user_id;
-- DROP INDEX IF EXISTS ix_model_reviews_run_id;
