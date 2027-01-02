-- 0049 展示类上传图片的 WebP 迁移记录与派生保护。
--
-- 目的：
-- - 新上传的用户图片统一存为 WebP（q≈0.82、长边 ≤2560），上传会话记录最终内容摘要，
--   使服务端规范化后仍能幂等重试 `complete`；
-- - 历史展示类原图（item_photo / cabinet_photo / room_cover / avatar）一次性迁移时，
--   每条旧→新映射写入 `media_file_migrations`，旧文件保留且旧 URL 持续可读，
--   迁移记录同时作为媒体引用对账/GC 的永久保留依据；
-- - 派生图（`files.meta.derivatives`）按源文件存活受保护，避免对账把仍在使用的
--   display/thumb 文件软删。
--
-- 范围与边界：
-- - 只新增一张表、一列（`upload_sessions.final_sha256`）与支撑索引；
-- - 不修改既有 `files`/`file_refs` 行，不改 `file_refs.owner_type` 词表；
-- - `media_file_migrations.new_file_id` 故意不建外键：新文件可能被用户后续删除并由 GC
--   物理回收，历史映射仍须保留（新摘要 `new_sha256` 可继续核验）；
-- - `old_file_id` 外键 `ON DELETE CASCADE` 仅用于家庭注销等整体级联删除；正常 GC/对账
--   由应用层引用保护阻止旧文件被软删，不会触发该级联。
--
-- 迁移记录状态：
-- - applied：旧引用已全部迁到新文件，旧文件永久保留；
-- - failed：转换/迁移失败，旧引用保持不变，后续 `ops media-webp-migrate --apply` 可重试；
-- - skipped：运行期确认无需迁移（例如补齐尺寸后发现已是合规 WebP）。
--
-- 幂等与回滚：
-- - 建表/加列/索引均可重复执行；
-- - 应用回滚不改变 schema；保留的旧文件与映射记录可继续被读取。
--
-- 权威文档：docs/architecture/backend/media-and-models.md §5/§7；
-- docs/architecture/implementation/data-and-api.md §4.6、§6.8；docs/architecture/implementation/host-ops.md。

CREATE TABLE IF NOT EXISTS media_file_migrations (
  old_file_id uuid PRIMARY KEY REFERENCES files(id) ON DELETE CASCADE,
  family_id uuid NOT NULL,
  kind text NOT NULL,
  status text NOT NULL CHECK (status IN ('applied', 'failed', 'skipped')),
  reason text NULL,
  new_file_id uuid NULL,
  old_sha256 bytea NOT NULL,
  old_mime text NOT NULL,
  old_size_bytes bigint NOT NULL CHECK (old_size_bytes > 0),
  old_width integer NULL,
  old_height integer NULL,
  new_sha256 bytea NULL,
  new_mime text NULL,
  new_size_bytes bigint NULL CHECK (new_size_bytes IS NULL OR new_size_bytes > 0),
  new_width integer NULL,
  new_height integer NULL,
  new_storage_key text NULL,
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  last_error text NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  applied_at timestamptz NULL,
  CHECK (
    status <> 'applied'
    OR (new_file_id IS NOT NULL AND new_sha256 IS NOT NULL AND applied_at IS NOT NULL)
  ),
  CHECK (status <> 'skipped' OR reason IS NOT NULL),
  CHECK (status <> 'failed' OR reason IS NOT NULL)
);

CREATE INDEX IF NOT EXISTS ix_media_file_migrations_status
  ON media_file_migrations (status, updated_at);
CREATE INDEX IF NOT EXISTS ix_media_file_migrations_family
  ON media_file_migrations (family_id, status);
CREATE INDEX IF NOT EXISTS ix_media_file_migrations_new_file
  ON media_file_migrations (new_file_id) WHERE new_file_id IS NOT NULL;

-- 上传完成事务记录最终内容摘要：服务端把 JPEG/PNG/AVIF 或超长边 WebP 规范化为 WebP 后，
-- `complete` 重试仍能按最终摘要找回同一文件（旧会话该列为 NULL，回落按请求摘要查找）。
ALTER TABLE upload_sessions
  ADD COLUMN IF NOT EXISTS final_sha256 bytea NULL;

-- 引用保护查询按 JSONB 派生指针与 sourceFileId 反查源文件；表达式索引避免对账扫描全部 files。
CREATE INDEX IF NOT EXISTS ix_files_meta_source_file_id
  ON files ((meta->>'sourceFileId'));
CREATE INDEX IF NOT EXISTS ix_files_derivatives_display
  ON files ((meta->'derivatives'->>'displayFileId'));
CREATE INDEX IF NOT EXISTS ix_files_derivatives_thumb
  ON files ((meta->'derivatives'->>'thumbFileId'));
