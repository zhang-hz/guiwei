-- backfill_label_codes.sql — 部署/回滚切换窗口无码实体的补码执行面（ops labels-backfill 专用）。
--
-- 职责：为**没有任何绑定历史**的物品/收纳盒（含回收站软删行）补发码并开绑定，在同一事务语句内
-- 完成 codes → code_bindings → audit_logs(codes.issue) → 计数器抬升；复用迁移 0028 的
-- `gw_label_format` 与命名空间计数器语义。
--
-- 候选口径（与 reconcile `07c_entity_coverage.sql` 完全一致）：
-- - 候选：不存在任何 `code_bindings` 行的实体（无论绑定是否开放）。这类实体只可能由部署/回滚
--   切换窗口的旧镜像创建（旧镜像不发行标签码），属于「应有码但没有」的真正异常；
-- - 排除：有绑定历史但当前无开放绑定的实体 = 合法产品状态——最近码 retired 的「已停用，需要换
--   新码」与转移后的原实体（标签已转出）。它们应由用户在界面主动换新码/补发（`POST /codes`），
--   本 SQL 不猜测用户意图、不自动补码，只在输出里以 `skipped_needs_code` 计数提示；
-- - 排除：已有开放绑定的 active 实体。
--
-- 权威：docs/architecture/implementation/data-and-api.md §4.9（标签域与补码执行面）；
-- 运维执行面见 docs/architecture/operations/production-runbook.md。
-- 执行面：`ops labels-backfill --dry-run`（默认，只读）与 `ops labels-backfill --apply --yes`
-- （要求维护态 paused；每批一个 `psql --single-transaction`，批大小 ≤5000）。
--
-- 执行约定（不依赖 psql 元命令，任意 SQL 执行器可复现）：
-- - 调用方在同一会话/事务内设置 GUC `guiwei.backfill_apply`（true/on 才写库，缺省 false=只读预检）、
--   `guiwei.backfill_source`（deploy_backfill / rollback_backfill，缺省 deploy_backfill）与
--   `guiwei.backfill_batch_limit`（正整数，缺省 5000，上限 5000；每次最多处理该数量的候选实体）；
-- - ops 脚本通过 `psql -c "SET guiwei.backfill_apply = 'true'" ... -f` 在 --single-transaction 下
--   执行本文件，失败整批回滚，不部分提交；apply 时由脚本按输出 `remaining_candidates` 循环调用，
--   每批独立事务，直到清零；
-- - 执行结果返回单行：
--   candidates|batch_size|codes_created|bindings_created|audits_created|namespaces_updated|missing_namespaces|skipped_needs_code|remaining_candidates。
--
-- 边界：不删数据、不改实体列、不写 label_prints、不创建模板；不处理已有开放绑定或已有绑定历史的实体；
-- 不判断维护态（由 ops 命令层强制）；不打印密钥。
--
-- 关键不变量：
-- - 编号来源是命名空间计数器（受 AND 行锁保护），不是全部无码行从 1 重排：窗口实体在「旧码家庭」
--   里也会从 next_*_serial 继续分配，不得与既有 (namespace,type,serial) / code 唯一约束冲突；
-- - 计数器只增：先按 max(serial)+1 兜底、再按候选数 advance，断号不回收、不回绕；
-- - 缺命名空间 fail-closed：只要全部候选中存在缺命名空间家庭，apply 前显式 RAISE（不静默丢行，
--   也不先写其它家庭）；预检行同时输出 missing_namespaces；
-- - 幂等：已补码实体因存在绑定（历史或开放）被排除，复跑为 0 行；
-- - 分批有界：单次最多处理 `guiwei.backfill_batch_limit`（≤5000）个候选，避免超大窗口的长事务/
--   长锁；批间按 (created_at, entity_id) 稳定排序，脚本循环直到 remaining_candidates=0；
-- - 审计每码一行，摘要只含 codeId/code/source，不含二维码原文。

-- ---------------------------------------------------------------------------
-- 0. 公共候选/诊断 CTE 以临时视图语义内联在各语句中；先做 apply 前置守卫：
--    候选中任何家庭缺 code_namespaces 行 → 整批拒绝（事务回滚，不静默跳过）。
-- ---------------------------------------------------------------------------
DO $backfill_guard$
DECLARE
  do_apply boolean := COALESCE(current_setting('guiwei.backfill_apply', true), 'false')::boolean;
  missing_namespaces bigint;
BEGIN
  IF NOT do_apply THEN
    RETURN;
  END IF;
  SELECT count(*) INTO missing_namespaces
    FROM (
      SELECT i.family_id
        FROM items i
       WHERE NOT EXISTS (
         SELECT 1 FROM code_bindings b
          WHERE b.entity_type = 'item' AND b.entity_id = i.id
       )
      UNION ALL
      SELECT c.family_id
        FROM containers c
       WHERE NOT EXISTS (
         SELECT 1 FROM code_bindings b
          WHERE b.entity_type = 'container' AND b.entity_id = c.id
       )
    ) candidates
   WHERE NOT EXISTS (
     SELECT 1 FROM code_namespaces ns WHERE ns.family_id = candidates.family_id
   );
  IF missing_namespaces > 0 THEN
    RAISE EXCEPTION 'BACKFILL_MISSING_NAMESPACE: % 个无码实体所属家庭缺少 code_namespaces 行', missing_namespaces
      USING HINT = '先修复命名空间（迁移 0028 应已为每个家庭建行）再补码；禁止静默跳过';
  END IF;
END
$backfill_guard$;

-- ---------------------------------------------------------------------------
-- 1. 补码主语句：候选（无任何绑定历史）→ 计数器分配 → 插入码/绑定/审计；
--    dry-run 时所有写 CTE 写入 0 行。batch_limit 只截断本批待补实体，不影响总量诊断。
-- ---------------------------------------------------------------------------
WITH all_entities AS (
  SELECT 'item'::text AS entity_type, i.family_id, i.id AS entity_id, i.name, i.created_at
    FROM items i
   WHERE NOT EXISTS (
     SELECT 1 FROM code_bindings b
      WHERE b.entity_type = 'item' AND b.entity_id = i.id
   )
  UNION ALL
  SELECT 'container'::text, c.family_id, c.id, c.name, c.created_at
    FROM containers c
   WHERE NOT EXISTS (
     SELECT 1 FROM code_bindings b
      WHERE b.entity_type = 'container' AND b.entity_id = c.id
   )
),
batch_limit AS (
  -- 单批上限：缺省 5000；非法/越界值收敛到 1..5000，避免超大事务。
  SELECT LEAST(5000, GREATEST(1, COALESCE(
           NULLIF(current_setting('guiwei.backfill_batch_limit', true), '')::integer,
           5000))) AS max_rows
),
entity_rows AS (
  SELECT e.* FROM all_entities e
   ORDER BY e.created_at, e.entity_id
   LIMIT (SELECT max_rows FROM batch_limit)
),
needs_code_diagnostics AS (
  -- 合法产品状态（本次不补码）：有绑定历史但当前无开放绑定 = retired / 转移后的原实体。
  SELECT count(*) AS skipped
    FROM (
      SELECT 'item'::text AS entity_type, i.id AS entity_id FROM items i
      UNION ALL
      SELECT 'container'::text, c.id FROM containers c
    ) e
   WHERE NOT EXISTS (
     SELECT 1 FROM code_bindings b
      WHERE b.entity_type = e.entity_type
        AND b.entity_id = e.entity_id
        AND b.unbound_at IS NULL
   )
     AND EXISTS (
     SELECT 1 FROM code_bindings b
      WHERE b.entity_type = e.entity_type
        AND b.entity_id = e.entity_id
   )
),
tallies AS (
  SELECT family_id,
         count(*) FILTER (WHERE entity_type = 'item')::integer AS item_count,
         count(*) FILTER (WHERE entity_type = 'container')::integer AS container_count
    FROM entity_rows
   GROUP BY family_id
),
code_max AS (
  -- max(serial)+1 兜底：计数器历史值若落后于已存在码（人工修复/旧数据），仍不得复用序号。
  SELECT c.family_id,
         max(c.serial) FILTER (WHERE c.type = 1) AS item_max,
         max(c.serial) FILTER (WHERE c.type = 2) AS container_max
    FROM codes c
   WHERE c.family_id IN (SELECT family_id FROM tallies)
   GROUP BY c.family_id
),
bases AS (
  -- UPDATE 同时对每个命名空间行加锁，并在 RETURNING 里给出本次分配的起始序号。
  UPDATE code_namespaces ns
     SET next_item_serial =
           GREATEST(ns.next_item_serial, COALESCE(m.item_max, 0) + 1) + t.item_count,
         next_container_serial =
           GREATEST(ns.next_container_serial, COALESCE(m.container_max, 0) + 1) + t.container_count,
         updated_at = now()
    FROM tallies t
    LEFT JOIN code_max m ON m.family_id = t.family_id
   WHERE ns.family_id = t.family_id
     AND COALESCE(current_setting('guiwei.backfill_apply', true), 'false')::boolean
   RETURNING ns.family_id,
             ns.prefix,
             ns.next_item_serial - t.item_count AS item_base,
             ns.next_container_serial - t.container_count AS container_base
),
numbered AS (
  SELECT e.*,
         (row_number() OVER (
            PARTITION BY e.family_id, e.entity_type
            ORDER BY e.created_at, e.entity_id
          ) - 1)::integer AS serial_offset
    FROM entity_rows e
),
assigned AS (
  SELECT n.family_id,
         n.entity_type,
         n.entity_id,
         n.name,
         b.prefix,
         (CASE n.entity_type WHEN 'item' THEN b.item_base ELSE b.container_base END)
           + n.serial_offset AS serial
    FROM numbered n
    JOIN bases b ON b.family_id = n.family_id
),
inserted_codes AS (
  INSERT INTO codes (id, family_id, namespace, type, serial, code, state)
  SELECT gen_random_uuid(),
         a.family_id,
         a.prefix,
         (CASE a.entity_type WHEN 'item' THEN 1 ELSE 2 END)::smallint,
         a.serial,
         gw_label_format(
           a.prefix,
           (CASE a.entity_type WHEN 'item' THEN 1 ELSE 2 END)::smallint,
           a.serial
         ),
         'active'
    FROM assigned a
  RETURNING id, family_id, type, serial, code
),
inserted_bindings AS (
  INSERT INTO code_bindings (id, family_id, code_id, entity_type, entity_id, entity_name_snapshot)
  SELECT gen_random_uuid(), a.family_id, ic.id, a.entity_type, a.entity_id, a.name
    FROM assigned a
    JOIN inserted_codes ic
      ON ic.family_id = a.family_id
     AND ic.type = (CASE a.entity_type WHEN 'item' THEN 1 ELSE 2 END)::smallint
     AND ic.serial = a.serial
  RETURNING id
),
inserted_audit AS (
  INSERT INTO audit_logs (id, family_id, actor_user_id, action, entity_type, entity_id, result, summary)
  SELECT gen_random_uuid(),
         ic.family_id,
         NULL,
         'codes.issue',
         'code',
         ic.id,
         'success',
         jsonb_build_object(
           'source',
           COALESCE(current_setting('guiwei.backfill_source', true), 'deploy_backfill'),
           'code',
           ic.code
         )
    FROM inserted_codes ic
  RETURNING id
)
SELECT (SELECT count(*) FROM all_entities) AS candidates,
       (SELECT count(*) FROM entity_rows) AS batch_size,
       (SELECT count(*) FROM inserted_codes) AS codes_created,
       (SELECT count(*) FROM inserted_bindings) AS bindings_created,
       (SELECT count(*) FROM inserted_audit) AS audits_created,
       (SELECT count(*) FROM bases) AS namespaces_updated,
       (SELECT count(*)
          FROM all_entities e
         WHERE NOT EXISTS (
           SELECT 1 FROM code_namespaces ns WHERE ns.family_id = e.family_id
         )) AS missing_namespaces,
       (SELECT skipped FROM needs_code_diagnostics) AS skipped_needs_code,
       (SELECT count(*) FROM all_entities)
         - (SELECT count(*) FROM entity_rows) AS remaining_candidates;
