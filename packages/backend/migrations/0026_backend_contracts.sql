-- 0026 后端契约与迁移（模型生命周期 / 账号治理 / 扫码用户码 / 导入上传 / 运维只读）。
--
-- 目的（全部 expand/additive，旧应用镜像忽略新列/新表即可启动）：
-- 1. 模型生命周期：`catalog_entries` 增加下架/归档执行者与时间，使「下架（撤回家庭目录）」
--    与「归档（只读、从列表隐藏）」成为可恢复、可审计的状态迁移；`clay_models.deleted_at`
--    已有的软删语义补上目录条目的安全边界（删除要求无绑定物品，由服务层校验）。
-- 2. Run 收尾：`runs` 记录取消执行者与原因，供「放弃生成」在任务历史/审计中区分
--    用户主动放弃与系统取消（`cancel` 命令本身沿用既有状态机）。
-- 3. 账号治理：`users` 记录状态变更时间/操作者/原因；停用/启用与登录拦截据此写审计。
-- 4. 扫码用户码兜底：`auth_pair_requests.user_code` 补待批准部分索引，支持手机端
--    「相机被拒 → 输入用户码」的查找（票据仍一次性、5 分钟 TTL、Passkey UV 批准）。
-- 5. 管理台导入上传：`files.kind='import_csv'`、`file_refs.owner_type='import_upload'`
--    与 `admin_import_uploads` 会话表，承载 CSV 上传的状态/大小/哈希/取消，替代
--    「由运维预置 fileId」的不可完成路径。`owner_type` 词表保持 0016 的模型/媒体域取值
--    （`clay_model*`、`clay_publication` 等，模型资产登记依赖）并追加 `import_upload`，
--    既有行以 `NOT VALID` + `VALIDATE` 兼容升级。
-- 6. 任务重试链：`jobs.retry_of_job_id` 记录「基于原请求重试」的来源任务。
-- 7. 审计实体筛选：`audit_logs (family_id, entity_type, entity_id, created_at)` 索引。
--
-- 回滚：只新增列/表/索引与放宽 CHECK；旧镜像忽略新列即可启动。若必须移除本迁移新增能力，
-- 可 `DROP TABLE IF EXISTS admin_import_uploads;` 并逐条 `DROP INDEX`、恢复收紧 CHECK；
-- 已写入的审计/生命周期时间不删除（安全证据）。
--
-- 权威设计：docs/architecture/backend/media-and-models.md §模型生命周期、
-- docs/architecture/backend/auth-and-security.md §5/§6。

-- ---------------------------------------------------------------------------
-- ① 模型生命周期：目录条目的下架/归档元数据
-- ---------------------------------------------------------------------------
ALTER TABLE catalog_entries
  ADD COLUMN IF NOT EXISTS withdrawn_at timestamptz NULL,
  ADD COLUMN IF NOT EXISTS withdrawn_by uuid NULL REFERENCES users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS archived_at timestamptz NULL,
  ADD COLUMN IF NOT EXISTS archived_by uuid NULL REFERENCES users(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS ix_catalog_entries_withdrawn_by ON catalog_entries (withdrawn_by);
CREATE INDEX IF NOT EXISTS ix_catalog_entries_archived_by ON catalog_entries (archived_by);
-- 家庭目录按生命周期筛选（家庭模型列表默认排除已删除/已归档）。
CREATE INDEX IF NOT EXISTS ix_catalog_entries_family_lifecycle
  ON catalog_entries (family_id, status, updated_at DESC)
  WHERE deleted_at IS NULL;

-- ---------------------------------------------------------------------------
-- ② Run 放弃：取消执行者与原因（状态机不变，仅补审计字段）
-- ---------------------------------------------------------------------------
ALTER TABLE runs
  ADD COLUMN IF NOT EXISTS canceled_by uuid NULL REFERENCES users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS canceled_reason text NULL
    CHECK (canceled_reason IS NULL OR char_length(canceled_reason) <= 200);

CREATE INDEX IF NOT EXISTS ix_runs_canceled_by ON runs (canceled_by);

-- ---------------------------------------------------------------------------
-- ③ 账号治理：停用/启用状态变更元数据
-- ---------------------------------------------------------------------------
ALTER TABLE users
  ADD COLUMN IF NOT EXISTS status_changed_at timestamptz NULL,
  ADD COLUMN IF NOT EXISTS status_changed_by uuid NULL REFERENCES users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS status_reason text NULL
    CHECK (status_reason IS NULL OR char_length(status_reason) <= 200);

CREATE INDEX IF NOT EXISTS ix_users_status_changed_by ON users (status_changed_by);

-- ---------------------------------------------------------------------------
-- ④ 扫码用户码兜底：待批准票据按用户码查找
-- ---------------------------------------------------------------------------
-- 用户码只在 pending 票据内要求唯一（生成时避让），过期/已处理票据不参与查找，
-- 因此使用部分索引而不是全局唯一约束。
CREATE INDEX IF NOT EXISTS ix_auth_pair_requests_pending_user_code
  ON auth_pair_requests (user_code, expires_at)
  WHERE status = 'pending';

-- ---------------------------------------------------------------------------
-- ⑤ 管理台 CSV 导入上传：文件用途/引用方与会话表
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  legacy_constraint text;
BEGIN
  -- files.kind 历史 CHECK 由 0007 内联创建（自动命名 files_kind_check）；放宽并改名以便追溯。
  SELECT conname INTO legacy_constraint
    FROM pg_constraint
   WHERE conrelid = 'files'::regclass
     AND contype = 'c'
     AND conname <> 'ck_files_kind'
     AND pg_get_constraintdef(oid) LIKE '%item_photo_display%';
  IF legacy_constraint IS NOT NULL THEN
    EXECUTE format('ALTER TABLE files DROP CONSTRAINT %I', legacy_constraint);
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conrelid = 'files'::regclass AND conname = 'ck_files_kind'
  ) THEN
    ALTER TABLE files
      ADD CONSTRAINT ck_files_kind
      CHECK (kind IN (
        'item_photo', 'item_photo_display', 'item_photo_thumb', 'cabinet_photo',
        'room_cover', 'avatar', 'reference_source', 'model_thumb', 'model_preview',
        'export_archive', 'import_csv'
      ));
  END IF;
END $$;

DO $$
DECLARE
  legacy_constraint text;
BEGIN
  -- file_refs.owner_type 历史 CHECK 由 0007 内联创建（自动命名 file_refs_owner_type_check），
  -- 0016 重建后沿用同名；统一改名并锁定与 0016 + 导入上传一致的新词表，便于追溯与生成字典引用。
  FOR legacy_constraint IN
    SELECT conname
      FROM pg_constraint
     WHERE conrelid = 'file_refs'::regclass
       AND contype = 'c'
       AND conname <> 'ck_file_refs_owner_type'
       AND pg_get_constraintdef(oid) LIKE '%owner_type%'
  LOOP
    EXECUTE format('ALTER TABLE file_refs DROP CONSTRAINT %I', legacy_constraint);
  END LOOP;
  ALTER TABLE file_refs DROP CONSTRAINT IF EXISTS ck_file_refs_owner_type;
  -- 词表 = 0016 模型/媒体域词表 + 导入上传：模型资产以 `clay_model_revision` 登记（存量 306 行为该类），
  -- 导入上传以 `import_upload` 登记，使媒体 GC 能识别「仍被导入会话引用」的文件。
  -- 先 NOT VALID 避免全表校验持锁，再 VALIDATE 证明存量行合法：升级库的存量行必然满足旧 0016 约束，
  -- 因此不会因历史数据失败；空库与升级库走同一路径。
  ALTER TABLE file_refs
    ADD CONSTRAINT ck_file_refs_owner_type
    CHECK (owner_type IN (
      'item', 'item_photo', 'cabinet', 'room', 'clay_model', 'clay_model_revision',
      'clay_publication', 'model_review', 'export_job', 'user_avatar', 'import_upload'
    ))
    NOT VALID;
  ALTER TABLE file_refs VALIDATE CONSTRAINT ck_file_refs_owner_type;
END $$;

-- 导入上传会话：声明 → 字节流写入 → 校验完成（sha256/大小）→ 预览/应用消费 → 取消/过期。
-- `file_id` 在写入完成后回填；`sha256` 只在完成时记录（声明值仅用于服务端核对，不构成信任）。
CREATE TABLE IF NOT EXISTS admin_import_uploads (
  id uuid PRIMARY KEY,
  family_id uuid NOT NULL REFERENCES families(id) ON DELETE CASCADE,
  created_by uuid NULL REFERENCES users(id) ON DELETE SET NULL,
  file_id uuid NULL REFERENCES files(id) ON DELETE SET NULL,
  original_name text NOT NULL CHECK (char_length(original_name) BETWEEN 1 AND 255),
  mime text NOT NULL DEFAULT 'text/csv' CHECK (mime IN ('text/csv')),
  declared_size_bytes bigint NOT NULL CHECK (declared_size_bytes > 0),
  size_bytes bigint NULL CHECK (size_bytes IS NULL OR size_bytes > 0),
  sha256 bytea NULL,
  status text NOT NULL DEFAULT 'open'
    CHECK (status IN ('open', 'completed', 'consumed', 'aborted', 'expired')),
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz NULL,
  consumed_at timestamptz NULL,
  aborted_at timestamptz NULL,
  CHECK (status <> 'completed' OR (file_id IS NOT NULL AND sha256 IS NOT NULL AND size_bytes IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS ix_admin_import_uploads_family_status
  ON admin_import_uploads (family_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS ix_admin_import_uploads_created_by ON admin_import_uploads (created_by);
CREATE INDEX IF NOT EXISTS ix_admin_import_uploads_file_id ON admin_import_uploads (file_id);
CREATE INDEX IF NOT EXISTS ix_admin_import_uploads_open_expiry
  ON admin_import_uploads (expires_at) WHERE status = 'open';

-- ---------------------------------------------------------------------------
-- ⑥ 任务重试链：基于原请求重试时记录来源任务
-- ---------------------------------------------------------------------------
ALTER TABLE jobs
  ADD COLUMN IF NOT EXISTS retry_of_job_id uuid NULL REFERENCES jobs(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS ix_jobs_retry_of_job_id ON jobs (retry_of_job_id);

-- ---------------------------------------------------------------------------
-- ⑦ 审计实体筛选：按实体类型/实体 id 追查（管理台审计页与问题定位）
-- ---------------------------------------------------------------------------
CREATE INDEX IF NOT EXISTS ix_audit_logs_family_entity
  ON audit_logs (family_id, entity_type, created_at DESC)
  WHERE entity_type IS NOT NULL;
CREATE INDEX IF NOT EXISTS ix_audit_logs_entity
  ON audit_logs (entity_type, entity_id, created_at DESC)
  WHERE entity_type IS NOT NULL;
