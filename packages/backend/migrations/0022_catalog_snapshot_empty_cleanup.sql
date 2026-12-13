-- 0022 回收没有内容的系统目录快照（Clay 系统内容注入前的数据修复）。
--
-- 背景：系统内容库由 `seed-system.sql` 以固定版本号（系统快照 v1）注入。v1 内容删除后，
-- `catalog_snapshots` 行可能保留而没有成员行，但仍占用
-- `uq_catalog_snapshots_version (scope, family_id, version)`，使幂等的系统 seed 在非空库
-- 命中唯一冲突并整体回滚。空快照没有任何可发布内容，删除它只释放版本号，不改变可发现的
-- 模型集合。
--
-- 边界（宁可保留，不误删）：
-- - 只处理 `scope='system'`（`family_id IS NULL`）的快照；family 快照不在此迁移范围；
-- - 有 `catalog_snapshot_entries` 成员的快照一律保留；
-- - 被 `clay_publications.snapshot_id` 引用的快照一律保留（发布台账引用不可静默置空）；
-- - 不修改 `entry_count`，也不推断陈旧计数；被删除的行本身没有任何内容行。
--
-- 幂等：迁移运行器保证只执行一次；语句本身重复执行也是 no-op。
-- 不变量：删除后系统 scope 只保留有成员或有发布引用的快照；seed 可安全重复执行。
--
-- 权威设计：docs/architecture/implementation/data-and-api.md §4.5（快照表与唯一约束）。
-- 执行背景：docs/progress/model-generator-v2.md §13。

DELETE FROM catalog_snapshots AS snapshot
 WHERE snapshot.scope = 'system'
   AND snapshot.family_id IS NULL
   AND NOT EXISTS (
     SELECT 1
       FROM catalog_snapshot_entries AS member
      WHERE member.snapshot_id = snapshot.id
   )
   AND NOT EXISTS (
     SELECT 1
       FROM clay_publications AS publication
      WHERE publication.snapshot_id = snapshot.id
   );
