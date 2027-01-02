-- 0048 清空标签打印历史（破坏性一次性数据迁移）。
--
-- 目的：标签系统升级到唯一 60×40 与 v5-Q 二维码后，不保留升级前的打印记录与旧模板快照；
-- 清空 label_prints 全部既有行。打印记录功能、表结构与 API 全部保留，升级后的新记录只按当前
-- 60×40 模板 schema 写入与读取。
--
-- 范围与边界：
-- - 只执行 DELETE FROM label_prints；不删除/更新 codes、code_bindings、label_templates、
--   code_namespaces 或其它表，不改任何列、约束、索引与触发器；
-- - 不删除历史迁移文件；0047 的 60×40 模板迁移保持有效；
-- - 所有家庭的打印记录一并清空（升级口径，不按家庭筛选）；
-- - 记录清空后「内容有更新」「已贴好」等派生状态从零开始，只有升级后新写入的记录参与展示。
--
-- 幂等与回滚：
-- - 重复执行 DELETE 删除 0 行；迁移记录保证运行器只执行一次；
-- - 本迁移为不可逆数据删除：应用回滚不会恢复旧打印记录，只能从升级前备份恢复数据库；
-- - 不属于前向兼容迁移，未登记 `OPS_ROLLBACK_FORWARD_COMPATIBLE_MIGRATIONS`；
--   `ops rollback` 兼容门禁会拒绝回滚（`infra/prod/scripts/_rollback_compat.sh`），
--   需要退回时按前滚修复或数据库恢复流程处理。
--
-- 权威文档：docs/architecture/implementation/data-and-api.md §4.9、§7.19；
-- docs/design/pages/labels-center.md。

DELETE FROM label_prints;

-- ---------------------------------------------------------------------------
-- 迁移后对账（只读；执行后可重复运行）
-- ---------------------------------------------------------------------------
-- 期望：label_prints 行数为 0；codes/code_bindings/label_templates 不受本迁移影响。
-- SELECT count(*) AS label_prints_count FROM label_prints;
