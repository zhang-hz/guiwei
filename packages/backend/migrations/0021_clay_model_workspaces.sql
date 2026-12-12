-- 0021 Clay 模型工作区、会话与工具产物（模型域拥有）。
--
-- 目的：Run 内尚未确认的 Source/IR、五视图身份、评价证据与预算账本必须可恢复；
-- 确认前的工作内容与长期 revision 分离。工作内容正文保存在 `runs.checkpoint`（检查点携带
-- 工作区快照），本表只保存工作状态、版本栅栏、内容身份与候选 revision 指针，供命令守卫、
-- 列表与恢复核验使用。`model_sessions`/`tool_artifacts` 已在 0007 建立（0009 补外键），
-- 本迁移不重复建表。
--
-- 权威设计：docs/architecture/implementation/model-harness.md §2/§3/§6/§7、
-- docs/architecture/implementation/data-and-api.md §4.6、§7。
--
-- 不变量：
-- - `model_workspaces.run_id` 唯一：一个生产 Run 至多一个工作区；
-- - 同一物品至多一个活动工作区（`item_id` 部分唯一索引）；工作区在确认/终止后同事务删除；
-- - `workspace_version` 与 `runs.checkpoint.workspace.workspaceVersion` 同源，命令版本栅栏比较该值；
-- - `source_hash`/`ir_hash` 是命令与恢复的身份栅栏，不使用日志或时间戳推断内容身份；
-- - `revision` 只在 drafting 写入候选 revision 后回填，确认事务只绑定该精确 revision。
--
-- v1 数据边界（单向硬切）：运行面只接受 Clay Scene IR v2。本迁移删除所有 IR v1 的
-- `clay_model_revisions` 及其目录条目/发布台账/审查证据，并把绑定这些 revision 的物品解绑；
-- 删除后没有 revision 的模型行一并删除。v1 内容不迁移、不转换、不保留只读回退。
-- 21 canonical 与 3 系统模型 + 3 包装变体由 Clay Library 的 `seed-system.sql` 注入
-- （`node scripts/clay/seed-system.mjs` 生成，幂等）；本迁移不内嵌内容库，避免内容身份与
-- 版本向量在迁移文件中出现第二份来源。空库迁移后 canonical 注入由数据库集成测试验收。
--
-- 回滚：应用回滚只切旧镜像/站点；schema 不随应用回滚。若必须移除本迁移新增能力，
-- 可 `DROP TABLE IF EXISTS tool_artifacts, model_sessions, model_workspaces;`（丢失未确认工作内容，
-- 不影响已确认 revision/绑定/发布）；v1 删除不可逆，需从备份恢复数据库。

-- ---------------------------------------------------------------------------
-- ① 工作内容区（Source/IR 正文在 runs.checkpoint；本表为状态与身份栅栏）
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS model_workspaces (
  id uuid PRIMARY KEY,
  family_id uuid NOT NULL REFERENCES families(id) ON DELETE CASCADE,
  run_id uuid NOT NULL UNIQUE REFERENCES runs(id) ON DELETE CASCADE,
  item_id uuid NULL REFERENCES items(id) ON DELETE CASCADE,
  model_id uuid NULL REFERENCES clay_models(id) ON DELETE SET NULL,
  source_artifact_id uuid NULL,
  ir_artifact_id uuid NULL,
  target_snapshot jsonb NOT NULL,
  status text NOT NULL
    CHECK (status IN ('generating', 'checking', 'ready_for_confirmation', 'needs_revision', 'check_incomplete')),
  source_hash bytea NULL,
  ir_hash bytea NULL,
  revision int NULL CHECK (revision IS NULL OR revision >= 1),
  score numeric(4,3) NULL CHECK (score IS NULL OR (score >= 0 AND score <= 1)),
  stop_reason text NULL,
  workspace_version int NOT NULL DEFAULT 0 CHECK (workspace_version >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- 同一物品最多一个活动工作区（确认/终止后删除，索引自然释放）。
CREATE UNIQUE INDEX IF NOT EXISTS uq_model_workspaces_active_item
  ON model_workspaces (item_id) WHERE item_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS ix_model_workspaces_family_status
  ON model_workspaces (family_id, status, updated_at DESC);
CREATE INDEX IF NOT EXISTS ix_model_workspaces_model
  ON model_workspaces (model_id) WHERE model_id IS NOT NULL;

-- ② 模型会话与工具产物（0007 已建表、0009 已加外键与索引）
--    `model_sessions` / `tool_artifacts` 的结构与设计一致，无需重建；工作区正文只在
--    `runs.checkpoint`，工具大结果仍按 0007 契约转存，不在本迁移复制第二套结构。

-- ② 审查证据补充规则版本（确认事务写 `model_reviews.rule_version`；0007 建表时没有该列）。
ALTER TABLE model_reviews
  ADD COLUMN IF NOT EXISTS rule_version text NOT NULL DEFAULT 'clay-rubric/2';

-- ---------------------------------------------------------------------------
-- ④ v1 内容删除（顺序受外键约束；单向、不可逆）
-- ---------------------------------------------------------------------------

-- 绑定 v1 revision 的物品先解绑（物品业务数据保留）。
UPDATE items
   SET model_id = NULL,
       model_revision = NULL,
       model_override = '{}'::jsonb,
       updated_at = now()
 WHERE (model_id, model_revision) IN (
   SELECT model_id, revision
     FROM clay_model_revisions
    WHERE clay_ir_version <> 2 OR (ir->>'version') IS DISTINCT FROM '2'
 );

-- 目录快照条目/发布台账/审查证据引用 v1 内容时先删除。
DELETE FROM catalog_snapshot_entries
 WHERE (model_id, model_revision) IN (
   SELECT model_id, revision
     FROM clay_model_revisions
    WHERE clay_ir_version <> 2 OR (ir->>'version') IS DISTINCT FROM '2'
 );

DELETE FROM clay_publications
 WHERE (model_id, revision) IN (
   SELECT model_id, revision
     FROM clay_model_revisions
    WHERE clay_ir_version <> 2 OR (ir->>'version') IS DISTINCT FROM '2'
 );

DELETE FROM model_reviews
 WHERE (model_id, revision) IN (
   SELECT model_id, revision
     FROM clay_model_revisions
    WHERE clay_ir_version <> 2 OR (ir->>'version') IS DISTINCT FROM '2'
 );

-- 目录条目本身引用 v1 revision（非空外键），整条删除；确认/发布历史随 v1 内容一起失效。
DELETE FROM catalog_entries
 WHERE (model_id, model_revision) IN (
   SELECT model_id, revision
     FROM clay_model_revisions
    WHERE clay_ir_version <> 2 OR (ir->>'version') IS DISTINCT FROM '2'
 );

DELETE FROM clay_model_revisions
 WHERE clay_ir_version <> 2 OR (ir->>'version') IS DISTINCT FROM '2';

-- 所有 revision 均为 v1（或本来无内容）的模型行删除；IR v2 模型不受影响。
DELETE FROM clay_models
 WHERE NOT EXISTS (
   SELECT 1 FROM clay_model_revisions r WHERE r.model_id = clay_models.id
 );
