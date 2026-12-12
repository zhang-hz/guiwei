-- 外键缺失索引补齐（数据库健壮性审计 task-197 的 57 个缺索引外键）。
--
-- 背景：PostgreSQL 不会自动为外键列建索引；父表 DELETE/UPDATE 的 FK 检查与按外键过滤的
-- 清理/统计查询会退化为全表扫描。本迁移按「审计口径：外键首列无任何索引」补齐 57 个 btree 索引。
--
-- 设计：
-- - 单列外键建单列 btree；复合外键按外键列顺序建复合 btree（前缀可服务首列查询）；
-- - 不建表达式/部分索引；不为已有等价索引的表重复创建（全部 `IF NOT EXISTS`，迁移幂等）；
-- - 索引名遵循既有 `ix_<table>_<columns>` 约定，已避让同名索引。
-- 回滚：逐条 `DROP INDEX IF EXISTS <name>;`（见文件末尾注释；无数据变更，可安全回退）。
-- 幂等：全部使用 `CREATE INDEX IF NOT EXISTS`；迁移运行器记录版本 0015，重复执行不回滚数据。

-- ai_usage
CREATE INDEX IF NOT EXISTS ix_ai_usage_run_id ON ai_usage (run_id);
CREATE INDEX IF NOT EXISTS ix_ai_usage_user_id ON ai_usage (user_id);

-- audit_logs / auth_challenges
CREATE INDEX IF NOT EXISTS ix_audit_logs_session_id ON audit_logs (session_id);
CREATE INDEX IF NOT EXISTS ix_auth_challenges_user_id ON auth_challenges (user_id);

-- 基础形状 / 借还
CREATE INDEX IF NOT EXISTS ix_base_shapes_created_by ON base_shapes (created_by);
CREATE INDEX IF NOT EXISTS ix_base_shapes_family_id ON base_shapes (family_id);
CREATE INDEX IF NOT EXISTS ix_borrow_records_borrower_member_id ON borrow_records (borrower_member_id);
CREATE INDEX IF NOT EXISTS ix_borrow_records_family_id ON borrow_records (family_id);

-- 柜体/结构/空间
CREATE INDEX IF NOT EXISTS ix_cabinets_cover_file_id ON cabinets (cover_file_id);
CREATE INDEX IF NOT EXISTS ix_cabinets_room_id ON cabinets (room_id);
CREATE INDEX IF NOT EXISTS ix_cabinet_structure_revisions_created_by ON cabinet_structure_revisions (created_by);
CREATE INDEX IF NOT EXISTS ix_cabinet_structure_revisions_family_id ON cabinet_structure_revisions (family_id);
CREATE INDEX IF NOT EXISTS ix_categories_parent_id ON categories (parent_id);
CREATE INDEX IF NOT EXISTS ix_cells_family_id ON cells (family_id);
CREATE INDEX IF NOT EXISTS ix_containers_family_id ON containers (family_id);
CREATE INDEX IF NOT EXISTS ix_rooms_cover_file_id ON rooms (cover_file_id);

-- 商品目录/快照
CREATE INDEX IF NOT EXISTS ix_catalog_entries_cover_file_id ON catalog_entries (cover_file_id);
CREATE INDEX IF NOT EXISTS ix_catalog_entries_packaging_of ON catalog_entries (packaging_of);
CREATE INDEX IF NOT EXISTS ix_catalog_entries_preview_confirmed_by ON catalog_entries (preview_confirmed_by);
CREATE INDEX IF NOT EXISTS ix_catalog_entries_published_by ON catalog_entries (published_by);
CREATE INDEX IF NOT EXISTS ix_catalog_products_merged_into_id ON catalog_products (merged_into_id);
CREATE INDEX IF NOT EXISTS ix_catalog_snapshot_entries_catalog_entry_id ON catalog_snapshot_entries (catalog_entry_id);
CREATE INDEX IF NOT EXISTS ix_catalog_snapshot_entries_model_id_model_revision ON catalog_snapshot_entries (model_id, model_revision);
CREATE INDEX IF NOT EXISTS ix_catalog_snapshots_family_id ON catalog_snapshots (family_id);
CREATE INDEX IF NOT EXISTS ix_catalog_snapshots_published_by ON catalog_snapshots (published_by);
CREATE INDEX IF NOT EXISTS ix_product_barcodes_product_id ON product_barcodes (product_id);

-- 导出/幂等/通知/推送/提醒/上传
CREATE INDEX IF NOT EXISTS ix_export_jobs_created_by ON export_jobs (created_by);
CREATE INDEX IF NOT EXISTS ix_export_jobs_file_id ON export_jobs (file_id);
CREATE INDEX IF NOT EXISTS ix_idempotency_keys_user_id ON idempotency_keys (user_id);
CREATE INDEX IF NOT EXISTS ix_notifications_member_id ON notifications (member_id);
CREATE INDEX IF NOT EXISTS ix_push_subscriptions_user_id ON push_subscriptions (user_id);
CREATE INDEX IF NOT EXISTS ix_reminders_family_id ON reminders (family_id);
CREATE INDEX IF NOT EXISTS ix_upload_sessions_family_id ON upload_sessions (family_id);
CREATE INDEX IF NOT EXISTS ix_upload_sessions_user_id ON upload_sessions (user_id);

-- 家庭/邀请/会话/用户
CREATE INDEX IF NOT EXISTS ix_families_owner_user_id ON families (owner_user_id);
CREATE INDEX IF NOT EXISTS ix_invitations_created_by ON invitations (created_by);
CREATE INDEX IF NOT EXISTS ix_sessions_active_family_id ON sessions (active_family_id);
CREATE INDEX IF NOT EXISTS ix_users_avatar_file_id ON users (avatar_file_id);

-- 物品/标签/照片/事件/移动
CREATE INDEX IF NOT EXISTS ix_items_category_id ON items (category_id);
CREATE INDEX IF NOT EXISTS ix_items_created_by ON items (created_by);
CREATE INDEX IF NOT EXISTS ix_items_deleted_by ON items (deleted_by);
CREATE INDEX IF NOT EXISTS ix_items_split_from_item_id ON items (split_from_item_id);
CREATE INDEX IF NOT EXISTS ix_items_updated_by ON items (updated_by);
CREATE INDEX IF NOT EXISTS ix_item_events_actor_user_id ON item_events (actor_user_id);
CREATE INDEX IF NOT EXISTS ix_item_moves_actor_user_id ON item_moves (actor_user_id);
CREATE INDEX IF NOT EXISTS ix_item_photos_family_id ON item_photos (family_id);
CREATE INDEX IF NOT EXISTS ix_item_photos_file_id ON item_photos (file_id);
CREATE INDEX IF NOT EXISTS ix_item_tags_tag_id ON item_tags (tag_id);

-- 库存流水
CREATE INDEX IF NOT EXISTS ix_stock_logs_by_member_id ON stock_logs (by_member_id);
CREATE INDEX IF NOT EXISTS ix_stock_logs_inventory_id ON stock_logs (inventory_id);

-- 模型文档/审查/会话
CREATE INDEX IF NOT EXISTS ix_model_documents_created_by ON model_documents (created_by);
CREATE INDEX IF NOT EXISTS ix_model_documents_thumb_file_id ON model_documents (thumb_file_id);
CREATE INDEX IF NOT EXISTS ix_model_reviews_reviewer_user_id ON model_reviews (reviewer_user_id);
CREATE INDEX IF NOT EXISTS ix_model_reviews_run_id ON model_reviews (run_id);
CREATE INDEX IF NOT EXISTS ix_model_sessions_family_id ON model_sessions (family_id);
CREATE INDEX IF NOT EXISTS ix_tool_artifacts_family_id ON tool_artifacts (family_id);
CREATE INDEX IF NOT EXISTS ix_system_memory_updated_by ON system_memory (updated_by);

-- 回滚（按需逐条执行；本迁移无数据变更）：
-- DROP INDEX IF EXISTS ix_ai_usage_run_id;
-- DROP INDEX IF EXISTS ix_ai_usage_user_id;
-- DROP INDEX IF EXISTS ix_audit_logs_session_id;
-- DROP INDEX IF EXISTS ix_auth_challenges_user_id;
-- DROP INDEX IF EXISTS ix_base_shapes_created_by;
-- DROP INDEX IF EXISTS ix_base_shapes_family_id;
-- DROP INDEX IF EXISTS ix_borrow_records_borrower_member_id;
-- DROP INDEX IF EXISTS ix_borrow_records_family_id;
-- DROP INDEX IF EXISTS ix_cabinets_cover_file_id;
-- DROP INDEX IF EXISTS ix_cabinets_room_id;
-- DROP INDEX IF EXISTS ix_cabinet_structure_revisions_created_by;
-- DROP INDEX IF EXISTS ix_cabinet_structure_revisions_family_id;
-- DROP INDEX IF EXISTS ix_categories_parent_id;
-- DROP INDEX IF EXISTS ix_cells_family_id;
-- DROP INDEX IF EXISTS ix_containers_family_id;
-- DROP INDEX IF EXISTS ix_rooms_cover_file_id;
-- DROP INDEX IF EXISTS ix_catalog_entries_cover_file_id;
-- DROP INDEX IF EXISTS ix_catalog_entries_packaging_of;
-- DROP INDEX IF EXISTS ix_catalog_entries_preview_confirmed_by;
-- DROP INDEX IF EXISTS ix_catalog_entries_published_by;
-- DROP INDEX IF EXISTS ix_catalog_products_merged_into_id;
-- DROP INDEX IF EXISTS ix_catalog_snapshot_entries_catalog_entry_id;
-- DROP INDEX IF EXISTS ix_catalog_snapshot_entries_model_id_model_revision;
-- DROP INDEX IF EXISTS ix_catalog_snapshots_family_id;
-- DROP INDEX IF EXISTS ix_catalog_snapshots_published_by;
-- DROP INDEX IF EXISTS ix_product_barcodes_product_id;
-- DROP INDEX IF EXISTS ix_export_jobs_created_by;
-- DROP INDEX IF EXISTS ix_export_jobs_file_id;
-- DROP INDEX IF EXISTS ix_idempotency_keys_user_id;
-- DROP INDEX IF EXISTS ix_notifications_member_id;
-- DROP INDEX IF EXISTS ix_push_subscriptions_user_id;
-- DROP INDEX IF EXISTS ix_reminders_family_id;
-- DROP INDEX IF EXISTS ix_upload_sessions_family_id;
-- DROP INDEX IF EXISTS ix_upload_sessions_user_id;
-- DROP INDEX IF EXISTS ix_families_owner_user_id;
-- DROP INDEX IF EXISTS ix_invitations_created_by;
-- DROP INDEX IF EXISTS ix_sessions_active_family_id;
-- DROP INDEX IF EXISTS ix_users_avatar_file_id;
-- DROP INDEX IF EXISTS ix_items_category_id;
-- DROP INDEX IF EXISTS ix_items_created_by;
-- DROP INDEX IF EXISTS ix_items_deleted_by;
-- DROP INDEX IF EXISTS ix_items_split_from_item_id;
-- DROP INDEX IF EXISTS ix_items_updated_by;
-- DROP INDEX IF EXISTS ix_item_events_actor_user_id;
-- DROP INDEX IF EXISTS ix_item_moves_actor_user_id;
-- DROP INDEX IF EXISTS ix_item_photos_family_id;
-- DROP INDEX IF EXISTS ix_item_photos_file_id;
-- DROP INDEX IF EXISTS ix_item_tags_tag_id;
-- DROP INDEX IF EXISTS ix_stock_logs_by_member_id;
-- DROP INDEX IF EXISTS ix_stock_logs_inventory_id;
-- DROP INDEX IF EXISTS ix_model_documents_created_by;
-- DROP INDEX IF EXISTS ix_model_documents_thumb_file_id;
-- DROP INDEX IF EXISTS ix_model_reviews_reviewer_user_id;
-- DROP INDEX IF EXISTS ix_model_reviews_run_id;
-- DROP INDEX IF EXISTS ix_model_sessions_family_id;
-- DROP INDEX IF EXISTS ix_tool_artifacts_family_id;
-- DROP INDEX IF EXISTS ix_system_memory_updated_by;
