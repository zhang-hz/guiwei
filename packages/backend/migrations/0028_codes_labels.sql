-- 0028 标签域：编码命名空间/码/绑定历史/模板/打印记录 + 删除触发器 + 存量回填 + 系统模板（additive）。
--
-- 扩展方式（纯 additive、无下行）：只新增函数、表、约束、索引、触发器与回填数据；
-- 不修改既有表列语义、不删除数据、不改既有约束。旧代码不读新表，回滚只回镜像。
--
-- 关键语义（权威：docs/progress/code-feature-design-final-v2.1.md §4–§6、§9.2）：
-- - `code_namespaces`：每家庭一行 4 位前缀与 item/container 序列计数器；后缀耗尽哨兵 1000000。
-- - `codes`：码实例，码串 = `gw_label_format(namespace,type,serial)`（CHECK 与迁移回填共用同一实现）；
--   状态 active/retired，retired 终态；码行永不删除（家庭级联除外；产品不提供家庭硬删）。
-- - `code_bindings`：绑定历史，只关闭不删除；两个部分唯一索引保证「每码至多一个开放绑定、
--   每实体至多一个开放绑定」；实体硬删后历史行保留（不建实体外键）。
-- - `label_templates`：模板原地编辑（无版本）；`family_id IS NULL` 为系统模板（随部署升级、只读）；
--   `spec` 为共享 Zod 契约（整数 dots + 内嵌 `media` 介质档案，无新表）。
-- - `label_prints`：动作记录（exported/shared/stuck）只追加；逐码快照/renderKey/尺寸/rendererVersion；
--   `code_id` 复合外键 RESTRICT 保护历史；模板删除时 `template_id` SET NULL 但快照保留。
-- - `gw_retire_codes_for_deleted_entity`：items/containers 硬删（AFTER DELETE）时关闭开放绑定
--   （entity_purged）并把对应 active 码置 retired（entity_purged）；软删（deleted_at）不触发。
-- - 迁移回填：为迁移时已存在的物品/收纳盒（含回收站软删行）发码并开绑定，按
--   `created_at, id` 确定性排序分配序列；回填不打印、不改实体列、不写 label_prints。
-- - 系统模板 2 套（标准 40×30 物品/收纳盒），`family_id=NULL`，不设默认。
--
-- 幂等：函数/触发器 CREATE OR REPLACE + DROP TRIGGER IF EXISTS；回填语句均带 NOT EXISTS 守卫，
-- 在已回填库上复跑为 0 行。迁移运行器外层单事务 + advisory lock，本文件不自开事务。
--
-- 依赖方向：只依赖既有的 families/users/items/containers 与 gen_random_uuid()；不依赖业务代码。

-- ---------------------------------------------------------------------------
-- 1. 码格式函数（与 packages/shared/src/pure/label-code.ts 同语义，golden 向量共用）。
-- ---------------------------------------------------------------------------

-- Luhn mod 10 变体：body = 家庭4位 + 类型1位 + 序列6位（11 位十进制）。
-- 自最右位向左、最右位 ×2、之后每隔一位 ×2，双倍后 >9 减 9，求和 S，check = (10 − S % 10) % 10。
CREATE OR REPLACE FUNCTION gw_label_check_digit(body text) RETURNS integer
  LANGUAGE plpgsql IMMUTABLE STRICT AS $$
DECLARE
  index integer;
  position integer := 1;
  digit integer;
  sum integer := 0;
BEGIN
  IF body !~ '^[0-9]{11}$' THEN
    RETURN -1;
  END IF;
  FOR index IN REVERSE 11..1 LOOP
    digit := substr(body, index, 1)::integer;
    IF position % 2 = 1 THEN
      digit := digit * 2;
      IF digit > 9 THEN
        digit := digit - 9;
      END IF;
    END IF;
    sum := sum + digit;
    position := position + 1;
  END LOOP;
  RETURN (10 - (sum % 10)) % 10;
END;
$$;

-- 规范化码串：GW-{家庭4位}-{类型1位}{序列6位}-{校验位}。
CREATE OR REPLACE FUNCTION gw_label_format(namespace char(4), code_type smallint, serial integer)
  RETURNS text LANGUAGE plpgsql IMMUTABLE STRICT AS $$
DECLARE
  body text;
BEGIN
  body := namespace::text || code_type::text || lpad(serial::text, 6, '0');
  RETURN 'GW-' || namespace::text || '-' || code_type::text || lpad(serial::text, 6, '0')
    || '-' || gw_label_check_digit(body)::text;
END;
$$;

-- ---------------------------------------------------------------------------
-- 2. 五张表。约束显式命名（pk_/fk_/uq_/ck_/ix_），时间列 timestamptz NOT NULL DEFAULT now()。
-- ---------------------------------------------------------------------------

-- 家庭命名空间 + 序列计数器：前缀全局唯一、不轮换、不复用；1000000 为耗尽哨兵。
CREATE TABLE IF NOT EXISTS code_namespaces (
  id uuid NOT NULL,
  family_id uuid NOT NULL,
  prefix char(4) NOT NULL,
  next_item_serial integer NOT NULL DEFAULT 1,
  next_container_serial integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT pk_code_namespaces PRIMARY KEY (id),
  CONSTRAINT fk_code_namespaces_family FOREIGN KEY (family_id) REFERENCES families (id) ON DELETE CASCADE,
  CONSTRAINT uq_code_namespaces_family UNIQUE (family_id),
  CONSTRAINT uq_code_namespaces_prefix UNIQUE (prefix),
  CONSTRAINT ck_code_namespaces_prefix CHECK (prefix::text ~ '^[0-9]{4}$'),
  CONSTRAINT ck_code_namespaces_next_item_serial CHECK (next_item_serial BETWEEN 1 AND 1000000),
  CONSTRAINT ck_code_namespaces_next_container_serial CHECK (next_container_serial BETWEEN 1 AND 1000000)
);

-- 码实例：只增状态；码串由 CHECK 重算校验，唯一约束保证永不复用。
CREATE TABLE IF NOT EXISTS codes (
  id uuid NOT NULL,
  family_id uuid NOT NULL,
  namespace char(4) NOT NULL,
  type smallint NOT NULL,
  serial integer NOT NULL,
  code text NOT NULL,
  state text NOT NULL DEFAULT 'active',
  retired_at timestamptz,
  retired_reason text,
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT pk_codes PRIMARY KEY (id),
  CONSTRAINT fk_codes_family FOREIGN KEY (family_id) REFERENCES families (id) ON DELETE CASCADE,
  CONSTRAINT uq_codes_code UNIQUE (code),
  CONSTRAINT uq_codes_ns_type_serial UNIQUE (namespace, type, serial),
  CONSTRAINT uq_codes_id_family UNIQUE (id, family_id),
  CONSTRAINT ck_codes_code_format CHECK (code = gw_label_format(namespace, type, serial)),
  CONSTRAINT ck_codes_type CHECK (type IN (1, 2)),
  CONSTRAINT ck_codes_serial CHECK (serial BETWEEN 1 AND 999999),
  CONSTRAINT ck_codes_state CHECK (state IN ('active', 'retired')),
  CONSTRAINT ck_codes_retired_pair CHECK ((retired_at IS NULL) = (retired_reason IS NULL)),
  CONSTRAINT ck_codes_retired_reason CHECK (
    retired_reason IS NULL
    OR retired_reason IN ('label_lost', 'label_damaged', 'manual', 'replaced_by_transfer', 'entity_purged')
  ),
  CONSTRAINT ck_codes_retired_consistent CHECK (
    (state = 'retired' AND retired_at IS NOT NULL AND retired_reason IS NOT NULL)
    OR (state = 'active' AND retired_at IS NULL AND retired_reason IS NULL)
  ),
  CONSTRAINT ck_codes_version CHECK (version > 0)
);

CREATE INDEX IF NOT EXISTS ix_codes_family_state_created
  ON codes (family_id, state, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS ix_codes_family_created
  ON codes (family_id, created_at DESC, id DESC);

-- 绑定历史：只关闭不删除；每码/每实体各至多一个开放绑定（部分唯一索引）。
CREATE TABLE IF NOT EXISTS code_bindings (
  id uuid NOT NULL,
  family_id uuid NOT NULL,
  code_id uuid NOT NULL,
  entity_type text NOT NULL,
  entity_id uuid NOT NULL,
  entity_name_snapshot text NOT NULL,
  bound_at timestamptz NOT NULL DEFAULT now(),
  unbound_at timestamptz,
  close_reason text,
  actor_user_id uuid,
  CONSTRAINT pk_code_bindings PRIMARY KEY (id),
  CONSTRAINT fk_code_bindings_family FOREIGN KEY (family_id) REFERENCES families (id) ON DELETE CASCADE,
  CONSTRAINT fk_code_bindings_code FOREIGN KEY (code_id, family_id)
    REFERENCES codes (id, family_id) ON DELETE RESTRICT,
  CONSTRAINT fk_code_bindings_actor FOREIGN KEY (actor_user_id) REFERENCES users (id) ON DELETE SET NULL,
  CONSTRAINT ck_code_bindings_entity_type CHECK (entity_type IN ('item', 'container')),
  CONSTRAINT ck_code_bindings_time CHECK ((unbound_at IS NULL) = (close_reason IS NULL)),
  CONSTRAINT ck_code_bindings_close_reason CHECK (
    close_reason IS NULL OR close_reason IN ('transferred', 'retired', 'entity_purged')
  )
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_code_bindings_open_code
  ON code_bindings (code_id) WHERE unbound_at IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_code_bindings_open_entity
  ON code_bindings (entity_type, entity_id) WHERE unbound_at IS NULL;
CREATE INDEX IF NOT EXISTS ix_code_bindings_code_bound
  ON code_bindings (code_id, bound_at DESC);
CREATE INDEX IF NOT EXISTS ix_code_bindings_entity
  ON code_bindings (entity_type, entity_id);
CREATE INDEX IF NOT EXISTS ix_code_bindings_family
  ON code_bindings (family_id, bound_at DESC);
-- 外键首列索引（全局迁移检查：外键首列必须有索引；部分索引即可满足回指查询）。
CREATE INDEX IF NOT EXISTS ix_code_bindings_actor
  ON code_bindings (actor_user_id) WHERE actor_user_id IS NOT NULL;

-- 模板：原地编辑（无版本）；family_id NULL = 系统模板（只读）；每家庭每 kind 至多一个默认。
CREATE TABLE IF NOT EXISTS label_templates (
  id uuid NOT NULL,
  family_id uuid,
  kind text NOT NULL,
  name text NOT NULL,
  spec jsonb NOT NULL,
  is_default boolean NOT NULL DEFAULT false,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT pk_label_templates PRIMARY KEY (id),
  CONSTRAINT fk_label_templates_family FOREIGN KEY (family_id) REFERENCES families (id) ON DELETE CASCADE,
  CONSTRAINT fk_label_templates_created_by FOREIGN KEY (created_by) REFERENCES users (id) ON DELETE SET NULL,
  CONSTRAINT ck_label_templates_kind CHECK (kind IN ('item', 'container')),
  CONSTRAINT ck_label_templates_name CHECK (char_length(name) BETWEEN 1 AND 60),
  CONSTRAINT ck_label_templates_default CHECK (NOT is_default OR family_id IS NOT NULL),
  CONSTRAINT ck_label_templates_spec CHECK (jsonb_typeof(spec) = 'object')
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_label_templates_family_name
  ON label_templates (family_id, name) NULLS NOT DISTINCT;
CREATE UNIQUE INDEX IF NOT EXISTS uq_label_templates_default
  ON label_templates (family_id, kind) WHERE is_default AND family_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS ix_label_templates_family_kind
  ON label_templates (family_id, kind, updated_at DESC);
CREATE INDEX IF NOT EXISTS ix_label_templates_created_by
  ON label_templates (created_by) WHERE created_by IS NOT NULL;

-- 打印动作记录：只追加；逐码快照冻结；code_id 复合外键 RESTRICT 保护历史。
CREATE TABLE IF NOT EXISTS label_prints (
  id uuid NOT NULL,
  family_id uuid NOT NULL,
  code_id uuid NOT NULL,
  template_id uuid,
  template_name_snapshot text NOT NULL,
  template_snapshot jsonb NOT NULL,
  entity_type text NOT NULL,
  entity_id uuid NOT NULL,
  entity_name_snapshot text NOT NULL,
  fields_snapshot jsonb NOT NULL,
  action text NOT NULL,
  variant text NOT NULL,
  width_dots integer NOT NULL,
  height_dots integer NOT NULL,
  render_key text NOT NULL,
  renderer_version text NOT NULL,
  actor_user_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT pk_label_prints PRIMARY KEY (id),
  CONSTRAINT fk_label_prints_family FOREIGN KEY (family_id) REFERENCES families (id) ON DELETE CASCADE,
  CONSTRAINT fk_label_prints_code FOREIGN KEY (code_id, family_id)
    REFERENCES codes (id, family_id) ON DELETE RESTRICT,
  CONSTRAINT fk_label_prints_template FOREIGN KEY (template_id)
    REFERENCES label_templates (id) ON DELETE SET NULL,
  CONSTRAINT fk_label_prints_actor FOREIGN KEY (actor_user_id) REFERENCES users (id) ON DELETE SET NULL,
  CONSTRAINT ck_label_prints_entity_type CHECK (entity_type IN ('item', 'container')),
  CONSTRAINT ck_label_prints_action CHECK (action IN ('exported', 'shared', 'stuck')),
  CONSTRAINT ck_label_prints_variant CHECK (variant IN ('png_1x', 'png_2x', 'label_pdf', 'batch_pdf')),
  CONSTRAINT ck_label_prints_size CHECK (width_dots > 0 AND height_dots > 0),
  CONSTRAINT ck_label_prints_snapshot CHECK (
    jsonb_typeof(template_snapshot) = 'object' AND jsonb_typeof(fields_snapshot) = 'object'
  )
);

CREATE INDEX IF NOT EXISTS ix_label_prints_code_created
  ON label_prints (code_id, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS ix_label_prints_family_created
  ON label_prints (family_id, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS ix_label_prints_entity_created
  ON label_prints (entity_type, entity_id, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS ix_label_prints_template
  ON label_prints (template_id) WHERE template_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS ix_label_prints_actor
  ON label_prints (actor_user_id) WHERE actor_user_id IS NOT NULL;

-- ---------------------------------------------------------------------------
-- 3. 实体硬删触发器：关闭开放绑定 + 退役对应 active 码（幂等；软删不触发）。
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION gw_retire_codes_for_deleted_entity() RETURNS trigger
  LANGUAGE plpgsql AS $$
DECLARE
  v_entity_type text;
BEGIN
  v_entity_type := CASE TG_TABLE_NAME
    WHEN 'items' THEN 'item'
    WHEN 'containers' THEN 'container'
    ELSE NULL
  END;
  IF v_entity_type IS NULL THEN
    RETURN OLD;
  END IF;

  -- 同一语句内先关闭本条实体的开放绑定，再用 RETURNING 精确退役刚关闭的码，避免误伤历史码。
  WITH closed AS (
    UPDATE code_bindings
       SET unbound_at = now(),
           close_reason = 'entity_purged'
     WHERE entity_type = v_entity_type
       AND entity_id = OLD.id
       AND unbound_at IS NULL
    RETURNING code_id
  )
  UPDATE codes
     SET state = 'retired',
         retired_at = now(),
         retired_reason = 'entity_purged',
         version = version + 1,
         updated_at = now()
   WHERE id IN (SELECT code_id FROM closed)
     AND state = 'active';

  RETURN OLD;
END;
$$;

DROP TRIGGER IF EXISTS trg_items_retire_codes ON items;
CREATE TRIGGER trg_items_retire_codes
  AFTER DELETE ON items
  FOR EACH ROW EXECUTE FUNCTION gw_retire_codes_for_deleted_entity();

DROP TRIGGER IF EXISTS trg_containers_retire_codes ON containers;
CREATE TRIGGER trg_containers_retire_codes
  AFTER DELETE ON containers
  FOR EACH ROW EXECUTE FUNCTION gw_retire_codes_for_deleted_entity();

-- ---------------------------------------------------------------------------
-- 4. 回填命名空间：按 families.created_at, id 升序确定性分配 4 位前缀（1000 起，允许跳号）。
-- ---------------------------------------------------------------------------
INSERT INTO code_namespaces (id, family_id, prefix, next_item_serial, next_container_serial)
SELECT gen_random_uuid(),
       ranked.family_id,
       lpad((1000 + ((ranked.row_no - 1) % 9000))::text, 4, '0'),
       1,
       1
FROM (
  SELECT f.id AS family_id,
         row_number() OVER (ORDER BY f.created_at, f.id) AS row_no
  FROM families f
  WHERE NOT EXISTS (SELECT 1 FROM code_namespaces n WHERE n.family_id = f.id)
) AS ranked;

-- ---------------------------------------------------------------------------
-- 5. 回填码与绑定：为迁移时已存在的物品/收纳盒（含回收站软删行）发码并开绑定。
--    序列在家庭 + 类型内按 created_at, id 从 1 递增；绑定名称快照取实体当前 name。
--    已存在开放绑定的实体跳过（幂等复跑 0 行）；回填不写 label_prints、不改实体列。
-- ---------------------------------------------------------------------------
WITH entity_rows AS (
  SELECT 'item'::text AS entity_type, i.family_id, i.id AS entity_id, i.name, i.created_at
  FROM items i
  WHERE NOT EXISTS (
    SELECT 1 FROM code_bindings b
    WHERE b.entity_type = 'item' AND b.entity_id = i.id AND b.unbound_at IS NULL
  )
  UNION ALL
  SELECT 'container'::text, c.family_id, c.id, c.name, c.created_at
  FROM containers c
  WHERE NOT EXISTS (
    SELECT 1 FROM code_bindings b
    WHERE b.entity_type = 'container' AND b.entity_id = c.id AND b.unbound_at IS NULL
  )
),
numbered AS (
  SELECT e.*,
         row_number() OVER (
           PARTITION BY e.family_id, e.entity_type
           ORDER BY e.created_at, e.entity_id
         ) AS serial
  FROM entity_rows e
),
inserted_codes AS (
  INSERT INTO codes (id, family_id, namespace, type, serial, code, state)
  SELECT gen_random_uuid(),
         n.family_id,
         ns.prefix,
         (CASE n.entity_type WHEN 'item' THEN 1 ELSE 2 END)::smallint,
         n.serial::integer,
         gw_label_format(ns.prefix, (CASE n.entity_type WHEN 'item' THEN 1 ELSE 2 END)::smallint, n.serial::integer),
         'active'
  FROM numbered n
  JOIN code_namespaces ns ON ns.family_id = n.family_id
  RETURNING id, family_id, type, serial
)
INSERT INTO code_bindings (id, family_id, code_id, entity_type, entity_id, entity_name_snapshot)
SELECT gen_random_uuid(), n.family_id, ic.id, n.entity_type, n.entity_id, n.name
FROM numbered n
JOIN code_namespaces ns ON ns.family_id = n.family_id
JOIN inserted_codes ic
  ON ic.family_id = n.family_id
 AND ic.type = (CASE n.entity_type WHEN 'item' THEN 1 ELSE 2 END)::smallint
 AND ic.serial = n.serial::integer;

-- 计数器置为该家庭该类型 MAX(serial)+1（含历史已退役码；断号允许、永不回收）。
UPDATE code_namespaces ns
   SET next_item_serial = GREATEST(
         ns.next_item_serial,
         COALESCE((SELECT max(c.serial) + 1 FROM codes c WHERE c.family_id = ns.family_id AND c.type = 1), 1)
       ),
       next_container_serial = GREATEST(
         ns.next_container_serial,
         COALESCE((SELECT max(c.serial) + 1 FROM codes c WHERE c.family_id = ns.family_id AND c.type = 2), 1)
       ),
       updated_at = now();

-- ---------------------------------------------------------------------------
-- 6. 系统模板：标准 40×30 两套（item / container），family_id NULL、只读、不设默认。
--    spec 与 packages/shared/src/schemas/labels.ts 的默认结构一致（整数 dots + 内嵌 media）。
--    container 的 meta 默认开启（件数）；item 的 meta 默认关闭（家庭名属隐私）。
-- ---------------------------------------------------------------------------
INSERT INTO label_templates (id, family_id, kind, name, spec, is_default, created_by)
VALUES
  (
    'a1b2c3d4-0001-4000-8000-000000002801',
    NULL,
    'item',
    'item-standard-40x30',
    '{
      "format": 1,
      "dpi": 203,
      "kind": "item",
      "layout": "standard",
      "size": { "widthDots": 320, "heightDots": 240 },
      "media": {
        "presetId": "media-40x30-gap",
        "paper": "gap",
        "material": "thermal",
        "print": { "widthMm": 40.0, "heightMm": 30.0, "widthCorrectionPermille": 0, "heightCorrectionPermille": 0 },
        "offsetDots": { "x": 0, "y": 0 },
        "calibratedAt": null,
        "note": ""
      },
      "fields": {
        "name": { "enabled": true, "sizePt": 7, "maxLines": 3, "align": "left" },
        "location": { "enabled": true, "sizePt": 6, "maxLines": 2, "align": "left" },
        "meta": { "enabled": false, "sizePt": 5.5 },
        "footer": { "enabled": false, "text": "", "sizePt": 5.5 },
        "separator": false
      }
    }'::jsonb,
    false,
    NULL
  ),
  (
    'a1b2c3d4-0002-4000-8000-000000002802',
    NULL,
    'container',
    'container-standard-40x30',
    '{
      "format": 1,
      "dpi": 203,
      "kind": "container",
      "layout": "standard",
      "size": { "widthDots": 320, "heightDots": 240 },
      "media": {
        "presetId": "media-40x30-gap",
        "paper": "gap",
        "material": "thermal",
        "print": { "widthMm": 40.0, "heightMm": 30.0, "widthCorrectionPermille": 0, "heightCorrectionPermille": 0 },
        "offsetDots": { "x": 0, "y": 0 },
        "calibratedAt": null,
        "note": ""
      },
      "fields": {
        "name": { "enabled": true, "sizePt": 7, "maxLines": 3, "align": "left" },
        "location": { "enabled": true, "sizePt": 6, "maxLines": 2, "align": "left" },
        "meta": { "enabled": true, "sizePt": 5.5 },
        "footer": { "enabled": false, "text": "", "sizePt": 5.5 },
        "separator": false
      }
    }'::jsonb,
    false,
    NULL
  )
ON CONFLICT DO NOTHING;
