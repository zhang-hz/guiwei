-- 0003 空间：房间、柜体、结构修订、格位与收纳盒（spaces 模块拥有的表）。
--
-- 初始迁移拆分规则（B-02）：本文件不写跨表 REFERENCES；外键统一在 0009 添加。
-- 复合唯一键 (id, family_id) 保留在表内：0009 的 (cabinet_id, family_id) / (cell_id, family_id) /
-- (container_id, family_id) 复合外键需要引用它们（B-01）。
--
-- 权威 DDL：docs/architecture/implementation/data-and-api.md §4.2。

CREATE TABLE IF NOT EXISTS rooms (
  id uuid PRIMARY KEY,
  family_id uuid NOT NULL,
  name text NOT NULL,
  icon text NULL,
  color text NULL,
  sort_order integer NOT NULL DEFAULT 0,
  cover_file_id uuid NULL,
  note text NULL,
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz NULL
);
CREATE INDEX IF NOT EXISTS ix_rooms_family
  ON rooms (family_id, sort_order) WHERE deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS cabinets (
  id uuid PRIMARY KEY,
  family_id uuid NOT NULL,
  room_id uuid NOT NULL,
  name text NOT NULL,
  template text NOT NULL CHECK (
    template IN ('wardrobe', 'drawer_unit', 'wall_cabinet', 'bookshelf', 'shoe_rack', 'custom')
  ),
  structure jsonb NOT NULL,
  structure_revision integer NOT NULL DEFAULT 1,
  generator_version integer NOT NULL DEFAULT 1,
  cover_file_id uuid NULL,
  sort_order integer NOT NULL DEFAULT 0,
  note text NULL,
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz NULL,
  UNIQUE (id, family_id)
);
CREATE INDEX IF NOT EXISTS ix_cabinets_family_room
  ON cabinets (family_id, room_id, sort_order) WHERE deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS cabinet_structure_revisions (
  id uuid PRIMARY KEY,
  family_id uuid NOT NULL,
  cabinet_id uuid NOT NULL,
  revision integer NOT NULL,
  structure_before jsonb NOT NULL,
  structure_after jsonb NOT NULL,
  migration_report jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_by uuid NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (cabinet_id, revision)
);

CREATE TABLE IF NOT EXISTS cells (
  id uuid PRIMARY KEY,
  family_id uuid NOT NULL,
  cabinet_id uuid NOT NULL,
  cell_key text NOT NULL,
  section_index integer NOT NULL,
  row_index integer NOT NULL,
  slot_index integer NOT NULL,
  kind text NOT NULL CHECK (kind IN ('shelf', 'drawer', 'hanging')),
  x numeric(6, 4) NOT NULL,
  y numeric(6, 4) NOT NULL,
  w numeric(6, 4) NOT NULL,
  h numeric(6, 4) NOT NULL,
  capacity_points numeric(5, 1) NOT NULL CHECK (capacity_points > 0),
  structure_revision integer NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz NULL,
  CHECK (x >= 0 AND y >= 0 AND w > 0 AND h > 0 AND x + w <= 1.0001 AND y + h <= 1.0001),
  UNIQUE (id, family_id)
);
-- cellKey 含柜体短 id，全局唯一（B-08）；软删后允许重建同 key。
CREATE UNIQUE INDEX IF NOT EXISTS uq_cells_key ON cells (cell_key) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS ix_cells_cabinet ON cells (cabinet_id) WHERE deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS containers (
  id uuid PRIMARY KEY,
  family_id uuid NOT NULL,
  cabinet_id uuid NOT NULL,
  cell_id uuid NULL,
  parent_container_id uuid NULL,
  kind text NOT NULL CHECK (kind IN ('box', 'basket', 'divider', 'stack')),
  name text NOT NULL,
  color text NULL,
  capacity_points numeric(5, 1) NULL CHECK (capacity_points > 0),
  compartments jsonb NOT NULL DEFAULT '{"columns":[]}'::jsonb,
  placement_layer integer NOT NULL DEFAULT 0 CHECK (placement_layer >= 0),
  placement_column integer NOT NULL DEFAULT 0 CHECK (placement_column >= 0),
  placement_units integer NOT NULL DEFAULT 1 CHECK (placement_units BETWEEN 1 AND 4),
  depth smallint NOT NULL DEFAULT 0 CHECK (depth IN (0, 1)),
  sort_order integer NOT NULL DEFAULT 0,
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz NULL,
  CHECK (NOT (cell_id IS NOT NULL AND parent_container_id IS NOT NULL)),
  CHECK ((depth = 1) = (parent_container_id IS NOT NULL)),
  UNIQUE (id, family_id)
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_containers_stack_slot
  ON containers (cell_id, placement_layer, placement_column)
  WHERE parent_container_id IS NULL AND deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS ix_containers_cabinet
  ON containers (cabinet_id) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS ix_containers_cell
  ON containers (cell_id) WHERE cell_id IS NOT NULL AND deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS ix_containers_parent
  ON containers (parent_container_id) WHERE parent_container_id IS NOT NULL AND deleted_at IS NULL;
