-- 0038 物品绑定新 revision 摘要：items.model_revision_digest 与旧绑定回填。
--
-- 目的：模型库 revision 身份是 `(model_id, content_digest)`，物品绑定必须能指向不存在于旧 Clay
-- revision 表中的新生成内容。本迁移为 `items` 增加摘要绑定列，并把 0037 的迁移桥
-- `model_revision_legacy_map` 覆盖到的旧 `(model_id, model_revision)` 绑定回填为 content_digest，
-- 使绑定端口可以对新 generation 摘要直接写入，不再依赖旧 revision 序号。
--
-- 范围与边界：
-- - 只扩张：新增一列、一个绑定配对约束、一个摘要格式约束、一个复合外键与一个部分索引；
--   不删除 `model_revision` 列、旧复合外键 `fk_items_model` 与旧索引（P2-09 在旧生成链路退役后删除）；
-- - 旧写入路径（既有镜像的创建/绑定/确认代码只写 `model_id + model_revision`）在本发布仍可运行：
--   配对约束按「摘要引用必须带模型、旧序号引用必须带模型、绑定至少一个 revision 身份」执行，
--   不强制每行立即具备摘要；旧行在迁移时全部回填摘要，新写入的摘要由绑定端口负责；
-- - 写入新摘要的唯一入口是物品域绑定端口；模型库不直接写 `items`。
--
-- 关键不变量（数据库强制部分）：
-- - `items.model_id` 为空时 `model_revision` 与 `model_revision_digest` 都必须为空；
-- - `model_id` 非空时至少一个 revision 身份非空（旧序号或摘要）；
-- - `model_revision_digest` 非空时必须是 `sha256:` + 64 位小写十六进制；
-- - 摘要绑定通过复合外键 `(model_id, model_revision_digest) → model_revisions(model_id, content_digest)`
--   指向存在的 revision；删除模型时由引用守卫与 RESTRICT 阻止悬空绑定。
--
-- 迁移对账：文件末尾“迁移前计数与迁移后对账”注释块给出可重复执行的只读 SQL；迁移事务内另用
-- fail-closed 断言校验旧绑定数与回填摘要数一致、无未映射绑定、无摘要/旧序号冲突与无悬空摘要。
--
-- P2-09 删除项：`items.model_revision`、旧外键 `fk_items_model`、旧索引 `ix_items_model`、
-- 约束 `ck_items_model_binding` 收紧为 model_id 非空必须带摘要，并删除迁移桥
-- `model_revision_legacy_map`（见文件末尾删除清单）。
--
-- 权威设计：docs/architecture/implementation/model-library.md §2.3/§3/§11.3、
-- docs/architecture/backend/domain-model.md §6、docs/architecture/implementation/data-and-api.md §4.8、
-- docs/architecture/backend/persistence.md、docs/progress/model-library-implementation-execution.md。

-- ---------------------------------------------------------------------------
-- ① 新摘要列：仅 model_id 非空时允许；sha256 摘要格式
-- ---------------------------------------------------------------------------
ALTER TABLE items
  ADD COLUMN IF NOT EXISTS model_revision_digest text NULL;

-- 旧绑定配对约束由 0004 内联创建（自动命名 items_check1）；按定义匹配并移除，避免依赖自动名。
DO $$
DECLARE
  legacy_constraint text;
BEGIN
  FOR legacy_constraint IN
    SELECT conname
      FROM pg_constraint
     WHERE conrelid = 'items'::regclass
       AND contype = 'c'
       AND conname NOT IN ('ck_items_model_binding', 'ck_items_model_revision_digest')
       AND pg_get_constraintdef(oid) LIKE '%model_revision%'
  LOOP
    EXECUTE format('ALTER TABLE items DROP CONSTRAINT %I', legacy_constraint);
  END LOOP;
  ALTER TABLE items DROP CONSTRAINT IF EXISTS ck_items_model_binding;
  ALTER TABLE items DROP CONSTRAINT IF EXISTS ck_items_model_revision_digest;
END $$;

ALTER TABLE items
  ADD CONSTRAINT ck_items_model_revision_digest CHECK (
    model_revision_digest IS NULL OR model_revision_digest ~ '^sha256:[0-9a-f]{64}$');

-- 绑定配对（扩张期口径）：
-- - 两种 revision 身份都必须依附 model_id；
-- - model_id 非空时至少有一个 revision 身份（旧序号或摘要），不允许「只绑模型不绑版本」；
-- - 过渡期允许旧写入路径只写 model_revision，摘要由迁移回填与绑定端口补齐。
ALTER TABLE items
  ADD CONSTRAINT ck_items_model_binding CHECK (
    (model_revision IS NULL OR model_id IS NOT NULL)
    AND (model_revision_digest IS NULL OR model_id IS NOT NULL)
    AND (model_id IS NULL OR model_revision IS NOT NULL OR model_revision_digest IS NOT NULL)
  );

-- 摘要绑定必须指向本模型存在的 revision；与旧 fk_items_model 一样阻止删除仍被物品引用的模型。
ALTER TABLE items
  ADD CONSTRAINT fk_items_model_revision_digest
  FOREIGN KEY (model_id, model_revision_digest)
  REFERENCES model_revisions (model_id, content_digest) ON DELETE RESTRICT;

-- 绑定查询（删除守卫/引用清单按 model_id，新摘要按摘要定位）与复合外键支撑。
CREATE INDEX IF NOT EXISTS ix_items_model_revision_digest
  ON items (model_id, model_revision_digest) WHERE model_revision_digest IS NOT NULL;

-- ---------------------------------------------------------------------------
-- ② 迁移前计数（回填对账基线）
-- ---------------------------------------------------------------------------
CREATE TEMP TABLE _ml_p1b_counts (
  name text PRIMARY KEY,
  value bigint NOT NULL
) ON COMMIT DROP;

INSERT INTO _ml_p1b_counts (name, value) VALUES
  ('legacy_bindings',
   (SELECT count(*) FROM items
     WHERE model_id IS NOT NULL AND model_revision IS NOT NULL)),
  ('digest_bindings_before',
   (SELECT count(*) FROM items WHERE model_revision_digest IS NOT NULL)),
  ('unmapped_legacy_bindings',
   (SELECT count(*) FROM items i
     WHERE i.model_id IS NOT NULL AND i.model_revision IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM model_revision_legacy_map map
                        WHERE map.model_id = i.model_id AND map.legacy_revision = i.model_revision)));

-- 迁移前置校验：旧绑定必须全部能经 0037 迁移桥解析到新 revision，否则 fail-closed。
DO $$
DECLARE
  v_unmapped bigint;
  v_broken bigint;
BEGIN
  SELECT value INTO v_unmapped FROM _ml_p1b_counts WHERE name = 'unmapped_legacy_bindings';
  IF v_unmapped > 0 THEN
    RAISE EXCEPTION '物品绑定摘要迁移前置校验失败：% 条旧绑定无法解析到新 revision', v_unmapped
      USING HINT = '先确认 0037 迁移成功，或清理指向未迁移模型的绑定后再执行迁移';
  END IF;
  -- 旧 CHECK 保证 model_id/model_revision 成对；出现单边说明数据已损坏，回填会丢失绑定身份。
  SELECT count(*) INTO v_broken
    FROM items
   WHERE (model_id IS NULL) <> (model_revision IS NULL);
  IF v_broken > 0 THEN
    RAISE EXCEPTION '物品绑定摘要迁移前置校验失败：% 条物品的 model_id/model_revision 不成对', v_broken;
  END IF;
  IF (SELECT value FROM _ml_p1b_counts WHERE name = 'digest_bindings_before') <> 0 THEN
    RAISE EXCEPTION '物品绑定摘要迁移前置校验失败：迁移前已存在 model_revision_digest 数据';
  END IF;
END $$;

-- ---------------------------------------------------------------------------
-- ③ 回填：旧 (model_id, model_revision) 经 0037 迁移桥写为 content_digest
-- ---------------------------------------------------------------------------
UPDATE items i
   SET model_revision_digest = map.content_digest
  FROM model_revision_legacy_map map
 WHERE i.model_id = map.model_id
   AND i.model_revision = map.legacy_revision
   AND i.model_revision_digest IS DISTINCT FROM map.content_digest;

-- ---------------------------------------------------------------------------
-- ④ 迁移后对账（fail-closed）：旧绑定数=摘要数、无未映射、无摘要/序号冲突、无悬空摘要
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  v_expected bigint;
  v_digest bigint;
  v_legacy bigint;
  v_conflict bigint;
  v_orphan bigint;
BEGIN
  SELECT value INTO v_expected FROM _ml_p1b_counts WHERE name = 'legacy_bindings';
  SELECT count(*) INTO v_digest FROM items WHERE model_revision_digest IS NOT NULL;
  SELECT count(*) INTO v_legacy
    FROM items WHERE model_id IS NOT NULL AND model_revision IS NOT NULL;

  IF v_digest <> v_expected THEN
    RAISE EXCEPTION '物品绑定摘要迁移对账失败：旧绑定数 期望 % 实际回填 %', v_expected, v_digest;
  END IF;
  IF v_legacy <> v_expected THEN
    RAISE EXCEPTION '物品绑定摘要迁移对账失败：回填后旧绑定数发生变化（期望 % 实际 %）', v_expected, v_legacy;
  END IF;

  -- 每个旧序号绑定必须与迁移桥给出的摘要一致（无摘要/旧序号多值）。
  SELECT count(*) INTO v_conflict
    FROM items i
    JOIN model_revision_legacy_map map
      ON map.model_id = i.model_id AND map.legacy_revision = i.model_revision
   WHERE i.model_revision_digest IS DISTINCT FROM map.content_digest;
  IF v_conflict > 0 THEN
    RAISE EXCEPTION '物品绑定摘要迁移对账失败：% 条旧绑定的摘要与迁移桥不一致', v_conflict;
  END IF;

  -- 摘要必须能在 model_revisions 中找到（复合外键兜底；这里显式对账便于定位）。
  SELECT count(*) INTO v_orphan
    FROM items i
   WHERE i.model_revision_digest IS NOT NULL
     AND NOT EXISTS (
       SELECT 1 FROM model_revisions r
        WHERE r.model_id = i.model_id AND r.content_digest = i.model_revision_digest);
  IF v_orphan > 0 THEN
    RAISE EXCEPTION '物品绑定摘要迁移对账失败：% 条摘要绑定指向不存在的 revision', v_orphan;
  END IF;

  RAISE NOTICE '物品绑定摘要迁移完成：旧绑定 % 条全部回填（摘要绑定 % 条）', v_expected, v_digest;
END $$;

-- ---------------------------------------------------------------------------
-- 迁移前计数与迁移后对账（只读复算；期望均为 0 差异）
-- ---------------------------------------------------------------------------
-- 迁移前基线：
--   SELECT count(*) AS legacy_bindings FROM items
--    WHERE model_id IS NOT NULL AND model_revision IS NOT NULL;
--   SELECT count(*) AS unmapped_legacy_bindings FROM items i
--    WHERE i.model_id IS NOT NULL AND i.model_revision IS NOT NULL
--      AND NOT EXISTS (SELECT 1 FROM model_revision_legacy_map map
--                       WHERE map.model_id = i.model_id AND map.legacy_revision = i.model_revision);
--
-- 迁移后对账（期望全部满足）：
--   1) 旧绑定数 = 摘要绑定数：
--   SELECT
--     (SELECT count(*) FROM items WHERE model_id IS NOT NULL AND model_revision IS NOT NULL) AS legacy_bindings,
--     (SELECT count(*) FROM items WHERE model_revision_digest IS NOT NULL) AS digest_bindings;
--   2) 旧序号绑定必须能解析，且摘要与迁移桥一致（0 冲突）：
--   SELECT count(*) FROM items i
--    WHERE i.model_id IS NOT NULL AND i.model_revision IS NOT NULL
--      AND NOT EXISTS (SELECT 1 FROM model_revision_legacy_map map
--                       WHERE map.model_id = i.model_id AND map.legacy_revision = i.model_revision);
--   SELECT count(*) FROM items i
--     JOIN model_revision_legacy_map map
--       ON map.model_id = i.model_id AND map.legacy_revision = i.model_revision
--    WHERE i.model_revision_digest IS DISTINCT FROM map.content_digest;
--   3) 摘要绑定必须指向存在的 revision（0 悬空）：
--   SELECT count(*) FROM items i
--    WHERE i.model_revision_digest IS NOT NULL
--      AND NOT EXISTS (SELECT 1 FROM model_revisions r
--                       WHERE r.model_id = i.model_id AND r.content_digest = i.model_revision_digest);
--   4) 摘要/旧序号只允许在 model_id 非空时出现（0 多值/孤儿）：
--   SELECT count(*) FROM items
--    WHERE model_id IS NULL AND (model_revision IS NOT NULL OR model_revision_digest IS NOT NULL);
--   5) 绑定数量按模型（删除守卫口径）：
--   SELECT model_id, count(*) FROM items
--    WHERE model_id IS NOT NULL AND deleted_at IS NULL GROUP BY model_id;
--
-- 迁移后过渡语义（P2-09 前）：
-- - 新生成内容由绑定端口写 `model_revision_digest`；能经迁移桥解析到旧 revision 的写入同时回写
--   `model_revision`，保证旧读取路径仍可解析；
-- - 既有镜像的旧写入路径只写 `model_revision` 时仍被约束接受（过渡期兼容），其摘要可由迁移桥在
--   读取侧推导；
-- - P2-09 在旧生成链路退役后删除旧列、旧外键与迁移桥，并把 `ck_items_model_binding` 收紧为
--   model_id 非空必须带摘要。
--
-- ---------------------------------------------------------------------------
-- P2-09 删除清单（物品绑定相关；与 0037 的旧模型域清单一并执行）
-- ---------------------------------------------------------------------------
-- 列/约束/索引：
--   items.model_revision、外键 fk_items_model、索引 ix_items_model；
--   ck_items_model_binding 收紧为 (model_id IS NULL) = (model_revision_digest IS NULL)；
--   model_revision_legacy_map（绑定全部改为摘要引用后删除）。
-- 前置：执行前确认不存在仅带旧序号、无摘要的绑定（或先按迁移桥补齐摘要），并完成备份与媒体引用复核。
