-- 0004 物品、照片、事件、标签、借还、库存与批次（items / inventory 模块拥有的表）。
--
-- 初始迁移拆分规则（B-02）：不写跨表 REFERENCES；外键统一在 0009 添加。
-- 关键语义（实现时必须保持，见 data-and-api.md §4.8）：
-- - 位置唯一：items 的 cell_id 与 container_id 互斥，二者皆空即「待归位」（派生状态，不写状态列）。
-- - 容量只展示：任何表都没有「容量占用」列；capacity_points 只是配置/估算值。
-- - 库存不变量：item_inventory.remaining ≤ total，批次 quantity 为整数件；流水只追加。
-- - 收藏按成员（ADR-145）：item_favorites 主键 (member_id, item_id)。
--
-- 权威 DDL：docs/architecture/implementation/data-and-api.md §4.3。

CREATE TABLE IF NOT EXISTS categories (
  id uuid PRIMARY KEY,
  family_id uuid NULL,
  parent_id uuid NULL,
  name text NOT NULL,
  icon text NULL,
  color text NULL,
  sort_order integer NOT NULL DEFAULT 0,
  is_system boolean NOT NULL DEFAULT false,
  UNIQUE NULLS NOT DISTINCT (family_id, parent_id, name)
);

CREATE TABLE IF NOT EXISTS items (
  id uuid PRIMARY KEY,
  family_id uuid NOT NULL,
  cabinet_id uuid NULL,
  cell_id uuid NULL,
  container_id uuid NULL,
  name text NOT NULL,
  description text NULL,
  category_id uuid NULL,
  quantity numeric(10, 2) NOT NULL DEFAULT 1 CHECK (quantity > 0 AND quantity = trunc(quantity)),
  unit text NOT NULL DEFAULT '件',
  status text NOT NULL DEFAULT 'stored'
    CHECK (status IN ('stored', 'lent', 'lost', 'discarded', 'donated', 'wishlist')),
  brand text NULL,
  barcode text NULL,
  color text NULL,
  material text NULL,
  dimensions_cm jsonb NULL,
  attributes jsonb NOT NULL DEFAULT '{}'::jsonb,
  packaging jsonb NULL,
  specs jsonb NOT NULL DEFAULT '[]'::jsonb,
  purchase_date date NULL,
  purchase_price_cents integer NULL CHECK (purchase_price_cents >= 0),
  currency text NULL DEFAULT 'CNY',
  warranty_until date NULL,
  expires_at date NULL,
  model_id uuid NULL,
  model_revision integer NULL,
  model_override jsonb NOT NULL DEFAULT '{}'::jsonb,
  sort_order integer NOT NULL DEFAULT 0,
  last_used_at timestamptz NULL,
  last_moved_at timestamptz NULL,
  split_from_item_id uuid NULL,
  version integer NOT NULL DEFAULT 1,
  created_by uuid NULL,
  updated_by uuid NULL,
  deleted_by uuid NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz NULL,
  CHECK (NOT (cell_id IS NOT NULL AND container_id IS NOT NULL)),
  CHECK ((model_id IS NULL) = (model_revision IS NULL))
);
CREATE INDEX IF NOT EXISTS ix_items_family ON items (family_id) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS ix_items_family_updated
  ON items (family_id, updated_at DESC, id DESC) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS ix_items_cell
  ON items (cell_id) WHERE cell_id IS NOT NULL AND deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS ix_items_container
  ON items (container_id) WHERE container_id IS NOT NULL AND deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS ix_items_cabinet
  ON items (cabinet_id) WHERE cabinet_id IS NOT NULL AND deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS ix_items_inbox
  ON items (family_id)
  WHERE cell_id IS NULL AND container_id IS NULL AND deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS ix_items_barcode ON items (barcode) WHERE barcode IS NOT NULL;
CREATE INDEX IF NOT EXISTS ix_items_model ON items (model_id, model_revision) WHERE model_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS ix_items_last_moved
  ON items (family_id, last_moved_at DESC) WHERE last_moved_at IS NOT NULL;
CREATE INDEX IF NOT EXISTS ix_items_name_trgm ON items USING gin (name gin_trgm_ops);

CREATE TABLE IF NOT EXISTS item_photos (
  id uuid PRIMARY KEY,
  family_id uuid NOT NULL,
  item_id uuid NOT NULL,
  file_id uuid NOT NULL,
  sort_order integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (item_id, file_id)
);
CREATE INDEX IF NOT EXISTS ix_item_photos_item ON item_photos (item_id, sort_order);

CREATE TABLE IF NOT EXISTS item_moves (
  id uuid PRIMARY KEY,
  family_id uuid NOT NULL,
  item_id uuid NOT NULL,
  from_state jsonb NOT NULL,
  to_state jsonb NOT NULL,
  reason text NOT NULL
    CHECK (reason IN ('move', 'structure_migration', 'container_delete', 'split', 'inbox_restore', 'bulk_import')),
  actor_user_id uuid NULL,
  request_id text NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ix_item_moves_item ON item_moves (item_id, created_at DESC);
CREATE INDEX IF NOT EXISTS ix_item_moves_family ON item_moves (family_id, created_at DESC);

-- 物品非位置事件（只追加）：应用层禁止 UPDATE/DELETE。
CREATE TABLE IF NOT EXISTS item_events (
  id uuid PRIMARY KEY,
  family_id uuid NOT NULL,
  item_id uuid NOT NULL,
  event_type text NOT NULL
    CHECK (event_type IN ('created', 'status_changed', 'model_changed', 'lot_changed', 'inventory_changed')),
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  actor_user_id uuid NULL,
  request_id text NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ix_item_events_item ON item_events (item_id, created_at DESC);
CREATE INDEX IF NOT EXISTS ix_item_events_family ON item_events (family_id, created_at DESC);
CREATE INDEX IF NOT EXISTS ix_item_events_type ON item_events (event_type, created_at DESC);

CREATE TABLE IF NOT EXISTS tags (
  id uuid PRIMARY KEY,
  family_id uuid NOT NULL,
  name text NOT NULL,
  color text NULL,
  UNIQUE (family_id, name)
);

CREATE TABLE IF NOT EXISTS item_tags (
  item_id uuid NOT NULL,
  tag_id uuid NOT NULL,
  PRIMARY KEY (item_id, tag_id)
);

CREATE TABLE IF NOT EXISTS borrow_records (
  id uuid PRIMARY KEY,
  family_id uuid NOT NULL,
  item_id uuid NOT NULL,
  borrower_member_id uuid NULL,
  borrower_name text NULL,
  quantity numeric(10, 2) NOT NULL DEFAULT 1 CHECK (quantity > 0),
  out_at timestamptz NOT NULL DEFAULT now(),
  due_at timestamptz NULL,
  returned_at timestamptz NULL,
  note text NULL,
  CHECK (borrower_member_id IS NOT NULL OR borrower_name IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS ix_borrow_records_item ON borrow_records (item_id, out_at DESC);

-- 库存聚合：remaining 与批次汇总一致；remaining ≤ total 由 CHECK 在行级兜底。
CREATE TABLE IF NOT EXISTS item_inventory (
  id uuid PRIMARY KEY,
  family_id uuid NOT NULL,
  item_id uuid NOT NULL UNIQUE,
  total numeric(12, 2) NOT NULL CHECK (total >= 0 AND total = trunc(total)),
  remaining numeric(12, 2) NOT NULL
    CHECK (remaining >= 0 AND remaining = trunc(remaining) AND remaining <= total),
  unit text NOT NULL,
  low_threshold numeric(12, 2) NULL
    CHECK (low_threshold >= 0 AND low_threshold = trunc(low_threshold)),
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ix_item_inventory_family ON item_inventory (family_id);

-- 批次对所有物品开放（ADR-140）；唯一键含可空列，使用 NULLS NOT DISTINCT（PG15+）。
CREATE TABLE IF NOT EXISTS item_lots (
  id uuid PRIMARY KEY,
  family_id uuid NOT NULL,
  item_id uuid NOT NULL,
  batch_no text NULL,
  expires_at date NULL,
  quantity numeric(12, 2) NOT NULL CHECK (quantity > 0 AND quantity = trunc(quantity)),
  note text NULL,
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE NULLS NOT DISTINCT (item_id, batch_no, expires_at)
);
CREATE INDEX IF NOT EXISTS ix_item_lots_item ON item_lots (item_id, expires_at NULLS LAST);
CREATE INDEX IF NOT EXISTS ix_item_lots_family_expiry
  ON item_lots (family_id, expires_at) WHERE expires_at IS NOT NULL;

-- 只追加流水；跨批次取用共享同一 request_id 以支持幂等与对账。
CREATE TABLE IF NOT EXISTS stock_logs (
  id uuid PRIMARY KEY,
  family_id uuid NOT NULL,
  item_id uuid NOT NULL,
  inventory_id uuid NOT NULL,
  action text NOT NULL CHECK (action IN ('in', 'out', 'adjust')),
  amount numeric(12, 2) NOT NULL CHECK (amount <> 0),
  note text NULL,
  request_id text NOT NULL,
  by_member_id uuid NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ix_stock_logs_item ON stock_logs (item_id, created_at DESC);
CREATE INDEX IF NOT EXISTS ix_stock_logs_family ON stock_logs (family_id, created_at DESC);
CREATE INDEX IF NOT EXISTS ix_stock_logs_request ON stock_logs (request_id);

-- 收藏按成员（ADR-145）；items 表不再持有 is_favorite。
CREATE TABLE IF NOT EXISTS item_favorites (
  member_id uuid NOT NULL,
  item_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (member_id, item_id)
);
CREATE INDEX IF NOT EXISTS ix_item_favorites_item ON item_favorites (item_id);
