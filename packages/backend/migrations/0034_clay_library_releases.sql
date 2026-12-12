-- 0034 系统模型库 Release 台账：Library Release artifact 导入/发布记录（系统库 P4）。
--
-- 目的：跨环境/版本导入的 Library Release artifact 需要一个只增的登记表，提供 releaseVersion
-- 幂等、摘要校验、快照绑定与审计证据。导出不写该表（artifact 由文件系统/OSS 承载），导入成功
-- 后写一行 `status='published'` 并绑定本次生成的系统快照。
--
-- 语义与边界：
-- - `release_version` 全局唯一：同一 releaseVersion 只允许导入一次；摘要不同按冲突拒绝（fail-closed）。
-- - `artifact_sha256` 是导出端 SHA256SUMS 内容的摘要；`source_library_version` 是来源快照版本。
-- - `snapshot_id` 指向导入后由 P2 批量发布生成的系统快照；快照删除时 SET NULL（台账保留）。
-- - `evidence` 只放脱敏摘要（formatVersion/manifestHash/modelCount/entryCount/operator），不放路径/密钥。
--
-- 幂等：CREATE TABLE/INDEX IF NOT EXISTS；无数据回填。
-- 回滚：应用回滚不随 schema 回退；删除台账不影响已导入模型/快照。
--
-- 权威设计：docs/progress/system-library-architecture-proposal.md §9、
-- docs/progress/system-library-implementation-plan.md §4（P4）。

CREATE TABLE IF NOT EXISTS clay_library_releases (
  id uuid PRIMARY KEY,
  release_version text NOT NULL UNIQUE,
  artifact_sha256 bytea NOT NULL,
  source_library_version text NULL,
  snapshot_id uuid NULL REFERENCES catalog_snapshots(id) ON DELETE SET NULL,
  status text NOT NULL
    CHECK (status IN ('imported', 'published', 'failed')),
  model_count integer NOT NULL DEFAULT 0 CHECK (model_count >= 0),
  entry_count integer NOT NULL DEFAULT 0 CHECK (entry_count >= 0),
  evidence jsonb NOT NULL DEFAULT '{}'::jsonb,
  imported_by uuid NULL REFERENCES users(id) ON DELETE SET NULL,
  imported_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS ix_clay_library_releases_imported
  ON clay_library_releases (imported_at DESC, id);
CREATE INDEX IF NOT EXISTS ix_clay_library_releases_snapshot
  ON clay_library_releases (snapshot_id) WHERE snapshot_id IS NOT NULL;
-- FK 支撑索引：imported_by → users(id)
CREATE INDEX IF NOT EXISTS ix_clay_library_releases_imported_by
  ON clay_library_releases (imported_by) WHERE imported_by IS NOT NULL;
