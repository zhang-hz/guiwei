-- 集成测试专用数据库：与开发库 guiwei_dev 分离，避免测试数据污染开发数据。
-- 属主取初始化时的 POSTGRES_USER，不硬编码角色名；已存在时跳过，保证脚本可重放。
SELECT 'CREATE DATABASE guiwei_test OWNER ' || quote_ident(current_user)
WHERE NOT EXISTS (SELECT 1 FROM pg_database WHERE datname = 'guiwei_test')
\gexec
