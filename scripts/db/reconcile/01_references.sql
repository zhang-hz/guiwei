-- 01_references.sql — I1：引用都指向存在的行；硬删必须先处理引用。
--
-- 守护：所有外键都已验证（NOT VALID 即未对存量数据生效）；多态引用 `file_refs`
-- 的归属行必须存在；`items.model_revision_digest` 必须指向存在的模型 revision。
-- `file_refs` 没有外键时由本文件兜底，新增 owner_type 时在下方追加一条 UNION ALL；
-- 模型库新表（0037+）与绑定摘要列（0038+）的检查以 `to_regclass`/列存在性门控；
-- 0039 删除旧目录/发布/审查表后，`clay_publication`/`model_review` 两类 owner_type
-- 的残留引用一律按“已移除”计悬空（不再查询已删除的归属表）；`catalog_entry` 自 0016
-- 起已不在 owner_type 词表内，不再设检查分支。
--
-- 期望：无输出。任一 check 计数非 0 即违反 I1；执行面为 `ops test --profile db`
-- （空库必须全 0）与 `ops doctor`（活库差异只报 WARN，不自动修数据）。
--
-- 只读：仅 SELECT / 系统目录查询，不改数据、不加锁（事务只读由执行器设置）。

SELECT * FROM (
  SELECT 'fk.not_validated' AS "check", count(*) AS n
    FROM pg_constraint
   WHERE connamespace = 'public'::regnamespace
     AND contype = 'f'
     AND NOT convalidated
  UNION ALL
  SELECT 'file_refs.item_orphan', count(*)
    FROM file_refs r
   WHERE r.owner_type = 'item'
     AND NOT EXISTS (SELECT 1 FROM items t WHERE t.id = r.owner_id)
  UNION ALL
  SELECT 'file_refs.item_photo_orphan', count(*)
    FROM file_refs r
   WHERE r.owner_type = 'item_photo'
     AND NOT EXISTS (SELECT 1 FROM item_photos t WHERE t.id = r.owner_id)
  UNION ALL
  SELECT 'file_refs.cabinet_orphan', count(*)
    FROM file_refs r
   WHERE r.owner_type = 'cabinet'
     AND NOT EXISTS (SELECT 1 FROM cabinets t WHERE t.id = r.owner_id)
  UNION ALL
  SELECT 'file_refs.room_orphan', count(*)
    FROM file_refs r
   WHERE r.owner_type = 'room'
     AND NOT EXISTS (SELECT 1 FROM rooms t WHERE t.id = r.owner_id)
  UNION ALL
  -- 0017 已删除旧 assembly 表：任何残留 `model_document` 引用都无归属行。
  SELECT 'file_refs.model_document_removed', count(*)
    FROM file_refs r
   WHERE r.owner_type = 'model_document'
  UNION ALL
  SELECT 'file_refs.clay_model_orphan', count(*)
    FROM file_refs r
   WHERE r.owner_type = 'clay_model'
     AND NOT EXISTS (SELECT 1 FROM clay_models t WHERE t.id = r.owner_id)
  UNION ALL
  -- revision 资产以 (model_id, revision) 复合主键归属；owner_revision 为空也算悬空。
  SELECT 'file_refs.clay_model_revision_orphan', count(*)
    FROM file_refs r
   WHERE r.owner_type = 'clay_model_revision'
     AND (
       r.owner_revision IS NULL
       OR NOT EXISTS (
         SELECT 1
           FROM clay_model_revisions rev
          WHERE rev.model_id = r.owner_id
            AND rev.revision::text = r.owner_revision::text
       )
     )
  UNION ALL
  SELECT 'file_refs.clay_publication_removed', count(*)
    FROM file_refs r
   WHERE r.owner_type = 'clay_publication'
  UNION ALL
  SELECT 'file_refs.model_review_removed', count(*)
    FROM file_refs r
   WHERE r.owner_type = 'model_review'
  UNION ALL
  SELECT 'file_refs.export_job_orphan', count(*)
    FROM file_refs r
   WHERE r.owner_type = 'export_job'
     AND NOT EXISTS (SELECT 1 FROM export_jobs t WHERE t.id = r.owner_id)
  UNION ALL
  SELECT 'file_refs.user_avatar_orphan', count(*)
    FROM file_refs r
   WHERE r.owner_type = 'user_avatar'
     AND NOT EXISTS (SELECT 1 FROM users t WHERE t.id = r.owner_id)
  UNION ALL
  -- 0037 起 revision 资产以 `(owner_id=model_id, owner_revision=content_digest)` 归属；
  -- 更早备份没有模型库新表（owner_type 词表也不含这些值），按 0 跳过。
  SELECT 'file_refs.model_revision_orphan',
         CASE WHEN to_regclass('public.model_revisions') IS NULL THEN 0
              ELSE (xpath('/row/n/text()', query_to_xml(
                'SELECT count(*) AS n FROM file_refs r WHERE r.owner_type = ''model_revision'' AND (r.owner_revision IS NULL OR NOT EXISTS (SELECT 1 FROM model_revisions rev WHERE rev.model_id = r.owner_id AND rev.content_digest = r.owner_revision))',
                false, true, '')))[1]::text::bigint::int
         END
  UNION ALL
  -- 导入暂存引用必须指向仍存在的 committed 文件（owner_revision 与文件摘要一致）；
  -- 暂存 TTL 解除由媒体清理目标负责，本检查只判定引用指向的文件事实。
  SELECT 'file_refs.model_release_staging_orphan', count(*)
    FROM file_refs r
   WHERE r.owner_type = 'model_release_staging'
     AND (
       r.owner_revision IS NULL
       OR NOT EXISTS (
         SELECT 1
           FROM files f
          WHERE f.state = 'committed'
            AND f.deleted_at IS NULL
            AND ('sha256:' || encode(f.sha256, 'hex')) = r.owner_revision::text
       )
     )
  UNION ALL
  -- 0038 起物品绑定带 revision 摘要：摘要必须指向存在的 revision。
  SELECT 'items.model_revision_digest_orphan',
         CASE WHEN NOT EXISTS (
                SELECT 1 FROM information_schema.columns
                 WHERE table_schema = 'public'
                   AND table_name = 'items'
                   AND column_name = 'model_revision_digest')
              THEN 0
              ELSE (xpath('/row/n/text()', query_to_xml(
                'SELECT count(*) AS n FROM items i WHERE i.model_revision_digest IS NOT NULL AND NOT EXISTS (SELECT 1 FROM model_revisions rev WHERE rev.model_id = i.model_id AND rev.content_digest = i.model_revision_digest)',
                false, true, '')))[1]::text::bigint::int
         END
  UNION ALL
  -- `admin_import_uploads` 由迁移 0026 引入：更早 schema 的备份恢复库没有该表。表名在解析期
  -- 就会校验，静态 `FROM admin_import_uploads` 无法靠 WHERE/AND 短路跳过；因此这里用
  -- `query_to_xml` 把该检查延迟为运行期动态 SQL：表不存在时按 0 处理（旧 CHECK 也不允许
  -- `owner_type='import_upload'`），表存在时执行完整悬空计数，`ops drill` 对 ≤0025 备份不再 SQL 失败。
  SELECT 'file_refs.import_upload_orphan',
         CASE WHEN to_regclass('public.admin_import_uploads') IS NULL THEN 0
              ELSE (xpath('/row/n/text()', query_to_xml(
                'SELECT count(*) AS n FROM file_refs r WHERE r.owner_type = ''import_upload'' AND NOT EXISTS (SELECT 1 FROM admin_import_uploads t WHERE t.id = r.owner_id)',
                false, true, '')))[1]::text::bigint::int
         END
) v
WHERE n > 0
ORDER BY "check";
