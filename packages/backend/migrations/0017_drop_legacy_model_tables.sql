-- 0017 删除旧 assembly 模型表并清理旧行（一次性硬切，cut；依赖 0016）。
--
-- 背景：0016 已把模型域替换为 Clay（clay_models/clay_model_revisions/clay_publications），
-- 并把 items/catalog_entries/catalog_snapshot_entries/model_reviews 的外键改指新域。
-- 本迁移删除旧表与残留行，保证旧 assembly 不再可读写。
--
-- 权威设计：docs/progress/ai-clay-codegen/implementation/02-data-and-api.md §3.2。
-- 幂等可重放：全部 DROP IF EXISTS；清理语句为条件删除。
-- 前置：执行前必须备份数据库与媒体（硬切无双向兼容；回退=恢复备份+上一镜像）。

-- ① 清理旧任务与引用行（0 模型数据；脏库/演练库安全）
DELETE FROM jobs WHERE type LIKE 'model.%';
DELETE FROM file_refs WHERE owner_type IN ('model_document', 'catalog_entry', 'base_shape');
-- 旧模型绑定解绑（历史物品回退链由系统占位模型承接；绑定恢复由业务侧重新选择）
UPDATE items SET model_id = NULL, model_revision = NULL WHERE model_id IS NOT NULL;

-- ② 删除旧 assembly 表（其外键已全部拆到新域；CASCADE 兜底未知依赖）
DROP TABLE IF EXISTS model_documents CASCADE;
DROP TABLE IF EXISTS base_shapes CASCADE;

-- ③ 旧索引/约束已随表删除；此处仅清理可能残留的旧枚举/默认值引用占位。
--    （jobs.type 新 CHECK 已在 0016 建立，旧 model.* 行已在 ① 清理）
