-- repair_file_refs_orphans.sql — `ops db-repair --target file-refs` 执行面：清理悬空文件引用。
--
-- 职责：删除 `file_refs` 中**归属行已不存在**的悬空引用（与 reconcile `01_references.sql`
-- 的 `file_refs.*_orphan` 检查一一对应）。删除引用不删除文件本体：媒体 GC（`media-expired`/
-- `media-references`）随后按无引用规则回收对象，避免直接删文件造成不可逆丢失。
--
-- 边界：只删 `file_refs` 明细行，不改文件/媒体对象、不改业务实体；不处理 `fk.not_validated`
-- （外键重建属于迁移/人工决策）；不判断维护态（由 `ops db-repair` 强制）。
--
-- 执行约定：
-- - 调用方设置 GUC `guiwei.repair_apply`（true 才删；缺省 false=只读预检）与
--   `guiwei.repair_source`（审计来源，缺省 manual_repair）；
-- - 结果返回 `check|pending|deleted`：pending=该 check 当前悬空数（预检真值），deleted=本次删除数
--   （dry-run 恒为 0；apply 与 pending 同快照相等）；
-- - apply 时写一条 `audit_logs(action='ops.data_repair')`（摘要只含检查名/数量/来源，不含密钥）。
--
-- 关键不变量：
-- - 幂等：只删除仍悬空的引用，复跑 0 行；
-- - 与 01_references.sql 同口径：新增 owner_type 时两处同步维护，避免“对账能报、修复不修”；
-- - 0037 起 `file_refs.owner_revision` 为 text（revision 内容摘要口径），旧备份仍可能为 int；
--   旧词表按 `::text` 双端比较兼容两种列类型；
-- - 0039 删除旧目录/发布/审查表后，`clay_publication`/`model_review` 两类 owner_type
--   的残留引用无归属行，一律按“已移除”删除（与 01_references.sql 同口径；`catalog_entry`
--   自 0016 起已不在 owner_type 词表内，无分支）；
-- - 0037 新增 owner_type `model_revision`（revision 资产）与 `model_release_staging`（导入暂存）：
--   前者要求 `(owner_id, owner_revision)` 指向存在的 `model_revisions` 行，后者要求
--   owner_revision 指向仍存在的 committed 文件；旧备份无模型库新表时按“不悬空”跳过，不误删引用；
-- - `admin_import_uploads` 由迁移 0026 引入：更早 schema 无该表时该检查按 0 处理（不伪造违规）。
--
-- 权威：`docs/architecture/backend/database-invariants.md` I1；`production-runbook.md` §6.1。

WITH apply_flag AS (
  SELECT COALESCE(current_setting('guiwei.repair_apply', true), 'false')::boolean AS do_apply
),
-- file_refs 无代理主键（复合唯一），用 ctid 定位行；同一语句快照内稳定，避免依赖易变 id。
orphans AS (
  SELECT r.ctid AS row_id,
         CASE
           WHEN r.owner_type = 'item'
             AND NOT EXISTS (SELECT 1 FROM items t WHERE t.id = r.owner_id)
             THEN 'file_refs.item_orphan'
           WHEN r.owner_type = 'item_photo'
             AND NOT EXISTS (SELECT 1 FROM item_photos t WHERE t.id = r.owner_id)
             THEN 'file_refs.item_photo_orphan'
           WHEN r.owner_type = 'cabinet'
             AND NOT EXISTS (SELECT 1 FROM cabinets t WHERE t.id = r.owner_id)
             THEN 'file_refs.cabinet_orphan'
           WHEN r.owner_type = 'room'
             AND NOT EXISTS (SELECT 1 FROM rooms t WHERE t.id = r.owner_id)
             THEN 'file_refs.room_orphan'
           WHEN r.owner_type = 'model_document'
             THEN 'file_refs.model_document_removed'
           WHEN r.owner_type = 'clay_model'
             AND NOT EXISTS (SELECT 1 FROM clay_models t WHERE t.id = r.owner_id)
             THEN 'file_refs.clay_model_orphan'
           WHEN r.owner_type = 'clay_model_revision'
             AND (
               r.owner_revision IS NULL
               OR NOT EXISTS (
                 SELECT 1 FROM clay_model_revisions rev
                  WHERE rev.model_id = r.owner_id AND rev.revision::text = r.owner_revision::text
               )
             )
             THEN 'file_refs.clay_model_revision_orphan'
           WHEN r.owner_type = 'clay_publication'
             THEN 'file_refs.clay_publication_removed'
           WHEN r.owner_type = 'model_review'
             THEN 'file_refs.model_review_removed'
           WHEN r.owner_type = 'export_job'
             AND NOT EXISTS (SELECT 1 FROM export_jobs t WHERE t.id = r.owner_id)
             THEN 'file_refs.export_job_orphan'
           WHEN r.owner_type = 'user_avatar'
             AND NOT EXISTS (SELECT 1 FROM users t WHERE t.id = r.owner_id)
             THEN 'file_refs.user_avatar_orphan'
           WHEN r.owner_type = 'model_revision'
             AND (
               r.owner_revision IS NULL
               OR (
                 -- 旧备份（<0037）没有模型库新表且不可能存在该 owner_type：按不悬空跳过，
                 -- 动态 SQL 保证本语句在旧 schema 上也能解析/执行；表存在时按 (model_id, digest) 归属。
                 CASE WHEN to_regclass('public.model_revisions') IS NULL THEN 1
                      ELSE (xpath('/row/n/text()', query_to_xml(
                        format('SELECT count(*) AS n FROM model_revisions rev WHERE rev.model_id = %L AND rev.content_digest = %L',
                               r.owner_id, r.owner_revision),
                        false, true, '')))[1]::text::bigint::int
                 END = 0
               )
             )
             THEN 'file_refs.model_revision_orphan'
           WHEN r.owner_type = 'model_release_staging'
             AND (
               r.owner_revision IS NULL
               OR NOT EXISTS (
                 SELECT 1 FROM files f
                  WHERE f.state = 'committed'
                    AND f.deleted_at IS NULL
                    AND ('sha256:' || encode(f.sha256, 'hex')) = r.owner_revision::text
               )
             )
             THEN 'file_refs.model_release_staging_orphan'
           WHEN r.owner_type = 'import_upload'
             AND to_regclass('public.admin_import_uploads') IS NOT NULL
             AND NOT EXISTS (SELECT 1 FROM admin_import_uploads t WHERE t.id = r.owner_id)
             THEN 'file_refs.import_upload_orphan'
           ELSE NULL
         END AS "check"
    FROM file_refs r
),
deleted AS (
  DELETE FROM file_refs
   WHERE ctid IN (SELECT row_id FROM orphans WHERE "check" IS NOT NULL)
     AND (SELECT do_apply FROM apply_flag)
  RETURNING 1
),
audit AS (
  INSERT INTO audit_logs (id, family_id, actor_user_id, action, entity_type, entity_id, result, summary)
  SELECT gen_random_uuid(), NULL, NULL, 'ops.data_repair', 'file_refs', NULL, 'success',
         jsonb_build_object(
           'repair', 'file_refs_orphans',
           'source', COALESCE(current_setting('guiwei.repair_source', true), 'manual_repair'),
           'deleted', (SELECT count(*) FROM deleted)
         )
   WHERE (SELECT do_apply FROM apply_flag)
  RETURNING id
)
SELECT o."check",
       count(*) AS pending,
       CASE WHEN (SELECT do_apply FROM apply_flag) THEN count(*) ELSE 0 END AS deleted
  FROM orphans o
 WHERE o."check" IS NOT NULL
 GROUP BY o."check"
 ORDER BY o."check";
