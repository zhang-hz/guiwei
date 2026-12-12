-- 0005 检索索引（search 模块拥有的表）。
--
-- 初始迁移拆分规则（B-02）：不写跨表 REFERENCES；item_id/family_id 的外键在 0009 添加。
-- embedding 列与 HNSW 索引不进入本迁移：EMBEDDING_ENABLED=1 时由 0011_search_embedding.sql 条件添加（B-03），
-- 关闭时列不存在，检索代码按能力开关降级（不静默降级：响应返回 mode/fallback）。
-- tsv 由索引任务写入（名称+别名+拼音+分类+路径的组合），此处只约束结构与索引。
--
-- 权威 DDL：docs/architecture/implementation/data-and-api.md §4.4。

CREATE TABLE IF NOT EXISTS item_search_index (
  item_id uuid PRIMARY KEY,
  family_id uuid NOT NULL,
  name text NOT NULL,
  aliases text[] NOT NULL DEFAULT '{}',
  pinyin_full text NOT NULL DEFAULT '',
  pinyin_initials text NOT NULL DEFAULT '',
  category_path text NULL,
  tags text[] NOT NULL DEFAULT '{}',
  location_path text NOT NULL DEFAULT '',
  note_text text NULL,
  search_text text NOT NULL DEFAULT '',
  tsv tsvector NOT NULL,
  item_version integer NOT NULL DEFAULT 1,
  index_version integer NOT NULL DEFAULT 1,
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz NULL
);
CREATE INDEX IF NOT EXISTS ix_search_tsv ON item_search_index USING gin (tsv);
CREATE INDEX IF NOT EXISTS ix_search_text_trgm ON item_search_index USING gin (search_text gin_trgm_ops);
CREATE INDEX IF NOT EXISTS ix_search_family_updated ON item_search_index (family_id, updated_at);
CREATE INDEX IF NOT EXISTS ix_search_family_deleted ON item_search_index (family_id, deleted_at);
