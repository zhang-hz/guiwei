-- 0011 语义检索条件迁移（B-03，仅 EMBEDDING_ENABLED=1 时由运行器执行）。
--
-- 条件迁移的判定在运行器层：开关关闭时本文件整体跳过、不写 schema_migrations；
-- 开关开启后才安装 pgvector、扩展 item_search_index 并建立 HNSW 索引。
-- 关闭语义：embedding 列与索引不存在，检索代码按能力开关降级为关键词模式，并返回明确的 mode/fallback。
--
-- 前置：数据库镜像必须包含 pgvector 扩展（dev 与生产使用 pgvector/pgvector:pg17）。
-- 若 CREATE EXTENSION vector 失败，迁移显式失败而不是静默降级——部署环境不满足能力前提时必须可见。
--
-- 权威文档：docs/architecture/implementation/data-and-api.md §4.4、§4.8（B-03）。

CREATE EXTENSION IF NOT EXISTS vector;

ALTER TABLE item_search_index ADD COLUMN IF NOT EXISTS embedding vector(1536);
ALTER TABLE item_search_index ADD COLUMN IF NOT EXISTS embedding_model text;

CREATE INDEX IF NOT EXISTS ix_search_embedding
  ON item_search_index USING hnsw (embedding vector_cosine_ops);
