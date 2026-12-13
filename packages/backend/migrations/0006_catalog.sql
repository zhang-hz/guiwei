-- 0006 商品目录与模型条目（catalog 模块拥有的表）。
--
-- 初始迁移拆分规则（B-02）：不写跨表 REFERENCES；外键统一在 0009 添加。
-- 关键语义（data-and-api.md §4.8）：
-- - 模型发布状态的唯一载体是 catalog_entries.status；model_documents.status 不表达发布。
-- - 系统条目的 family_id 为 NULL；家庭条目必须非空，由 CHECK ((scope='family') = (family_id IS NOT NULL)) 约束。
-- - 唯一索引含可空列时使用 NULLS NOT DISTINCT（catalog_snapshots 的系统快照 family_id=NULL）。
--
-- 权威 DDL：docs/architecture/implementation/data-and-api.md §4.5。

CREATE TABLE IF NOT EXISTS catalog_products (
  id uuid PRIMARY KEY,
  scope text NOT NULL CHECK (scope IN ('system', 'family', 'third_party_cache')),
  family_id uuid NULL,
  name text NOT NULL,
  brand text NULL,
  category text NULL,
  specs jsonb NOT NULL DEFAULT '[]'::jsonb,
  packaging jsonb NULL,
  shape text NULL,
  color text NULL,
  size_cm jsonb NULL,
  suggested_stock numeric(12, 2) NULL,
  suggested_place text NULL,
  tags text[] NOT NULL DEFAULT '{}',
  source_ref text NULL,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'deprecated', 'merged')),
  merged_into_id uuid NULL,
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((scope = 'family') = (family_id IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS ix_catalog_products_family
  ON catalog_products (family_id, status) WHERE family_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS product_barcodes (
  id uuid PRIMARY KEY,
  barcode text NOT NULL CHECK (barcode ~ '^[0-9]{8,14}$'),
  product_id uuid NOT NULL,
  is_primary boolean NOT NULL DEFAULT true,
  UNIQUE (barcode, product_id)
);
CREATE INDEX IF NOT EXISTS ix_product_barcodes_barcode ON product_barcodes (barcode);

CREATE TABLE IF NOT EXISTS catalog_lookup_cache (
  barcode text NOT NULL,
  source text NOT NULL,
  payload jsonb NOT NULL,
  fetched_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  PRIMARY KEY (barcode, source)
);

-- 模型条目：发布状态的唯一载体（ADR-142）；与模型文档解耦，通过 (model_id, model_revision) 引用。
CREATE TABLE IF NOT EXISTS catalog_entries (
  id uuid PRIMARY KEY,
  family_id uuid NULL,
  scope text NOT NULL CHECK (scope IN ('system', 'family')),
  name text NOT NULL,
  aliases jsonb NOT NULL DEFAULT '[]'::jsonb,
  category text NOT NULL,
  shape_category text NULL,
  model_id uuid NULL,
  model_revision integer NULL,
  tags text[] NOT NULL DEFAULT '{}',
  default_dims_cm jsonb NULL,
  packaging_of uuid NULL,
  status text NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft', 'validated', 'in_review', 'approved', 'published', 'deprecated', 'archived', 'rejected')),
  cover_file_id uuid NULL,
  license jsonb NULL,
  credit text NULL,
  review jsonb NULL,
  preview_confirmed_at timestamptz NULL,
  preview_confirmed_by uuid NULL,
  published_at timestamptz NULL,
  published_by uuid NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz NULL,
  CHECK ((scope = 'family') = (family_id IS NOT NULL)),
  CHECK ((model_id IS NULL) = (model_revision IS NULL))
);
CREATE INDEX IF NOT EXISTS ix_catalog_entries_scope_status
  ON catalog_entries (scope, status) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS ix_catalog_entries_family
  ON catalog_entries (family_id, status) WHERE family_id IS NOT NULL AND deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS ix_catalog_entries_model
  ON catalog_entries (model_id, model_revision) WHERE model_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS catalog_snapshots (
  id uuid PRIMARY KEY,
  scope text NOT NULL CHECK (scope IN ('system', 'family')),
  family_id uuid NULL,
  version integer NOT NULL,
  status text NOT NULL DEFAULT 'published' CHECK (status IN ('published', 'superseded')),
  entry_count integer NOT NULL DEFAULT 0 CHECK (entry_count >= 0),
  manifest_hash bytea NOT NULL,
  published_by uuid NULL,
  published_at timestamptz NOT NULL DEFAULT now(),
  superseded_at timestamptz NULL,
  note text NULL,
  CHECK ((scope = 'family') = (family_id IS NOT NULL))
);
-- 同一 scope/family 的版本号唯一；系统快照 family_id=NULL 也受唯一约束。
CREATE UNIQUE INDEX IF NOT EXISTS uq_catalog_snapshots_version
  ON catalog_snapshots (scope, family_id, version) NULLS NOT DISTINCT;
-- 同一 scope/family 同时只有一份 published 快照。
CREATE UNIQUE INDEX IF NOT EXISTS uq_catalog_snapshots_current
  ON catalog_snapshots (scope, family_id) NULLS NOT DISTINCT
  WHERE status = 'published';

CREATE TABLE IF NOT EXISTS catalog_snapshot_entries (
  snapshot_id uuid NOT NULL,
  catalog_entry_id uuid NOT NULL,
  model_id uuid NOT NULL,
  model_revision integer NOT NULL,
  sort_order integer NOT NULL DEFAULT 0,
  manifest jsonb NOT NULL DEFAULT '{}'::jsonb,
  PRIMARY KEY (snapshot_id, catalog_entry_id)
);
