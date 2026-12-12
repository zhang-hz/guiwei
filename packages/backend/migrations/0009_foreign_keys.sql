-- 0009 全部跨表外键（初始建库的最后一步，B-02）。
--
-- 为什么集中在此：0002–0008 若在建表时写 REFERENCES，会因前向引用（如 users → files、items →
-- model_documents、model_reviews → runs）而依赖建表顺序；集中添加让「空库全量迁移」不依赖文件顺序细节，
-- 也让外键策略（RESTRICT / CASCADE / SET NULL）在一处可审计。
--
-- 约束语义（data-and-api.md §4.8，实现时必须保持）：
-- - 位置类复合外键（cabinet_id/cell_id/container_id + family_id）一律 RESTRICT：
--   删除柜体/格位/收纳盒前，service 必须在同一事务内先把物品/容器的位置列置空并写 item_moves/审计，
--   不允许通过 SET NULL 让 family_id 被置空（B-01）。
-- - 家庭删除（P1 边界）使用 CASCADE 清理家庭内数据；审计 family_id 使用 SET NULL 保留审计。
-- - 该脚本可重复执行：已存在同名约束时跳过（初始迁移失败重试/既有库补迁移都安全）。
--
-- 权威 DDL：docs/architecture/implementation/data-and-api.md §4。

DO $$
DECLARE
  definition record;
BEGIN
  FOR definition IN
    SELECT *
      FROM (VALUES
        -- 身份、家庭与偏好
        ('users', 'fk_users_avatar_file', 'FOREIGN KEY (avatar_file_id) REFERENCES files(id) ON DELETE SET NULL'),
        ('auth_challenges', 'fk_auth_challenges_user', 'FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE'),
        ('passkeys', 'fk_passkeys_user', 'FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE'),
        ('password_credentials', 'fk_password_credentials_user', 'FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE'),
        ('recovery_codes', 'fk_recovery_codes_user', 'FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE'),
        ('families', 'fk_families_owner', 'FOREIGN KEY (owner_user_id) REFERENCES users(id) ON DELETE RESTRICT'),
        ('family_members', 'fk_family_members_family', 'FOREIGN KEY (family_id) REFERENCES families(id) ON DELETE CASCADE'),
        ('family_members', 'fk_family_members_user', 'FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE'),
        ('invitations', 'fk_invitations_family', 'FOREIGN KEY (family_id) REFERENCES families(id) ON DELETE CASCADE'),
        ('invitations', 'fk_invitations_created_by', 'FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE RESTRICT'),
        ('user_preferences', 'fk_user_preferences_user', 'FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE'),
        ('sessions', 'fk_sessions_user', 'FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE'),
        ('sessions', 'fk_sessions_active_family', 'FOREIGN KEY (active_family_id) REFERENCES families(id) ON DELETE SET NULL'),

        -- 空间与结构
        ('rooms', 'fk_rooms_family', 'FOREIGN KEY (family_id) REFERENCES families(id) ON DELETE CASCADE'),
        ('rooms', 'fk_rooms_cover_file', 'FOREIGN KEY (cover_file_id) REFERENCES files(id) ON DELETE SET NULL'),
        ('cabinets', 'fk_cabinets_family', 'FOREIGN KEY (family_id) REFERENCES families(id) ON DELETE CASCADE'),
        ('cabinets', 'fk_cabinets_room', 'FOREIGN KEY (room_id) REFERENCES rooms(id) ON DELETE RESTRICT'),
        ('cabinets', 'fk_cabinets_cover_file', 'FOREIGN KEY (cover_file_id) REFERENCES files(id) ON DELETE SET NULL'),
        ('cabinet_structure_revisions', 'fk_cabinet_structure_revisions_family', 'FOREIGN KEY (family_id) REFERENCES families(id) ON DELETE CASCADE'),
        ('cabinet_structure_revisions', 'fk_cabinet_structure_revisions_cabinet', 'FOREIGN KEY (cabinet_id) REFERENCES cabinets(id) ON DELETE CASCADE'),
        ('cabinet_structure_revisions', 'fk_cabinet_structure_revisions_created_by', 'FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL'),
        ('cells', 'fk_cells_family', 'FOREIGN KEY (family_id) REFERENCES families(id) ON DELETE CASCADE'),
        ('cells', 'fk_cells_cabinet_family', 'FOREIGN KEY (cabinet_id, family_id) REFERENCES cabinets(id, family_id) ON DELETE CASCADE'),
        ('containers', 'fk_containers_family', 'FOREIGN KEY (family_id) REFERENCES families(id) ON DELETE CASCADE'),
        ('containers', 'fk_containers_parent', 'FOREIGN KEY (parent_container_id) REFERENCES containers(id) ON DELETE RESTRICT'),
        ('containers', 'fk_containers_cabinet_family', 'FOREIGN KEY (cabinet_id, family_id) REFERENCES cabinets(id, family_id) ON DELETE CASCADE'),
        ('containers', 'fk_containers_cell_family', 'FOREIGN KEY (cell_id, family_id) REFERENCES cells(id, family_id) ON DELETE RESTRICT'),

        -- 物品、照片、事件、标签、借还、库存与批次
        ('categories', 'fk_categories_family', 'FOREIGN KEY (family_id) REFERENCES families(id) ON DELETE CASCADE'),
        ('categories', 'fk_categories_parent', 'FOREIGN KEY (parent_id) REFERENCES categories(id) ON DELETE SET NULL'),
        ('items', 'fk_items_family', 'FOREIGN KEY (family_id) REFERENCES families(id) ON DELETE CASCADE'),
        ('items', 'fk_items_category', 'FOREIGN KEY (category_id) REFERENCES categories(id) ON DELETE SET NULL'),
        ('items', 'fk_items_split_from', 'FOREIGN KEY (split_from_item_id) REFERENCES items(id) ON DELETE SET NULL'),
        ('items', 'fk_items_created_by', 'FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL'),
        ('items', 'fk_items_updated_by', 'FOREIGN KEY (updated_by) REFERENCES users(id) ON DELETE SET NULL'),
        ('items', 'fk_items_deleted_by', 'FOREIGN KEY (deleted_by) REFERENCES users(id) ON DELETE SET NULL'),
        ('items', 'fk_items_cabinet_family', 'FOREIGN KEY (cabinet_id, family_id) REFERENCES cabinets(id, family_id) ON DELETE RESTRICT'),
        ('items', 'fk_items_cell_family', 'FOREIGN KEY (cell_id, family_id) REFERENCES cells(id, family_id) ON DELETE RESTRICT'),
        ('items', 'fk_items_container_family', 'FOREIGN KEY (container_id, family_id) REFERENCES containers(id, family_id) ON DELETE RESTRICT'),
        ('items', 'fk_items_model', 'FOREIGN KEY (model_id, model_revision) REFERENCES model_documents(id, revision) ON DELETE RESTRICT'),
        ('item_photos', 'fk_item_photos_family', 'FOREIGN KEY (family_id) REFERENCES families(id) ON DELETE CASCADE'),
        ('item_photos', 'fk_item_photos_item', 'FOREIGN KEY (item_id) REFERENCES items(id) ON DELETE CASCADE'),
        ('item_photos', 'fk_item_photos_file', 'FOREIGN KEY (file_id) REFERENCES files(id) ON DELETE RESTRICT'),
        ('item_moves', 'fk_item_moves_family', 'FOREIGN KEY (family_id) REFERENCES families(id) ON DELETE CASCADE'),
        ('item_moves', 'fk_item_moves_item', 'FOREIGN KEY (item_id) REFERENCES items(id) ON DELETE CASCADE'),
        ('item_moves', 'fk_item_moves_actor', 'FOREIGN KEY (actor_user_id) REFERENCES users(id) ON DELETE SET NULL'),
        ('item_events', 'fk_item_events_family', 'FOREIGN KEY (family_id) REFERENCES families(id) ON DELETE CASCADE'),
        ('item_events', 'fk_item_events_item', 'FOREIGN KEY (item_id) REFERENCES items(id) ON DELETE CASCADE'),
        ('item_events', 'fk_item_events_actor', 'FOREIGN KEY (actor_user_id) REFERENCES users(id) ON DELETE SET NULL'),
        ('tags', 'fk_tags_family', 'FOREIGN KEY (family_id) REFERENCES families(id) ON DELETE CASCADE'),
        ('item_tags', 'fk_item_tags_item', 'FOREIGN KEY (item_id) REFERENCES items(id) ON DELETE CASCADE'),
        ('item_tags', 'fk_item_tags_tag', 'FOREIGN KEY (tag_id) REFERENCES tags(id) ON DELETE CASCADE'),
        ('borrow_records', 'fk_borrow_records_family', 'FOREIGN KEY (family_id) REFERENCES families(id) ON DELETE CASCADE'),
        ('borrow_records', 'fk_borrow_records_item', 'FOREIGN KEY (item_id) REFERENCES items(id) ON DELETE CASCADE'),
        ('borrow_records', 'fk_borrow_records_borrower', 'FOREIGN KEY (borrower_member_id) REFERENCES family_members(id) ON DELETE SET NULL'),
        ('item_inventory', 'fk_item_inventory_family', 'FOREIGN KEY (family_id) REFERENCES families(id) ON DELETE CASCADE'),
        ('item_inventory', 'fk_item_inventory_item', 'FOREIGN KEY (item_id) REFERENCES items(id) ON DELETE CASCADE'),
        ('item_lots', 'fk_item_lots_family', 'FOREIGN KEY (family_id) REFERENCES families(id) ON DELETE CASCADE'),
        ('item_lots', 'fk_item_lots_item', 'FOREIGN KEY (item_id) REFERENCES items(id) ON DELETE CASCADE'),
        ('stock_logs', 'fk_stock_logs_family', 'FOREIGN KEY (family_id) REFERENCES families(id) ON DELETE CASCADE'),
        ('stock_logs', 'fk_stock_logs_item', 'FOREIGN KEY (item_id) REFERENCES items(id) ON DELETE CASCADE'),
        ('stock_logs', 'fk_stock_logs_inventory', 'FOREIGN KEY (inventory_id) REFERENCES item_inventory(id) ON DELETE CASCADE'),
        ('stock_logs', 'fk_stock_logs_by_member', 'FOREIGN KEY (by_member_id) REFERENCES family_members(id) ON DELETE SET NULL'),
        ('item_favorites', 'fk_item_favorites_member', 'FOREIGN KEY (member_id) REFERENCES family_members(id) ON DELETE CASCADE'),
        ('item_favorites', 'fk_item_favorites_item', 'FOREIGN KEY (item_id) REFERENCES items(id) ON DELETE CASCADE'),

        -- 检索索引
        ('item_search_index', 'fk_item_search_index_item', 'FOREIGN KEY (item_id) REFERENCES items(id) ON DELETE CASCADE'),
        ('item_search_index', 'fk_item_search_index_family', 'FOREIGN KEY (family_id) REFERENCES families(id) ON DELETE CASCADE'),

        -- 商品目录
        ('catalog_products', 'fk_catalog_products_family', 'FOREIGN KEY (family_id) REFERENCES families(id) ON DELETE CASCADE'),
        ('catalog_products', 'fk_catalog_products_merged_into', 'FOREIGN KEY (merged_into_id) REFERENCES catalog_products(id) ON DELETE SET NULL'),
        ('product_barcodes', 'fk_product_barcodes_product', 'FOREIGN KEY (product_id) REFERENCES catalog_products(id) ON DELETE CASCADE'),
        ('catalog_entries', 'fk_catalog_entries_family', 'FOREIGN KEY (family_id) REFERENCES families(id) ON DELETE CASCADE'),
        ('catalog_entries', 'fk_catalog_entries_packaging_of', 'FOREIGN KEY (packaging_of) REFERENCES catalog_entries(id) ON DELETE SET NULL'),
        ('catalog_entries', 'fk_catalog_entries_model', 'FOREIGN KEY (model_id, model_revision) REFERENCES model_documents(id, revision) ON DELETE RESTRICT'),
        ('catalog_entries', 'fk_catalog_entries_cover_file', 'FOREIGN KEY (cover_file_id) REFERENCES files(id) ON DELETE SET NULL'),
        ('catalog_entries', 'fk_catalog_entries_preview_confirmed_by', 'FOREIGN KEY (preview_confirmed_by) REFERENCES users(id) ON DELETE SET NULL'),
        ('catalog_entries', 'fk_catalog_entries_published_by', 'FOREIGN KEY (published_by) REFERENCES users(id) ON DELETE SET NULL'),
        ('catalog_snapshots', 'fk_catalog_snapshots_family', 'FOREIGN KEY (family_id) REFERENCES families(id) ON DELETE CASCADE'),
        ('catalog_snapshots', 'fk_catalog_snapshots_published_by', 'FOREIGN KEY (published_by) REFERENCES users(id) ON DELETE SET NULL'),
        ('catalog_snapshot_entries', 'fk_catalog_snapshot_entries_snapshot', 'FOREIGN KEY (snapshot_id) REFERENCES catalog_snapshots(id) ON DELETE CASCADE'),
        ('catalog_snapshot_entries', 'fk_catalog_snapshot_entries_entry', 'FOREIGN KEY (catalog_entry_id) REFERENCES catalog_entries(id) ON DELETE RESTRICT'),
        ('catalog_snapshot_entries', 'fk_catalog_snapshot_entries_model', 'FOREIGN KEY (model_id, model_revision) REFERENCES model_documents(id, revision) ON DELETE RESTRICT'),

        -- 文件与模型
        ('files', 'fk_files_family', 'FOREIGN KEY (family_id) REFERENCES families(id) ON DELETE CASCADE'),
        ('file_refs', 'fk_file_refs_file', 'FOREIGN KEY (file_id) REFERENCES files(id) ON DELETE CASCADE'),
        ('upload_sessions', 'fk_upload_sessions_family', 'FOREIGN KEY (family_id) REFERENCES families(id) ON DELETE CASCADE'),
        ('upload_sessions', 'fk_upload_sessions_user', 'FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE'),
        ('upload_parts', 'fk_upload_parts_upload', 'FOREIGN KEY (upload_id) REFERENCES upload_sessions(id) ON DELETE CASCADE'),
        ('model_documents', 'fk_model_documents_family', 'FOREIGN KEY (family_id) REFERENCES families(id) ON DELETE CASCADE'),
        ('model_documents', 'fk_model_documents_thumb_file', 'FOREIGN KEY (thumb_file_id) REFERENCES files(id) ON DELETE SET NULL'),
        ('model_documents', 'fk_model_documents_created_by', 'FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL'),
        ('base_shapes', 'fk_base_shapes_family', 'FOREIGN KEY (family_id) REFERENCES families(id) ON DELETE CASCADE'),
        ('base_shapes', 'fk_base_shapes_created_by', 'FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL'),
        ('model_reviews', 'fk_model_reviews_family', 'FOREIGN KEY (family_id) REFERENCES families(id) ON DELETE CASCADE'),
        ('model_reviews', 'fk_model_reviews_reviewer', 'FOREIGN KEY (reviewer_user_id) REFERENCES users(id) ON DELETE SET NULL'),
        ('model_reviews', 'fk_model_reviews_run', 'FOREIGN KEY (run_id) REFERENCES runs(id) ON DELETE SET NULL'),
        ('model_reviews', 'fk_model_reviews_model', 'FOREIGN KEY (model_id, revision) REFERENCES model_documents(id, revision) ON DELETE CASCADE'),
        ('model_sessions', 'fk_model_sessions_family', 'FOREIGN KEY (family_id) REFERENCES families(id) ON DELETE CASCADE'),
        ('model_sessions', 'fk_model_sessions_run', 'FOREIGN KEY (run_id) REFERENCES runs(id) ON DELETE SET NULL'),
        ('tool_artifacts', 'fk_tool_artifacts_family', 'FOREIGN KEY (family_id) REFERENCES families(id) ON DELETE CASCADE'),
        ('tool_artifacts', 'fk_tool_artifacts_run', 'FOREIGN KEY (run_id) REFERENCES runs(id) ON DELETE SET NULL'),

        -- 任务、Run、AI 与系统
        ('jobs', 'fk_jobs_family', 'FOREIGN KEY (family_id) REFERENCES families(id) ON DELETE CASCADE'),
        ('runs', 'fk_runs_job', 'FOREIGN KEY (job_id) REFERENCES jobs(id) ON DELETE CASCADE'),
        ('runs', 'fk_runs_family', 'FOREIGN KEY (family_id) REFERENCES families(id) ON DELETE CASCADE'),
        ('run_steps', 'fk_run_steps_run', 'FOREIGN KEY (run_id) REFERENCES runs(id) ON DELETE CASCADE'),
        ('job_events', 'fk_job_events_job', 'FOREIGN KEY (job_id) REFERENCES jobs(id) ON DELETE CASCADE'),
        ('profile_tool_switches', 'fk_profile_tool_switches_profile', 'FOREIGN KEY (profile_id, profile_version) REFERENCES profiles(id, version) ON DELETE CASCADE'),
        ('system_memory', 'fk_system_memory_updated_by', 'FOREIGN KEY (updated_by) REFERENCES users(id) ON DELETE SET NULL'),
        ('ai_usage', 'fk_ai_usage_family', 'FOREIGN KEY (family_id) REFERENCES families(id) ON DELETE CASCADE'),
        ('ai_usage', 'fk_ai_usage_user', 'FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL'),
        ('ai_usage', 'fk_ai_usage_run', 'FOREIGN KEY (run_id) REFERENCES runs(id) ON DELETE SET NULL'),
        ('ai_quotas', 'fk_ai_quotas_family', 'FOREIGN KEY (family_id) REFERENCES families(id) ON DELETE CASCADE'),
        ('ai_cache', 'fk_ai_cache_family', 'FOREIGN KEY (family_id) REFERENCES families(id) ON DELETE CASCADE'),
        ('idempotency_keys', 'fk_idempotency_keys_family', 'FOREIGN KEY (family_id) REFERENCES families(id) ON DELETE CASCADE'),
        ('idempotency_keys', 'fk_idempotency_keys_user', 'FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL'),
        ('reminders', 'fk_reminders_family', 'FOREIGN KEY (family_id) REFERENCES families(id) ON DELETE CASCADE'),
        ('notifications', 'fk_notifications_family', 'FOREIGN KEY (family_id) REFERENCES families(id) ON DELETE CASCADE'),
        ('notifications', 'fk_notifications_member', 'FOREIGN KEY (member_id) REFERENCES family_members(id) ON DELETE CASCADE'),
        ('push_subscriptions', 'fk_push_subscriptions_user', 'FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE'),
        ('export_jobs', 'fk_export_jobs_family', 'FOREIGN KEY (family_id) REFERENCES families(id) ON DELETE CASCADE'),
        ('export_jobs', 'fk_export_jobs_file', 'FOREIGN KEY (file_id) REFERENCES files(id) ON DELETE SET NULL'),
        ('export_jobs', 'fk_export_jobs_created_by', 'FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL'),
        ('audit_logs', 'fk_audit_logs_family', 'FOREIGN KEY (family_id) REFERENCES families(id) ON DELETE SET NULL'),
        ('audit_logs', 'fk_audit_logs_actor', 'FOREIGN KEY (actor_user_id) REFERENCES users(id) ON DELETE SET NULL'),
        ('audit_logs', 'fk_audit_logs_session', 'FOREIGN KEY (session_id) REFERENCES sessions(id) ON DELETE SET NULL')
      ) AS definitions(table_name, constraint_name, clause)
  LOOP
    IF NOT EXISTS (
      SELECT 1
        FROM pg_constraint existing
       WHERE existing.conname = definition.constraint_name
         AND existing.conrelid = to_regclass(definition.table_name)
    ) THEN
      EXECUTE format(
        'ALTER TABLE %I ADD CONSTRAINT %I %s',
        definition.table_name,
        definition.constraint_name,
        definition.clause
      );
    END IF;
  END LOOP;
END $$;
