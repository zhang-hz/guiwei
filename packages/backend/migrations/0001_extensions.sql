-- 0001 扩展：身份与检索依赖的数据库扩展。
--
-- citext：登录标识/邮箱大小写不敏感（users.login_id、users.email）。
-- pg_trgm：物品名称与检索文本的模糊匹配（items.name、item_search_index.search_text）的 GIN 索引。
-- vector 不在此安装：语义检索默认关闭，由 0011_search_embedding.sql 条件迁移创建（B-03）。
-- 扩展按其默认 schema 安装；空库迁移测试要求本脚本在 PostgreSQL 15+ 上可重复执行。

CREATE EXTENSION IF NOT EXISTS citext;
CREATE EXTENSION IF NOT EXISTS pg_trgm;
