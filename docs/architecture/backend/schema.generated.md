# 数据库 Schema 快照

> 生成物，禁止手工编辑。由 `node scripts/db/schema-export.mjs` 从运行库 `pg_catalog` 导出。
> 事实来源：`packages/backend/migrations/NNNN_<slug>.sql` 按目录顺序执行后的结构；
> 条件迁移 `0011_search_embedding.sql` 在语义检索关闭时不执行，因此其 pgvector 列与索引不在快照内。
> 校验：`node scripts/db/schema-export.mjs --check` 要求生成结果与本文件逐字节一致，
> `ops test --profile db` 在空库迁移与幂等复跑之后执行该检查。

## 汇总

| 项 | 数量 |
|----|------|
| 表（不含运行器表 `schema_migrations`） | 77 |
| 列 | 900 |
| 主键约束 | 76 |
| 唯一约束 | 37 |
| 外键约束 | 167 |
| CHECK 约束 | 222 |
| 其中 NOT VALID | 3 |
| 索引（含约束支撑索引） | 352 |

## 表清单

| 表 | 列 | 主键 | 唯一 | 外键 | CHECK | 索引 |
|----|----|------|------|------|-------|------|
| `account_recovery_grants` | 8 | 1 | 1 | 1 | 0 | 4 |
| `admin_import_uploads` | 15 | 1 | 0 | 3 | 6 | 5 |
| `ai_cache` | 9 | 1 | 0 | 1 | 2 | 3 |
| `ai_quotas` | 5 | 1 | 0 | 1 | 4 | 1 |
| `ai_usage` | 18 | 1 | 0 | 3 | 9 | 6 |
| `audit_logs` | 14 | 1 | 0 | 3 | 1 | 9 |
| `auth_challenges` | 9 | 1 | 1 | 1 | 1 | 5 |
| `auth_login_attempts` | 9 | 1 | 0 | 0 | 4 | 3 |
| `auth_pair_requests` | 14 | 1 | 2 | 2 | 4 | 9 |
| `borrow_records` | 13 | 1 | 0 | 4 | 3 | 8 |
| `cabinet_structure_revisions` | 9 | 1 | 1 | 3 | 0 | 4 |
| `cabinets` | 15 | 1 | 1 | 3 | 1 | 5 |
| `catalog_lookup_cache` | 5 | 1 | 0 | 0 | 0 | 1 |
| `catalog_products` | 23 | 1 | 0 | 2 | 3 | 4 |
| `categories` | 8 | 1 | 1 | 2 | 0 | 4 |
| `cells` | 17 | 1 | 1 | 2 | 3 | 5 |
| `clay_model_revisions` | 32 | 1 | 1 | 4 | 14 | 8 |
| `clay_models` | 21 | 1 | 0 | 5 | 10 | 8 |
| `clay_render_clients` | 18 | 1 | 1 | 2 | 6 | 5 |
| `clay_render_tasks` | 30 | 1 | 0 | 6 | 11 | 13 |
| `code_bindings` | 10 | 1 | 0 | 3 | 3 | 7 |
| `code_namespaces` | 7 | 1 | 2 | 1 | 3 | 3 |
| `codes` | 12 | 1 | 3 | 1 | 8 | 6 |
| `containers` | 19 | 1 | 1 | 4 | 8 | 7 |
| `export_jobs` | 13 | 1 | 0 | 3 | 4 | 4 |
| `families` | 10 | 1 | 0 | 1 | 1 | 2 |
| `family_members` | 8 | 1 | 1 | 2 | 1 | 3 |
| `file_refs` | 5 | 0 | 0 | 1 | 2 | 2 |
| `files` | 16 | 1 | 1 | 1 | 3 | 8 |
| `idempotency_keys` | 10 | 1 | 0 | 2 | 0 | 4 |
| `invitations` | 11 | 1 | 1 | 2 | 3 | 4 |
| `item_events` | 8 | 1 | 0 | 3 | 1 | 5 |
| `item_favorites` | 3 | 1 | 0 | 2 | 0 | 3 |
| `item_import_batch_items` | 3 | 1 | 0 | 2 | 0 | 2 |
| `item_import_batches` | 13 | 1 | 2 | 4 | 1 | 7 |
| `item_inventory` | 10 | 1 | 1 | 2 | 3 | 3 |
| `item_lots` | 10 | 1 | 1 | 2 | 1 | 4 |
| `item_moves` | 9 | 1 | 0 | 3 | 1 | 4 |
| `item_photos` | 6 | 1 | 1 | 3 | 0 | 5 |
| `item_search_index` | 16 | 1 | 0 | 2 | 0 | 5 |
| `item_tags` | 2 | 1 | 0 | 2 | 0 | 2 |
| `items` | 41 | 1 | 0 | 11 | 6 | 20 |
| `job_events` | 6 | 1 | 1 | 1 | 1 | 4 |
| `jobs` | 18 | 1 | 0 | 2 | 5 | 7 |
| `label_prints` | 18 | 1 | 0 | 4 | 5 | 6 |
| `label_templates` | 9 | 1 | 0 | 2 | 4 | 5 |
| `library_state` | 5 | 1 | 0 | 0 | 4 | 1 |
| `media_file_migrations` | 22 | 1 | 0 | 1 | 7 | 4 |
| `model_batches` | 6 | 1 | 0 | 1 | 2 | 3 |
| `model_revision_legacy_map` | 3 | 1 | 1 | 1 | 2 | 2 |
| `model_revisions` | 16 | 1 | 0 | 3 | 13 | 5 |
| `model_runs` | 12 | 1 | 0 | 2 | 7 | 4 |
| `model_sessions` | 8 | 1 | 0 | 2 | 0 | 3 |
| `model_targets` | 9 | 1 | 0 | 4 | 2 | 6 |
| `model_workspaces` | 18 | 1 | 1 | 4 | 6 | 6 |
| `models` | 15 | 1 | 0 | 4 | 11 | 6 |
| `notifications` | 12 | 1 | 0 | 2 | 2 | 4 |
| `passkeys` | 15 | 1 | 1 | 1 | 0 | 4 |
| `password_credentials` | 4 | 1 | 0 | 1 | 0 | 1 |
| `product_barcodes` | 4 | 1 | 1 | 1 | 1 | 4 |
| `profile_tool_switches` | 5 | 1 | 0 | 1 | 0 | 1 |
| `profiles` | 4 | 1 | 0 | 0 | 0 | 1 |
| `push_subscriptions` | 8 | 1 | 1 | 1 | 0 | 3 |
| `recovery_codes` | 8 | 1 | 1 | 1 | 1 | 4 |
| `reminders` | 11 | 1 | 0 | 1 | 1 | 3 |
| `rooms` | 12 | 1 | 0 | 2 | 0 | 3 |
| `run_steps` | 6 | 1 | 1 | 1 | 2 | 2 |
| `runs` | 20 | 1 | 0 | 3 | 4 | 7 |
| `sessions` | 15 | 1 | 1 | 2 | 0 | 6 |
| `stock_logs` | 10 | 1 | 0 | 4 | 2 | 6 |
| `system_memory` | 8 | 1 | 1 | 1 | 1 | 3 |
| `tags` | 5 | 1 | 1 | 1 | 0 | 3 |
| `tool_artifacts` | 10 | 1 | 0 | 2 | 0 | 3 |
| `upload_parts` | 6 | 1 | 1 | 1 | 2 | 3 |
| `upload_sessions` | 18 | 1 | 0 | 2 | 4 | 4 |
| `user_preferences` | 4 | 1 | 0 | 1 | 0 | 1 |
| `users` | 16 | 1 | 1 | 2 | 2 | 4 |

## 表结构

### `account_recovery_grants`

| 列 | 类型 | 可空 | 默认值 | 注释 |
|----|------|------|--------|------|
| `id` | `uuid` | 否 | — | — |
| `user_id` | `uuid` | 否 | — | — |
| `token_hash` | `bytea` | 否 | — | — |
| `issued_by` | `text` | 否 | — | — |
| `reason` | `text` | 否 | — | — |
| `expires_at` | `timestamp with time zone` | 否 | — | — |
| `used_at` | `timestamp with time zone` | 是 | — | — |
| `created_at` | `timestamp with time zone` | 否 | `now()` | — |

约束：

- `account_recovery_grants_pkey` 主键：`PRIMARY KEY (id)`
- `account_recovery_grants_token_hash_key` 唯一：`UNIQUE (token_hash)`
- `account_recovery_grants_user_id_fkey` 外键：`FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE`

索引：

- `account_recovery_grants_pkey`：`CREATE UNIQUE INDEX account_recovery_grants_pkey ON public.account_recovery_grants USING btree (id)`（约束支撑索引）
- `account_recovery_grants_token_hash_key`：`CREATE UNIQUE INDEX account_recovery_grants_token_hash_key ON public.account_recovery_grants USING btree (token_hash)`（约束支撑索引）
- `ix_account_recovery_grants_expires`：`CREATE INDEX ix_account_recovery_grants_expires ON public.account_recovery_grants USING btree (expires_at) WHERE (used_at IS NULL)`
- `ix_account_recovery_grants_user`：`CREATE INDEX ix_account_recovery_grants_user ON public.account_recovery_grants USING btree (user_id, created_at DESC)`

### `admin_import_uploads`

| 列 | 类型 | 可空 | 默认值 | 注释 |
|----|------|------|--------|------|
| `id` | `uuid` | 否 | — | — |
| `family_id` | `uuid` | 否 | — | — |
| `created_by` | `uuid` | 是 | — | — |
| `file_id` | `uuid` | 是 | — | — |
| `original_name` | `text` | 否 | — | — |
| `mime` | `text` | 否 | `'text/csv'::text` | — |
| `declared_size_bytes` | `bigint` | 否 | — | — |
| `size_bytes` | `bigint` | 是 | — | — |
| `sha256` | `bytea` | 是 | — | — |
| `status` | `text` | 否 | `'open'::text` | — |
| `expires_at` | `timestamp with time zone` | 否 | — | — |
| `created_at` | `timestamp with time zone` | 否 | `now()` | — |
| `completed_at` | `timestamp with time zone` | 是 | — | — |
| `consumed_at` | `timestamp with time zone` | 是 | — | — |
| `aborted_at` | `timestamp with time zone` | 是 | — | — |

约束：

- `admin_import_uploads_pkey` 主键：`PRIMARY KEY (id)`
- `admin_import_uploads_check` CHECK：`CHECK (status <> 'completed'::text OR file_id IS NOT NULL AND sha256 IS NOT NULL AND size_bytes IS NOT NULL)`
- `admin_import_uploads_declared_size_bytes_check` CHECK：`CHECK (declared_size_bytes > 0)`
- `admin_import_uploads_mime_check` CHECK：`CHECK (mime = 'text/csv'::text)`
- `admin_import_uploads_original_name_check` CHECK：`CHECK (char_length(original_name) >= 1 AND char_length(original_name) <= 255)`
- `admin_import_uploads_size_bytes_check` CHECK：`CHECK (size_bytes IS NULL OR size_bytes > 0)`
- `admin_import_uploads_status_check` CHECK：`CHECK (status = ANY (ARRAY['open'::text, 'completed'::text, 'consumed'::text, 'aborted'::text, 'expired'::text]))`
- `admin_import_uploads_created_by_fkey` 外键：`FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL`
- `admin_import_uploads_family_id_fkey` 外键：`FOREIGN KEY (family_id) REFERENCES families(id) ON DELETE CASCADE`
- `admin_import_uploads_file_id_fkey` 外键：`FOREIGN KEY (file_id) REFERENCES files(id) ON DELETE SET NULL`

索引：

- `admin_import_uploads_pkey`：`CREATE UNIQUE INDEX admin_import_uploads_pkey ON public.admin_import_uploads USING btree (id)`（约束支撑索引）
- `ix_admin_import_uploads_created_by`：`CREATE INDEX ix_admin_import_uploads_created_by ON public.admin_import_uploads USING btree (created_by)`
- `ix_admin_import_uploads_family_status`：`CREATE INDEX ix_admin_import_uploads_family_status ON public.admin_import_uploads USING btree (family_id, status, created_at DESC)`
- `ix_admin_import_uploads_file_id`：`CREATE INDEX ix_admin_import_uploads_file_id ON public.admin_import_uploads USING btree (file_id)`
- `ix_admin_import_uploads_open_expiry`：`CREATE INDEX ix_admin_import_uploads_open_expiry ON public.admin_import_uploads USING btree (expires_at) WHERE (status = 'open'::text)`

### `ai_cache`

| 列 | 类型 | 可空 | 默认值 | 注释 |
|----|------|------|--------|------|
| `id` | `uuid` | 否 | — | — |
| `family_id` | `uuid` | 是 | — | — |
| `capability` | `text` | 否 | — | — |
| `cache_key` | `text` | 否 | — | — |
| `request_hash` | `bytea` | 否 | — | — |
| `response` | `jsonb` | 否 | — | — |
| `hit_count` | `integer` | 否 | `0` | — |
| `created_at` | `timestamp with time zone` | 否 | `now()` | — |
| `expires_at` | `timestamp with time zone` | 否 | — | — |

约束：

- `ai_cache_pkey` 主键：`PRIMARY KEY (id)`
- `ai_cache_capability_check` CHECK：`CHECK (capability = ANY (ARRAY['add_item'::text, 'complete_item'::text, 'storage_advice'::text, 'find.parse'::text, 'find.answer'::text, 'web.search'::text, 'model.author'::text, 'model.review'::text, 'system.memory'::text]))`
- `ai_cache_hit_count_check` CHECK：`CHECK (hit_count >= 0)`
- `fk_ai_cache_family` 外键：`FOREIGN KEY (family_id) REFERENCES families(id) ON DELETE CASCADE`

索引：

- `ai_cache_pkey`：`CREATE UNIQUE INDEX ai_cache_pkey ON public.ai_cache USING btree (id)`（约束支撑索引）
- `ix_ai_cache_expires`：`CREATE INDEX ix_ai_cache_expires ON public.ai_cache USING btree (expires_at)`
- `uq_ai_cache_key`：`CREATE UNIQUE INDEX uq_ai_cache_key ON public.ai_cache USING btree (family_id, capability, cache_key) NULLS NOT DISTINCT`

### `ai_quotas`

| 列 | 类型 | 可空 | 默认值 | 注释 |
|----|------|------|--------|------|
| `family_id` | `uuid` | 否 | — | — |
| `period` | `text` | 否 | — | — |
| `kind` | `text` | 否 | — | — |
| `used` | `integer` | 否 | `0` | — |
| `limit_value` | `integer` | 否 | — | — |

约束：

- `ai_quotas_pkey` 主键：`PRIMARY KEY (family_id, period, kind)`
- `ai_quotas_kind_check` CHECK：`CHECK (kind = ANY (ARRAY['add_item'::text, 'complete_item'::text, 'storage_advice'::text, 'find.parse'::text, 'find.answer'::text, 'web.search'::text, 'model.author'::text, 'model.review'::text, 'system.memory'::text]))`
- `ai_quotas_limit_value_check` CHECK：`CHECK (limit_value >= 0)`
- `ai_quotas_period_check` CHECK：`CHECK (period ~ '^[0-9]{4}-(0[1-9]\|1[0-2])$'::text)`
- `ai_quotas_used_check` CHECK：`CHECK (used >= 0)`
- `fk_ai_quotas_family` 外键：`FOREIGN KEY (family_id) REFERENCES families(id) ON DELETE CASCADE`

索引：

- `ai_quotas_pkey`：`CREATE UNIQUE INDEX ai_quotas_pkey ON public.ai_quotas USING btree (family_id, period, kind)`（约束支撑索引）

### `ai_usage`

| 列 | 类型 | 可空 | 默认值 | 注释 |
|----|------|------|--------|------|
| `id` | `uuid` | 否 | — | — |
| `family_id` | `uuid` | 是 | — | — |
| `user_id` | `uuid` | 是 | — | — |
| `kind` | `text` | 否 | — | — |
| `provider` | `text` | 否 | — | — |
| `model` | `text` | 否 | — | — |
| `call_version` | `text` | 否 | — | — |
| `input_tokens` | `integer` | 是 | — | — |
| `output_tokens` | `integer` | 是 | — | — |
| `image_count` | `integer` | 否 | `0` | — |
| `audio_ms` | `integer` | 是 | — | — |
| `estimated_cost_micros` | `integer` | 是 | — | — |
| `latency_ms` | `integer` | 是 | — | — |
| `status` | `text` | 否 | — | — |
| `cache_hit` | `boolean` | 否 | `false` | — |
| `run_id` | `uuid` | 是 | — | — |
| `created_at` | `timestamp with time zone` | 否 | `now()` | — |
| `scope` | `text` | 否 | `'family'::text` | — |

约束：

- `ai_usage_pkey` 主键：`PRIMARY KEY (id)`
- `ai_usage_audio_ms_check` CHECK：`CHECK (audio_ms >= 0)`
- `ai_usage_estimated_cost_micros_check` CHECK：`CHECK (estimated_cost_micros >= 0)`
- `ai_usage_image_count_check` CHECK：`CHECK (image_count >= 0)`
- `ai_usage_input_tokens_check` CHECK：`CHECK (input_tokens >= 0)`
- `ai_usage_kind_check` CHECK：`CHECK (kind = ANY (ARRAY['add_item'::text, 'complete_item'::text, 'storage_advice'::text, 'find.parse'::text, 'find.answer'::text, 'web.search'::text, 'model.author'::text, 'model.review'::text, 'system.memory'::text]))`
- `ai_usage_latency_ms_check` CHECK：`CHECK (latency_ms >= 0)`
- `ai_usage_output_tokens_check` CHECK：`CHECK (output_tokens >= 0)`
- `ai_usage_status_check` CHECK：`CHECK (status = ANY (ARRAY['ok'::text, 'error'::text, 'rate_limited'::text, 'disabled'::text, 'blocked'::text]))`
- `ck_ai_usage_scope` CHECK：`CHECK (scope = ANY (ARRAY['family'::text, 'system'::text]))`
- `fk_ai_usage_family` 外键：`FOREIGN KEY (family_id) REFERENCES families(id) ON DELETE CASCADE`
- `fk_ai_usage_run` 外键：`FOREIGN KEY (run_id) REFERENCES runs(id) ON DELETE SET NULL`
- `fk_ai_usage_user` 外键：`FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL`

索引：

- `ai_usage_pkey`：`CREATE UNIQUE INDEX ai_usage_pkey ON public.ai_usage USING btree (id)`（约束支撑索引）
- `ix_ai_usage_family_created`：`CREATE INDEX ix_ai_usage_family_created ON public.ai_usage USING btree (family_id, created_at DESC)`
- `ix_ai_usage_kind_created`：`CREATE INDEX ix_ai_usage_kind_created ON public.ai_usage USING btree (kind, created_at DESC)`
- `ix_ai_usage_run_id`：`CREATE INDEX ix_ai_usage_run_id ON public.ai_usage USING btree (run_id)`
- `ix_ai_usage_scope_created`：`CREATE INDEX ix_ai_usage_scope_created ON public.ai_usage USING btree (scope, created_at DESC)`
- `ix_ai_usage_user_id`：`CREATE INDEX ix_ai_usage_user_id ON public.ai_usage USING btree (user_id)`

### `audit_logs`

| 列 | 类型 | 可空 | 默认值 | 注释 |
|----|------|------|--------|------|
| `id` | `uuid` | 否 | — | — |
| `family_id` | `uuid` | 是 | — | — |
| `actor_user_id` | `uuid` | 是 | — | — |
| `session_id` | `uuid` | 是 | — | — |
| `action` | `text` | 否 | — | — |
| `entity_type` | `text` | 是 | — | — |
| `entity_id` | `uuid` | 是 | — | — |
| `result` | `text` | 否 | `'success'::text` | — |
| `failure_code` | `text` | 是 | — | — |
| `summary` | `jsonb` | 否 | `'{}'::jsonb` | — |
| `request_id` | `text` | 是 | — | — |
| `ip` | `inet` | 是 | — | — |
| `user_agent` | `text` | 是 | — | — |
| `created_at` | `timestamp with time zone` | 否 | `now()` | — |

约束：

- `audit_logs_pkey` 主键：`PRIMARY KEY (id)`
- `audit_logs_result_check` CHECK：`CHECK (result = ANY (ARRAY['success'::text, 'failure'::text]))`
- `fk_audit_logs_actor` 外键：`FOREIGN KEY (actor_user_id) REFERENCES users(id) ON DELETE SET NULL`
- `fk_audit_logs_family` 外键：`FOREIGN KEY (family_id) REFERENCES families(id) ON DELETE SET NULL`
- `fk_audit_logs_session` 外键：`FOREIGN KEY (session_id) REFERENCES sessions(id) ON DELETE SET NULL`

索引：

- `audit_logs_pkey`：`CREATE UNIQUE INDEX audit_logs_pkey ON public.audit_logs USING btree (id)`（约束支撑索引）
- `ix_audit_logs_actor_created`：`CREATE INDEX ix_audit_logs_actor_created ON public.audit_logs USING btree (actor_user_id, created_at DESC)`
- `ix_audit_logs_entity`：`CREATE INDEX ix_audit_logs_entity ON public.audit_logs USING btree (entity_type, entity_id, created_at DESC) WHERE (entity_type IS NOT NULL)`
- `ix_audit_logs_family_action_created`：`CREATE INDEX ix_audit_logs_family_action_created ON public.audit_logs USING btree (family_id, action, created_at DESC)`
- `ix_audit_logs_family_created`：`CREATE INDEX ix_audit_logs_family_created ON public.audit_logs USING btree (family_id, created_at DESC)`
- `ix_audit_logs_family_entity`：`CREATE INDEX ix_audit_logs_family_entity ON public.audit_logs USING btree (family_id, entity_type, created_at DESC) WHERE (entity_type IS NOT NULL)`
- `ix_audit_logs_family_entity_created`：`CREATE INDEX ix_audit_logs_family_entity_created ON public.audit_logs USING btree (family_id, entity_type, created_at DESC)`
- `ix_audit_logs_family_result_created`：`CREATE INDEX ix_audit_logs_family_result_created ON public.audit_logs USING btree (family_id, result, created_at DESC)`
- `ix_audit_logs_session_id`：`CREATE INDEX ix_audit_logs_session_id ON public.audit_logs USING btree (session_id)`

### `auth_challenges`

| 列 | 类型 | 可空 | 默认值 | 注释 |
|----|------|------|--------|------|
| `id` | `uuid` | 否 | — | — |
| `challenge_hash` | `bytea` | 否 | — | — |
| `purpose` | `text` | 否 | — | — |
| `user_id` | `uuid` | 是 | — | — |
| `expires_at` | `timestamp with time zone` | 否 | — | — |
| `consumed_at` | `timestamp with time zone` | 是 | — | — |
| `created_at` | `timestamp with time zone` | 否 | `now()` | — |
| `context_id` | `uuid` | 是 | — | — |
| `user_handle` | `bytea` | 是 | — | — |

约束：

- `auth_challenges_pkey` 主键：`PRIMARY KEY (id)`
- `auth_challenges_challenge_hash_key` 唯一：`UNIQUE (challenge_hash)`
- `ck_auth_challenges_purpose` CHECK：`CHECK (purpose = ANY (ARRAY['register'::text, 'login'::text, 'recovery'::text, 'device_approve'::text, 'step_up'::text, 'passkey_add'::text]))`
- `fk_auth_challenges_user` 外键：`FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE`

索引：

- `auth_challenges_challenge_hash_key`：`CREATE UNIQUE INDEX auth_challenges_challenge_hash_key ON public.auth_challenges USING btree (challenge_hash)`（约束支撑索引）
- `auth_challenges_pkey`：`CREATE UNIQUE INDEX auth_challenges_pkey ON public.auth_challenges USING btree (id)`（约束支撑索引）
- `ix_auth_challenges_context`：`CREATE INDEX ix_auth_challenges_context ON public.auth_challenges USING btree (context_id) WHERE (context_id IS NOT NULL)`
- `ix_auth_challenges_expires`：`CREATE INDEX ix_auth_challenges_expires ON public.auth_challenges USING btree (expires_at)`
- `ix_auth_challenges_user_id`：`CREATE INDEX ix_auth_challenges_user_id ON public.auth_challenges USING btree (user_id)`

### `auth_login_attempts`

| 列 | 类型 | 可空 | 默认值 | 注释 |
|----|------|------|--------|------|
| `scope` | `text` | 否 | — | — |
| `key_hash` | `bytea` | 否 | — | — |
| `account_hash` | `bytea` | 是 | — | — |
| `ip_hash` | `bytea` | 是 | — | — |
| `failure_count` | `integer` | 否 | `0` | — |
| `window_expires_at` | `timestamp with time zone` | 否 | — | — |
| `locked_until` | `timestamp with time zone` | 是 | — | — |
| `lock_level` | `integer` | 否 | `0` | — |
| `updated_at` | `timestamp with time zone` | 否 | `now()` | — |

约束：

- `auth_login_attempts_pkey` 主键：`PRIMARY KEY (scope, key_hash)`
- `auth_login_attempts_check` CHECK：`CHECK (scope = 'account'::text AND account_hash IS NOT NULL AND ip_hash IS NULL OR scope = 'ip'::text AND ip_hash IS NOT NULL AND account_hash IS NULL OR scope = 'account_ip'::text AND account_hash IS NOT NULL AND ip_hash IS NOT NULL)`
- `auth_login_attempts_failure_count_check` CHECK：`CHECK (failure_count >= 0)`
- `auth_login_attempts_lock_level_check` CHECK：`CHECK (lock_level >= 0)`
- `auth_login_attempts_scope_check` CHECK：`CHECK (scope = ANY (ARRAY['account'::text, 'ip'::text, 'account_ip'::text]))`

索引：

- `auth_login_attempts_pkey`：`CREATE UNIQUE INDEX auth_login_attempts_pkey ON public.auth_login_attempts USING btree (scope, key_hash)`（约束支撑索引）
- `ix_auth_login_attempts_account_sources`：`CREATE INDEX ix_auth_login_attempts_account_sources ON public.auth_login_attempts USING btree (account_hash, window_expires_at) WHERE (scope = 'account_ip'::text)`
- `ix_auth_login_attempts_window`：`CREATE INDEX ix_auth_login_attempts_window ON public.auth_login_attempts USING btree (window_expires_at)`

### `auth_pair_requests`

| 列 | 类型 | 可空 | 默认值 | 注释 |
|----|------|------|--------|------|
| `id` | `uuid` | 否 | — | — |
| `device_code_hash` | `bytea` | 否 | — | — |
| `qr_secret_hash` | `bytea` | 否 | — | — |
| `user_code` | `text` | 否 | — | — |
| `status` | `text` | 否 | `'pending'::text` | — |
| `pc_context` | `jsonb` | 否 | `'{}'::jsonb` | — |
| `approved_by` | `uuid` | 是 | — | — |
| `session_id` | `uuid` | 是 | — | — |
| `attempts` | `integer` | 否 | `0` | — |
| `expires_at` | `timestamp with time zone` | 否 | — | — |
| `approved_at` | `timestamp with time zone` | 是 | — | — |
| `denied_at` | `timestamp with time zone` | 是 | — | — |
| `consumed_at` | `timestamp with time zone` | 是 | — | — |
| `created_at` | `timestamp with time zone` | 否 | `now()` | — |

约束：

- `auth_pair_requests_pkey` 主键：`PRIMARY KEY (id)`
- `auth_pair_requests_device_code_hash_key` 唯一：`UNIQUE (device_code_hash)`
- `auth_pair_requests_qr_secret_hash_key` 唯一：`UNIQUE (qr_secret_hash)`
- `auth_pair_requests_attempts_check` CHECK：`CHECK (attempts >= 0)`
- `auth_pair_requests_check` CHECK：`CHECK (status = 'approved'::text AND approved_at IS NOT NULL AND denied_at IS NULL AND consumed_at IS NULL OR status = 'denied'::text AND denied_at IS NOT NULL AND approved_at IS NULL AND consumed_at IS NULL OR status = 'consumed'::text AND approved_at IS NOT NULL AND consumed_at IS NOT NULL OR (status = ANY (ARRAY['pending'::text, 'expired'::text])) AND approved_at IS NULL AND denied_at IS NULL AND consumed_at IS NULL)`
- `auth_pair_requests_status_check` CHECK：`CHECK (status = ANY (ARRAY['pending'::text, 'approved'::text, 'denied'::text, 'consumed'::text, 'expired'::text]))`
- `auth_pair_requests_user_code_check` CHECK：`CHECK (user_code ~ '^[A-Z2-9]{4}-[A-Z2-9]{4}$'::text)`
- `auth_pair_requests_approved_by_fkey` 外键：`FOREIGN KEY (approved_by) REFERENCES users(id) ON DELETE SET NULL`
- `auth_pair_requests_session_id_fkey` 外键：`FOREIGN KEY (session_id) REFERENCES sessions(id) ON DELETE SET NULL`

索引：

- `auth_pair_requests_device_code_hash_key`：`CREATE UNIQUE INDEX auth_pair_requests_device_code_hash_key ON public.auth_pair_requests USING btree (device_code_hash)`（约束支撑索引）
- `auth_pair_requests_pkey`：`CREATE UNIQUE INDEX auth_pair_requests_pkey ON public.auth_pair_requests USING btree (id)`（约束支撑索引）
- `auth_pair_requests_qr_secret_hash_key`：`CREATE UNIQUE INDEX auth_pair_requests_qr_secret_hash_key ON public.auth_pair_requests USING btree (qr_secret_hash)`（约束支撑索引）
- `ix_auth_pair_requests_approved_by`：`CREATE INDEX ix_auth_pair_requests_approved_by ON public.auth_pair_requests USING btree (approved_by, created_at DESC) WHERE (approved_by IS NOT NULL)`
- `ix_auth_pair_requests_expires`：`CREATE INDEX ix_auth_pair_requests_expires ON public.auth_pair_requests USING btree (expires_at)`
- `ix_auth_pair_requests_pending_ip`：`CREATE INDEX ix_auth_pair_requests_pending_ip ON public.auth_pair_requests USING btree (((pc_context ->> 'ipHash'::text)), created_at) WHERE (status = 'pending'::text)`
- `ix_auth_pair_requests_pending_user_code`：`CREATE INDEX ix_auth_pair_requests_pending_user_code ON public.auth_pair_requests USING btree (user_code, expires_at) WHERE (status = 'pending'::text)`
- `ix_auth_pair_requests_session_id`：`CREATE INDEX ix_auth_pair_requests_session_id ON public.auth_pair_requests USING btree (session_id) WHERE (session_id IS NOT NULL)`
- `ix_auth_pair_requests_status_expires`：`CREATE INDEX ix_auth_pair_requests_status_expires ON public.auth_pair_requests USING btree (status, expires_at)`

### `borrow_records`

| 列 | 类型 | 可空 | 默认值 | 注释 |
|----|------|------|--------|------|
| `id` | `uuid` | 否 | — | — |
| `family_id` | `uuid` | 否 | — | — |
| `item_id` | `uuid` | 否 | — | — |
| `borrower_member_id` | `uuid` | 是 | — | — |
| `borrower_name` | `text` | 是 | — | — |
| `quantity` | `numeric(10,2)` | 否 | `1` | — |
| `out_at` | `timestamp with time zone` | 否 | `now()` | — |
| `due_at` | `timestamp with time zone` | 是 | — | — |
| `returned_at` | `timestamp with time zone` | 是 | — | — |
| `note` | `text` | 是 | — | — |
| `returned_by_member_id` | `uuid` | 是 | — | — |
| `version` | `integer` | 否 | `1` | — |
| `updated_at` | `timestamp with time zone` | 否 | `now()` | — |

约束：

- `borrow_records_pkey` 主键：`PRIMARY KEY (id)`
- `borrow_records_check` CHECK：`CHECK (borrower_member_id IS NOT NULL OR borrower_name IS NOT NULL)`
- `borrow_records_quantity_check` CHECK：`CHECK (quantity > 0::numeric)`
- `ck_borrow_records_return_order` CHECK：`CHECK (returned_at IS NULL OR returned_at >= out_at)`
- `fk_borrow_records_borrower` 外键：`FOREIGN KEY (borrower_member_id) REFERENCES family_members(id) ON DELETE SET NULL`
- `fk_borrow_records_family` 外键：`FOREIGN KEY (family_id) REFERENCES families(id) ON DELETE CASCADE`
- `fk_borrow_records_item` 外键：`FOREIGN KEY (item_id) REFERENCES items(id) ON DELETE CASCADE`
- `fk_borrow_records_returned_by` 外键：`FOREIGN KEY (returned_by_member_id) REFERENCES family_members(id) ON DELETE SET NULL`

索引：

- `borrow_records_pkey`：`CREATE UNIQUE INDEX borrow_records_pkey ON public.borrow_records USING btree (id)`（约束支撑索引）
- `ix_borrow_records_borrower_member_id`：`CREATE INDEX ix_borrow_records_borrower_member_id ON public.borrow_records USING btree (borrower_member_id)`
- `ix_borrow_records_family_due`：`CREATE INDEX ix_borrow_records_family_due ON public.borrow_records USING btree (family_id, due_at) WHERE (returned_at IS NULL)`
- `ix_borrow_records_family_id`：`CREATE INDEX ix_borrow_records_family_id ON public.borrow_records USING btree (family_id)`
- `ix_borrow_records_family_out`：`CREATE INDEX ix_borrow_records_family_out ON public.borrow_records USING btree (family_id, out_at DESC)`
- `ix_borrow_records_item`：`CREATE INDEX ix_borrow_records_item ON public.borrow_records USING btree (item_id, out_at DESC)`
- `ix_borrow_records_returned_by`：`CREATE INDEX ix_borrow_records_returned_by ON public.borrow_records USING btree (returned_by_member_id)`
- `ux_borrow_records_active_item`：`CREATE UNIQUE INDEX ux_borrow_records_active_item ON public.borrow_records USING btree (item_id) WHERE (returned_at IS NULL)`

### `cabinet_structure_revisions`

| 列 | 类型 | 可空 | 默认值 | 注释 |
|----|------|------|--------|------|
| `id` | `uuid` | 否 | — | — |
| `family_id` | `uuid` | 否 | — | — |
| `cabinet_id` | `uuid` | 否 | — | — |
| `revision` | `integer` | 否 | — | — |
| `structure_before` | `jsonb` | 否 | — | — |
| `structure_after` | `jsonb` | 否 | — | — |
| `migration_report` | `jsonb` | 否 | `'{}'::jsonb` | — |
| `created_by` | `uuid` | 是 | — | — |
| `created_at` | `timestamp with time zone` | 否 | `now()` | — |

约束：

- `cabinet_structure_revisions_pkey` 主键：`PRIMARY KEY (id)`
- `cabinet_structure_revisions_cabinet_id_revision_key` 唯一：`UNIQUE (cabinet_id, revision)`
- `fk_cabinet_structure_revisions_cabinet` 外键：`FOREIGN KEY (cabinet_id) REFERENCES cabinets(id) ON DELETE CASCADE`
- `fk_cabinet_structure_revisions_created_by` 外键：`FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL`
- `fk_cabinet_structure_revisions_family` 外键：`FOREIGN KEY (family_id) REFERENCES families(id) ON DELETE CASCADE`

索引：

- `cabinet_structure_revisions_cabinet_id_revision_key`：`CREATE UNIQUE INDEX cabinet_structure_revisions_cabinet_id_revision_key ON public.cabinet_structure_revisions USING btree (cabinet_id, revision)`（约束支撑索引）
- `cabinet_structure_revisions_pkey`：`CREATE UNIQUE INDEX cabinet_structure_revisions_pkey ON public.cabinet_structure_revisions USING btree (id)`（约束支撑索引）
- `ix_cabinet_structure_revisions_created_by`：`CREATE INDEX ix_cabinet_structure_revisions_created_by ON public.cabinet_structure_revisions USING btree (created_by)`
- `ix_cabinet_structure_revisions_family_id`：`CREATE INDEX ix_cabinet_structure_revisions_family_id ON public.cabinet_structure_revisions USING btree (family_id)`

### `cabinets`

| 列 | 类型 | 可空 | 默认值 | 注释 |
|----|------|------|--------|------|
| `id` | `uuid` | 否 | — | — |
| `family_id` | `uuid` | 否 | — | — |
| `room_id` | `uuid` | 否 | — | — |
| `name` | `text` | 否 | — | — |
| `template` | `text` | 否 | — | — |
| `structure` | `jsonb` | 否 | — | — |
| `structure_revision` | `integer` | 否 | `1` | — |
| `generator_version` | `integer` | 否 | `1` | — |
| `cover_file_id` | `uuid` | 是 | — | — |
| `sort_order` | `integer` | 否 | `0` | — |
| `note` | `text` | 是 | — | — |
| `version` | `integer` | 否 | `1` | — |
| `created_at` | `timestamp with time zone` | 否 | `now()` | — |
| `updated_at` | `timestamp with time zone` | 否 | `now()` | — |
| `deleted_at` | `timestamp with time zone` | 是 | — | — |

约束：

- `cabinets_pkey` 主键：`PRIMARY KEY (id)`
- `cabinets_id_family_id_key` 唯一：`UNIQUE (id, family_id)`
- `cabinets_template_check` CHECK：`CHECK (template = ANY (ARRAY['wardrobe'::text, 'drawer_unit'::text, 'wall_cabinet'::text, 'bookshelf'::text, 'shoe_rack'::text, 'custom'::text]))`
- `fk_cabinets_cover_file` 外键：`FOREIGN KEY (cover_file_id) REFERENCES files(id) ON DELETE SET NULL`
- `fk_cabinets_family` 外键：`FOREIGN KEY (family_id) REFERENCES families(id) ON DELETE CASCADE`
- `fk_cabinets_room` 外键：`FOREIGN KEY (room_id) REFERENCES rooms(id) ON DELETE RESTRICT`

索引：

- `cabinets_id_family_id_key`：`CREATE UNIQUE INDEX cabinets_id_family_id_key ON public.cabinets USING btree (id, family_id)`（约束支撑索引）
- `cabinets_pkey`：`CREATE UNIQUE INDEX cabinets_pkey ON public.cabinets USING btree (id)`（约束支撑索引）
- `ix_cabinets_cover_file_id`：`CREATE INDEX ix_cabinets_cover_file_id ON public.cabinets USING btree (cover_file_id)`
- `ix_cabinets_family_room`：`CREATE INDEX ix_cabinets_family_room ON public.cabinets USING btree (family_id, room_id, sort_order) WHERE (deleted_at IS NULL)`
- `ix_cabinets_room_id`：`CREATE INDEX ix_cabinets_room_id ON public.cabinets USING btree (room_id)`

### `catalog_lookup_cache`

| 列 | 类型 | 可空 | 默认值 | 注释 |
|----|------|------|--------|------|
| `barcode` | `text` | 否 | — | — |
| `source` | `text` | 否 | — | — |
| `payload` | `jsonb` | 否 | — | — |
| `fetched_at` | `timestamp with time zone` | 否 | `now()` | — |
| `expires_at` | `timestamp with time zone` | 否 | — | — |

约束：

- `catalog_lookup_cache_pkey` 主键：`PRIMARY KEY (barcode, source)`

索引：

- `catalog_lookup_cache_pkey`：`CREATE UNIQUE INDEX catalog_lookup_cache_pkey ON public.catalog_lookup_cache USING btree (barcode, source)`（约束支撑索引）

### `catalog_products`

| 列 | 类型 | 可空 | 默认值 | 注释 |
|----|------|------|--------|------|
| `id` | `uuid` | 否 | — | — |
| `scope` | `text` | 否 | — | — |
| `family_id` | `uuid` | 是 | — | — |
| `name` | `text` | 否 | — | — |
| `brand` | `text` | 是 | — | — |
| `category` | `text` | 是 | — | — |
| `specs` | `jsonb` | 否 | `'[]'::jsonb` | — |
| `packaging` | `jsonb` | 是 | — | — |
| `color` | `text` | 是 | — | — |
| `size_cm` | `jsonb` | 是 | — | — |
| `suggested_stock` | `numeric(12,2)` | 是 | — | — |
| `suggested_place` | `text` | 是 | — | — |
| `tags` | `text[]` | 否 | `'{}'::text[]` | — |
| `source_ref` | `text` | 是 | — | — |
| `status` | `text` | 否 | `'active'::text` | — |
| `merged_into_id` | `uuid` | 是 | — | — |
| `version` | `integer` | 否 | `1` | — |
| `created_at` | `timestamp with time zone` | 否 | `now()` | — |
| `updated_at` | `timestamp with time zone` | 否 | `now()` | — |
| `manufacturer` | `text` | 是 | — | — |
| `description` | `text` | 是 | — | — |
| `source_image_url` | `text` | 是 | — | — |
| `source_image_fetched_at` | `timestamp with time zone` | 是 | — | — |

约束：

- `catalog_products_pkey` 主键：`PRIMARY KEY (id)`
- `catalog_products_check` CHECK：`CHECK ((scope = 'family'::text) = (family_id IS NOT NULL))`
- `catalog_products_scope_check` CHECK：`CHECK (scope = ANY (ARRAY['system'::text, 'family'::text, 'third_party_cache'::text]))`
- `catalog_products_status_check` CHECK：`CHECK (status = ANY (ARRAY['active'::text, 'deprecated'::text, 'merged'::text]))`
- `fk_catalog_products_family` 外键：`FOREIGN KEY (family_id) REFERENCES families(id) ON DELETE CASCADE`
- `fk_catalog_products_merged_into` 外键：`FOREIGN KEY (merged_into_id) REFERENCES catalog_products(id) ON DELETE SET NULL`

索引：

- `catalog_products_pkey`：`CREATE UNIQUE INDEX catalog_products_pkey ON public.catalog_products USING btree (id)`（约束支撑索引）
- `ix_catalog_products_family`：`CREATE INDEX ix_catalog_products_family ON public.catalog_products USING btree (family_id, status) WHERE (family_id IS NOT NULL)`
- `ix_catalog_products_merged_into_id`：`CREATE INDEX ix_catalog_products_merged_into_id ON public.catalog_products USING btree (merged_into_id)`
- `uq_catalog_products_third_party_source_ref`：`CREATE UNIQUE INDEX uq_catalog_products_third_party_source_ref ON public.catalog_products USING btree (source_ref) WHERE ((scope = 'third_party_cache'::text) AND (source_ref IS NOT NULL))`

### `categories`

| 列 | 类型 | 可空 | 默认值 | 注释 |
|----|------|------|--------|------|
| `id` | `uuid` | 否 | — | — |
| `family_id` | `uuid` | 是 | — | — |
| `parent_id` | `uuid` | 是 | — | — |
| `name` | `text` | 否 | — | — |
| `icon` | `text` | 是 | — | — |
| `color` | `text` | 是 | — | — |
| `sort_order` | `integer` | 否 | `0` | — |
| `is_system` | `boolean` | 否 | `false` | — |

约束：

- `categories_pkey` 主键：`PRIMARY KEY (id)`
- `categories_family_id_parent_id_name_key` 唯一：`UNIQUE NULLS NOT DISTINCT (family_id, parent_id, name)`
- `fk_categories_family` 外键：`FOREIGN KEY (family_id) REFERENCES families(id) ON DELETE CASCADE`
- `fk_categories_parent` 外键：`FOREIGN KEY (parent_id) REFERENCES categories(id) ON DELETE SET NULL`

索引：

- `categories_family_id_parent_id_name_key`：`CREATE UNIQUE INDEX categories_family_id_parent_id_name_key ON public.categories USING btree (family_id, parent_id, name) NULLS NOT DISTINCT`（约束支撑索引）
- `categories_pkey`：`CREATE UNIQUE INDEX categories_pkey ON public.categories USING btree (id)`（约束支撑索引）
- `ix_categories_family_sort`：`CREATE INDEX ix_categories_family_sort ON public.categories USING btree (family_id, sort_order, name)`
- `ix_categories_parent_id`：`CREATE INDEX ix_categories_parent_id ON public.categories USING btree (parent_id)`

### `cells`

| 列 | 类型 | 可空 | 默认值 | 注释 |
|----|------|------|--------|------|
| `id` | `uuid` | 否 | — | — |
| `family_id` | `uuid` | 否 | — | — |
| `cabinet_id` | `uuid` | 否 | — | — |
| `cell_key` | `text` | 否 | — | — |
| `section_index` | `integer` | 否 | — | — |
| `row_index` | `integer` | 否 | — | — |
| `slot_index` | `integer` | 否 | — | — |
| `kind` | `text` | 否 | — | — |
| `x` | `numeric(6,4)` | 否 | — | — |
| `y` | `numeric(6,4)` | 否 | — | — |
| `w` | `numeric(6,4)` | 否 | — | — |
| `h` | `numeric(6,4)` | 否 | — | — |
| `capacity_points` | `numeric(5,1)` | 否 | — | — |
| `structure_revision` | `integer` | 否 | — | — |
| `created_at` | `timestamp with time zone` | 否 | `now()` | — |
| `updated_at` | `timestamp with time zone` | 否 | `now()` | — |
| `deleted_at` | `timestamp with time zone` | 是 | — | — |

约束：

- `cells_pkey` 主键：`PRIMARY KEY (id)`
- `cells_id_family_id_key` 唯一：`UNIQUE (id, family_id)`
- `cells_capacity_points_check` CHECK：`CHECK (capacity_points > 0::numeric)`
- `cells_check` CHECK：`CHECK (x >= 0::numeric AND y >= 0::numeric AND w > 0::numeric AND h > 0::numeric AND (x + w) <= 1.0001 AND (y + h) <= 1.0001)`
- `cells_kind_check` CHECK：`CHECK (kind = ANY (ARRAY['shelf'::text, 'drawer'::text, 'hanging'::text]))`
- `fk_cells_cabinet_family` 外键：`FOREIGN KEY (cabinet_id, family_id) REFERENCES cabinets(id, family_id) ON DELETE CASCADE`
- `fk_cells_family` 外键：`FOREIGN KEY (family_id) REFERENCES families(id) ON DELETE CASCADE`

索引：

- `cells_id_family_id_key`：`CREATE UNIQUE INDEX cells_id_family_id_key ON public.cells USING btree (id, family_id)`（约束支撑索引）
- `cells_pkey`：`CREATE UNIQUE INDEX cells_pkey ON public.cells USING btree (id)`（约束支撑索引）
- `ix_cells_cabinet`：`CREATE INDEX ix_cells_cabinet ON public.cells USING btree (cabinet_id) WHERE (deleted_at IS NULL)`
- `ix_cells_family_id`：`CREATE INDEX ix_cells_family_id ON public.cells USING btree (family_id)`
- `uq_cells_key`：`CREATE UNIQUE INDEX uq_cells_key ON public.cells USING btree (cell_key) WHERE (deleted_at IS NULL)`

### `clay_model_revisions`

| 列 | 类型 | 可空 | 默认值 | 注释 |
|----|------|------|--------|------|
| `model_id` | `uuid` | 否 | — | — |
| `revision` | `integer` | 否 | — | — |
| `revision_hash` | `bytea` | 否 | — | — |
| `source_hash` | `bytea` | 否 | — | — |
| `ir_hash` | `bytea` | 否 | — | — |
| `source` | `text` | 否 | — | — |
| `source_bytes` | `integer` | 否 | — | — |
| `ir` | `jsonb` | 否 | — | — |
| `ir_bytes` | `integer` | 否 | — | — |
| `kit_version` | `text` | 否 | — | — |
| `clay_ir_version` | `integer` | 否 | — | — |
| `compiler_version` | `text` | 否 | — | — |
| `sandbox_version` | `text` | 否 | — | — |
| `quality_profile` | `text` | 否 | `'standard'::text` | — |
| `compile_color` | `text` | 否 | — | — |
| `compile_dims_cm` | `jsonb` | 否 | — | — |
| `node_count` | `integer` | 否 | — | — |
| `part_count` | `integer` | 否 | — | — |
| `triangle_count` | `integer` | 否 | — | — |
| `origin` | `text` | 否 | — | — |
| `generator` | `text` | 是 | — | — |
| `run_id` | `uuid` | 是 | — | — |
| `reference_file_ids` | `uuid[]` | 否 | `'{}'::uuid[]` | — |
| `review_summary` | `jsonb` | 否 | `'{}'::jsonb` | — |
| `palette_remap` | `jsonb` | 否 | `'[]'::jsonb` | — |
| `status` | `text` | 否 | `'processing'::text` | — |
| `render_key` | `text` | 是 | — | — |
| `thumb_file_id` | `uuid` | 是 | — | — |
| `preview_file_ids` | `uuid[]` | 否 | `'{}'::uuid[]` | — |
| `created_by` | `uuid` | 是 | — | — |
| `created_at` | `timestamp with time zone` | 否 | `now()` | — |
| `updated_at` | `timestamp with time zone` | 否 | `now()` | — |

约束：

- `clay_model_revisions_pkey` 主键：`PRIMARY KEY (model_id, revision)`
- `clay_model_revisions_model_id_revision_hash_key` 唯一：`UNIQUE (model_id, revision_hash)`
- `clay_model_revisions_clay_ir_version_check` CHECK：`CHECK (clay_ir_version >= 1)`
- `clay_model_revisions_compile_color_check` CHECK：`CHECK (compile_color ~ '^#[0-9a-fA-F]{6}$'::text)`
- `clay_model_revisions_compile_dims_cm_check` CHECK：`CHECK (jsonb_array_length(compile_dims_cm) = 3)`
- `clay_model_revisions_generator_check` CHECK：`CHECK (generator IS NULL OR char_length(generator) <= 80)`
- `clay_model_revisions_ir_bytes_check` CHECK：`CHECK (ir_bytes >= 1 AND ir_bytes <= 262144)`
- `clay_model_revisions_node_count_check` CHECK：`CHECK (node_count >= 1 AND node_count <= 160)`
- `clay_model_revisions_origin_check` CHECK：`CHECK (origin = ANY (ARRAY['ai_generated'::text, 'human_edited'::text, 'system'::text]))`
- `clay_model_revisions_part_count_check` CHECK：`CHECK (part_count >= 1 AND part_count <= 48)`
- `clay_model_revisions_quality_profile_check` CHECK：`CHECK (quality_profile = 'standard'::text)`
- `clay_model_revisions_render_key_check` CHECK：`CHECK (render_key IS NULL OR render_key ~ '^[0-9a-f]{64}$'::text)`
- `clay_model_revisions_revision_check` CHECK：`CHECK (revision >= 1)`
- `clay_model_revisions_source_bytes_check` CHECK：`CHECK (source_bytes >= 1 AND source_bytes <= 49152)`
- `clay_model_revisions_status_check` CHECK：`CHECK (status = ANY (ARRAY['processing'::text, 'available'::text, 'deprecated'::text, 'archived'::text]))`
- `clay_model_revisions_triangle_count_check` CHECK：`CHECK (triangle_count >= 1 AND triangle_count <= 80000)`
- `clay_model_revisions_created_by_fkey` 外键：`FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL`
- `clay_model_revisions_model_id_fkey` 外键：`FOREIGN KEY (model_id) REFERENCES clay_models(id) ON DELETE CASCADE`
- `clay_model_revisions_run_id_fkey` 外键：`FOREIGN KEY (run_id) REFERENCES runs(id) ON DELETE SET NULL`
- `clay_model_revisions_thumb_file_id_fkey` 外键：`FOREIGN KEY (thumb_file_id) REFERENCES files(id) ON DELETE SET NULL`

索引：

- `clay_model_revisions_model_id_revision_hash_key`：`CREATE UNIQUE INDEX clay_model_revisions_model_id_revision_hash_key ON public.clay_model_revisions USING btree (model_id, revision_hash)`（约束支撑索引）
- `clay_model_revisions_pkey`：`CREATE UNIQUE INDEX clay_model_revisions_pkey ON public.clay_model_revisions USING btree (model_id, revision)`（约束支撑索引）
- `ix_clay_model_revisions_created_by`：`CREATE INDEX ix_clay_model_revisions_created_by ON public.clay_model_revisions USING btree (created_by)`
- `ix_clay_model_revisions_run_id`：`CREATE INDEX ix_clay_model_revisions_run_id ON public.clay_model_revisions USING btree (run_id)`
- `ix_clay_model_revisions_thumb_file_id`：`CREATE INDEX ix_clay_model_revisions_thumb_file_id ON public.clay_model_revisions USING btree (thumb_file_id)`
- `ix_clay_revisions_ir_hash`：`CREATE INDEX ix_clay_revisions_ir_hash ON public.clay_model_revisions USING btree (ir_hash)`
- `ix_clay_revisions_kit`：`CREATE INDEX ix_clay_revisions_kit ON public.clay_model_revisions USING btree (kit_version, clay_ir_version, status)`
- `ix_clay_revisions_model_status`：`CREATE INDEX ix_clay_revisions_model_status ON public.clay_model_revisions USING btree (model_id, status, revision DESC)`

### `clay_models`

| 列 | 类型 | 可空 | 默认值 | 注释 |
|----|------|------|--------|------|
| `id` | `uuid` | 否 | — | — |
| `scope` | `text` | 否 | — | — |
| `family_id` | `uuid` | 是 | — | — |
| `name` | `text` | 否 | — | — |
| `aliases` | `jsonb` | 否 | `'[]'::jsonb` | — |
| `category` | `text` | 否 | — | — |
| `shape_category` | `text` | 是 | — | — |
| `tags` | `text[]` | 否 | `'{}'::text[]` | — |
| `default_dims_cm` | `jsonb` | 否 | — | — |
| `default_color` | `text` | 否 | `'#D8C7B2'::text` | — |
| `cover_file_id` | `uuid` | 是 | — | — |
| `packaging_of` | `uuid` | 是 | — | — |
| `license` | `jsonb` | 是 | — | — |
| `credit` | `text` | 是 | — | — |
| `model_status` | `text` | 否 | `'active'::text` | — |
| `version` | `integer` | 否 | `1` | — |
| `created_by` | `uuid` | 是 | — | — |
| `updated_by` | `uuid` | 是 | — | — |
| `created_at` | `timestamp with time zone` | 否 | `now()` | — |
| `updated_at` | `timestamp with time zone` | 否 | `now()` | — |
| `deleted_at` | `timestamp with time zone` | 是 | — | — |

约束：

- `clay_models_pkey` 主键：`PRIMARY KEY (id)`
- `clay_models_category_check` CHECK：`CHECK (char_length(category) >= 1 AND char_length(category) <= 40)`
- `clay_models_check` CHECK：`CHECK ((scope = 'family'::text) = (family_id IS NOT NULL))`
- `clay_models_check1` CHECK：`CHECK (packaging_of IS NULL OR packaging_of <> id)`
- `clay_models_credit_check` CHECK：`CHECK (credit IS NULL OR char_length(credit) <= 200)`
- `clay_models_default_color_check` CHECK：`CHECK (default_color ~ '^#[0-9a-fA-F]{6}$'::text)`
- `clay_models_default_dims_cm_check` CHECK：`CHECK (jsonb_array_length(default_dims_cm) = 3)`
- `clay_models_model_status_check` CHECK：`CHECK (model_status = ANY (ARRAY['active'::text, 'deprecated'::text, 'archived'::text]))`
- `clay_models_name_check` CHECK：`CHECK (char_length(name) >= 1 AND char_length(name) <= 80)`
- `clay_models_scope_check` CHECK：`CHECK (scope = ANY (ARRAY['system'::text, 'family'::text]))`
- `clay_models_version_check` CHECK：`CHECK (version >= 1)`
- `clay_models_cover_file_id_fkey` 外键：`FOREIGN KEY (cover_file_id) REFERENCES files(id) ON DELETE SET NULL`
- `clay_models_created_by_fkey` 外键：`FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL`
- `clay_models_family_id_fkey` 外键：`FOREIGN KEY (family_id) REFERENCES families(id) ON DELETE CASCADE`
- `clay_models_packaging_of_fkey` 外键：`FOREIGN KEY (packaging_of) REFERENCES clay_models(id) ON DELETE SET NULL`
- `clay_models_updated_by_fkey` 外键：`FOREIGN KEY (updated_by) REFERENCES users(id) ON DELETE SET NULL`

索引：

- `clay_models_pkey`：`CREATE UNIQUE INDEX clay_models_pkey ON public.clay_models USING btree (id)`（约束支撑索引）
- `ix_clay_models_cover_file_id`：`CREATE INDEX ix_clay_models_cover_file_id ON public.clay_models USING btree (cover_file_id)`
- `ix_clay_models_created_by`：`CREATE INDEX ix_clay_models_created_by ON public.clay_models USING btree (created_by)`
- `ix_clay_models_name_trgm`：`CREATE INDEX ix_clay_models_name_trgm ON public.clay_models USING gin (name gin_trgm_ops)`
- `ix_clay_models_packaging_of`：`CREATE INDEX ix_clay_models_packaging_of ON public.clay_models USING btree (packaging_of)`
- `ix_clay_models_scope_status`：`CREATE INDEX ix_clay_models_scope_status ON public.clay_models USING btree (scope, model_status) WHERE (deleted_at IS NULL)`
- `ix_clay_models_updated_by`：`CREATE INDEX ix_clay_models_updated_by ON public.clay_models USING btree (updated_by)`
- `uq_clay_models_family_name`：`CREATE UNIQUE INDEX uq_clay_models_family_name ON public.clay_models USING btree (family_id, lower(name)) WHERE ((family_id IS NOT NULL) AND (deleted_at IS NULL))`

### `clay_render_clients`

| 列 | 类型 | 可空 | 默认值 | 注释 |
|----|------|------|--------|------|
| `id` | `uuid` | 否 | — | — |
| `family_id` | `uuid` | 否 | — | — |
| `user_id` | `uuid` | 否 | — | — |
| `client_key` | `text` | 否 | — | — |
| `renderer_version` | `text` | 否 | — | — |
| `platform` | `text` | 否 | — | — |
| `max_concurrent` | `integer` | 否 | `1` | — |
| `state` | `text` | 否 | `'online'::text` | — |
| `capabilities` | `jsonb` | 否 | `'{}'::jsonb` | — |
| `last_heartbeat_at` | `timestamp with time zone` | 否 | `now()` | — |
| `expires_at` | `timestamp with time zone` | 否 | — | — |
| `created_at` | `timestamp with time zone` | 否 | `now()` | — |
| `updated_at` | `timestamp with time zone` | 否 | `now()` | — |
| `session_id` | `text` | 是 | — | — |
| `visible` | `boolean` | 否 | `true` | — |
| `busy` | `boolean` | 否 | `false` | — |
| `version_manifest` | `jsonb` | 否 | `'{}'::jsonb` | — |
| `lease_expires_at` | `timestamp with time zone` | 否 | — | 在线租约到期；与 expires_at 同步维护 |

约束：

- `clay_render_clients_pkey` 主键：`PRIMARY KEY (id)`
- `clay_render_clients_family_id_user_id_client_key_key` 唯一：`UNIQUE (family_id, user_id, client_key)`
- `clay_render_clients_client_key_check` CHECK：`CHECK (char_length(client_key) >= 8 AND char_length(client_key) <= 64)`
- `clay_render_clients_max_concurrent_check` CHECK：`CHECK (max_concurrent >= 1 AND max_concurrent <= 4)`
- `clay_render_clients_platform_check` CHECK：`CHECK (char_length(platform) >= 1 AND char_length(platform) <= 40)`
- `clay_render_clients_renderer_version_check` CHECK：`CHECK (char_length(renderer_version) >= 1 AND char_length(renderer_version) <= 120)`
- `clay_render_clients_session_id_length` CHECK：`CHECK (session_id IS NULL OR char_length(session_id) >= 8 AND char_length(session_id) <= 120) NOT VALID`（NOT VALID）
- `clay_render_clients_state_check` CHECK：`CHECK (state = ANY (ARRAY['online'::text, 'draining'::text, 'offline'::text]))`
- `clay_render_clients_family_id_fkey` 外键：`FOREIGN KEY (family_id) REFERENCES families(id) ON DELETE CASCADE`
- `clay_render_clients_user_id_fkey` 外键：`FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE`

索引：

- `clay_render_clients_family_id_user_id_client_key_key`：`CREATE UNIQUE INDEX clay_render_clients_family_id_user_id_client_key_key ON public.clay_render_clients USING btree (family_id, user_id, client_key)`（约束支撑索引）
- `clay_render_clients_pkey`：`CREATE UNIQUE INDEX clay_render_clients_pkey ON public.clay_render_clients USING btree (id)`（约束支撑索引）
- `ix_clay_render_clients_online`：`CREATE INDEX ix_clay_render_clients_online ON public.clay_render_clients USING btree (family_id, expires_at) WHERE (state = 'online'::text)`
- `ix_clay_render_clients_session`：`CREATE INDEX ix_clay_render_clients_session ON public.clay_render_clients USING btree (session_id) WHERE (session_id IS NOT NULL)`
- `ix_clay_render_clients_user_id`：`CREATE INDEX ix_clay_render_clients_user_id ON public.clay_render_clients USING btree (user_id)`

### `clay_render_tasks`

| 列 | 类型 | 可空 | 默认值 | 注释 |
|----|------|------|--------|------|
| `id` | `uuid` | 否 | — | — |
| `family_id` | `uuid` | 否 | — | — |
| `user_id` | `uuid` | 是 | — | — |
| `model_id` | `uuid` | 否 | — | — |
| `revision` | `integer` | 是 | — | — |
| `purpose` | `text` | 否 | — | — |
| `ir_hash` | `text` | 否 | — | — |
| `render_key` | `text` | 是 | — | — |
| `view_set_version` | `text` | 否 | — | — |
| `views` | `jsonb` | 否 | `'[]'::jsonb` | — |
| `state` | `text` | 否 | `'queued'::text` | — |
| `attempts` | `integer` | 否 | `0` | — |
| `max_attempts` | `integer` | 否 | `2` | — |
| `claimed_by` | `uuid` | 是 | — | — |
| `lease_token` | `text` | 是 | — | — |
| `claimed_at` | `timestamp with time zone` | 是 | — | — |
| `lease_expires_at` | `timestamp with time zone` | 是 | — | — |
| `deadline_at` | `timestamp with time zone` | 是 | — | — |
| `completed_at` | `timestamp with time zone` | 是 | — | — |
| `result` | `jsonb` | 是 | — | — |
| `error` | `jsonb` | 是 | — | — |
| `fallback_job_id` | `uuid` | 是 | — | — |
| `created_at` | `timestamp with time zone` | 否 | `now()` | — |
| `updated_at` | `timestamp with time zone` | 否 | `now()` | — |
| `run_id` | `uuid` | 是 | — | — |
| `kind` | `text` | 否 | `'final-five'::text` | author-check=作者自检, final-five=最终五视图, preview=预览 |
| `ir` | `jsonb` | 是 | — | 任务 IR 快照（只下发 IR，不下发 Source；authoring 无 revision 时必需） |
| `expected` | `jsonb` | 否 | `'{}'::jsonb` | 期望视图/尺寸/格式/版本身份（客户端领取时校验） |
| `rendered_by` | `text` | 是 | — | — |
| `fallback_reason` | `text` | 是 | — | — |

约束：

- `clay_render_tasks_pkey` 主键：`PRIMARY KEY (id)`
- `clay_render_tasks_attempts_check` CHECK：`CHECK (attempts >= 0 AND attempts <= 10)`
- `clay_render_tasks_ir_hash_check` CHECK：`CHECK (ir_hash ~ '^[0-9a-f]{64}$'::text)`
- `clay_render_tasks_kind_check` CHECK：`CHECK (kind = ANY (ARRAY['author-check'::text, 'final-five'::text, 'preview'::text])) NOT VALID`（NOT VALID）
- `clay_render_tasks_lease_token_check` CHECK：`CHECK (lease_token IS NULL OR char_length(lease_token) >= 16 AND char_length(lease_token) <= 96)`
- `clay_render_tasks_max_attempts_check` CHECK：`CHECK (max_attempts >= 1 AND max_attempts <= 5)`
- `clay_render_tasks_purpose_check` CHECK：`CHECK (purpose = ANY (ARRAY['model_render'::text, 'authoring_preview'::text]))`
- `clay_render_tasks_render_key_check` CHECK：`CHECK (render_key IS NULL OR render_key ~ '^[0-9a-f]{64}$'::text)`
- `clay_render_tasks_rendered_by_check` CHECK：`CHECK (rendered_by IS NULL OR (rendered_by = ANY (ARRAY['client'::text, 'server'::text]))) NOT VALID`（NOT VALID）
- `clay_render_tasks_revision_check` CHECK：`CHECK (revision >= 1)`
- `clay_render_tasks_state_check` CHECK：`CHECK (state = ANY (ARRAY['queued'::text, 'claimed'::text, 'validated'::text, 'expired'::text, 'server_fallback'::text, 'failed'::text, 'canceled'::text]))`
- `clay_render_tasks_view_set_version_check` CHECK：`CHECK (char_length(view_set_version) >= 1 AND char_length(view_set_version) <= 40)`
- `clay_render_tasks_claimed_by_fkey` 外键：`FOREIGN KEY (claimed_by) REFERENCES clay_render_clients(id) ON DELETE SET NULL`
- `clay_render_tasks_fallback_job_id_fkey` 外键：`FOREIGN KEY (fallback_job_id) REFERENCES jobs(id) ON DELETE SET NULL`
- `clay_render_tasks_family_id_fkey` 外键：`FOREIGN KEY (family_id) REFERENCES families(id) ON DELETE CASCADE`
- `clay_render_tasks_model_id_fkey` 外键：`FOREIGN KEY (model_id) REFERENCES clay_models(id) ON DELETE CASCADE`
- `clay_render_tasks_run_id_fkey` 外键：`FOREIGN KEY (run_id) REFERENCES runs(id) ON DELETE SET NULL`
- `clay_render_tasks_user_id_fkey` 外键：`FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL`

索引：

- `clay_render_tasks_pkey`：`CREATE UNIQUE INDEX clay_render_tasks_pkey ON public.clay_render_tasks USING btree (id)`（约束支撑索引）
- `ix_clay_render_tasks_claimed_by`：`CREATE INDEX ix_clay_render_tasks_claimed_by ON public.clay_render_tasks USING btree (claimed_by)`
- `ix_clay_render_tasks_deadline`：`CREATE INDEX ix_clay_render_tasks_deadline ON public.clay_render_tasks USING btree (deadline_at) WHERE (state = ANY (ARRAY['queued'::text, 'claimed'::text]))`
- `ix_clay_render_tasks_fallback_job_id`：`CREATE INDEX ix_clay_render_tasks_fallback_job_id ON public.clay_render_tasks USING btree (fallback_job_id)`
- `ix_clay_render_tasks_kind_state`：`CREATE INDEX ix_clay_render_tasks_kind_state ON public.clay_render_tasks USING btree (kind, state, created_at)`
- `ix_clay_render_tasks_lease`：`CREATE INDEX ix_clay_render_tasks_lease ON public.clay_render_tasks USING btree (lease_expires_at) WHERE (state = 'claimed'::text)`
- `ix_clay_render_tasks_model_id`：`CREATE INDEX ix_clay_render_tasks_model_id ON public.clay_render_tasks USING btree (model_id)`
- `ix_clay_render_tasks_model_id_revision`：`CREATE INDEX ix_clay_render_tasks_model_id_revision ON public.clay_render_tasks USING btree (model_id, revision)`
- `ix_clay_render_tasks_pick`：`CREATE INDEX ix_clay_render_tasks_pick ON public.clay_render_tasks USING btree (state, purpose, created_at) WHERE (state = ANY (ARRAY['queued'::text, 'claimed'::text]))`
- `ix_clay_render_tasks_run`：`CREATE INDEX ix_clay_render_tasks_run ON public.clay_render_tasks USING btree (run_id) WHERE (run_id IS NOT NULL)`
- `ix_clay_render_tasks_user_id`：`CREATE INDEX ix_clay_render_tasks_user_id ON public.clay_render_tasks USING btree (user_id)`
- `uq_clay_render_tasks_active`：`CREATE UNIQUE INDEX uq_clay_render_tasks_active ON public.clay_render_tasks USING btree (family_id, model_id, revision, purpose) WHERE (state = ANY (ARRAY['queued'::text, 'claimed'::text, 'server_fallback'::text]))`
- `uq_clay_render_tasks_authoring_active`：`CREATE UNIQUE INDEX uq_clay_render_tasks_authoring_active ON public.clay_render_tasks USING btree (run_id, ir_hash, kind) WHERE ((state = ANY (ARRAY['queued'::text, 'claimed'::text, 'server_fallback'::text])) AND (run_id IS NOT NULL) AND (kind = 'author-check'::text))`

### `code_bindings`

| 列 | 类型 | 可空 | 默认值 | 注释 |
|----|------|------|--------|------|
| `id` | `uuid` | 否 | — | — |
| `family_id` | `uuid` | 否 | — | — |
| `code_id` | `uuid` | 否 | — | — |
| `entity_type` | `text` | 否 | — | — |
| `entity_id` | `uuid` | 否 | — | — |
| `entity_name_snapshot` | `text` | 否 | — | — |
| `bound_at` | `timestamp with time zone` | 否 | `now()` | — |
| `unbound_at` | `timestamp with time zone` | 是 | — | — |
| `close_reason` | `text` | 是 | — | — |
| `actor_user_id` | `uuid` | 是 | — | — |

约束：

- `pk_code_bindings` 主键：`PRIMARY KEY (id)`
- `ck_code_bindings_close_reason` CHECK：`CHECK (close_reason IS NULL OR (close_reason = ANY (ARRAY['transferred'::text, 'retired'::text, 'entity_purged'::text])))`
- `ck_code_bindings_entity_type` CHECK：`CHECK (entity_type = ANY (ARRAY['item'::text, 'container'::text]))`
- `ck_code_bindings_time` CHECK：`CHECK ((unbound_at IS NULL) = (close_reason IS NULL))`
- `fk_code_bindings_actor` 外键：`FOREIGN KEY (actor_user_id) REFERENCES users(id) ON DELETE SET NULL`
- `fk_code_bindings_code` 外键：`FOREIGN KEY (code_id, family_id) REFERENCES codes(id, family_id) ON DELETE RESTRICT`
- `fk_code_bindings_family` 外键：`FOREIGN KEY (family_id) REFERENCES families(id) ON DELETE CASCADE`

索引：

- `ix_code_bindings_actor`：`CREATE INDEX ix_code_bindings_actor ON public.code_bindings USING btree (actor_user_id) WHERE (actor_user_id IS NOT NULL)`
- `ix_code_bindings_code_bound`：`CREATE INDEX ix_code_bindings_code_bound ON public.code_bindings USING btree (code_id, bound_at DESC)`
- `ix_code_bindings_entity`：`CREATE INDEX ix_code_bindings_entity ON public.code_bindings USING btree (entity_type, entity_id)`
- `ix_code_bindings_family`：`CREATE INDEX ix_code_bindings_family ON public.code_bindings USING btree (family_id, bound_at DESC)`
- `pk_code_bindings`：`CREATE UNIQUE INDEX pk_code_bindings ON public.code_bindings USING btree (id)`（约束支撑索引）
- `uq_code_bindings_open_code`：`CREATE UNIQUE INDEX uq_code_bindings_open_code ON public.code_bindings USING btree (code_id) WHERE (unbound_at IS NULL)`
- `uq_code_bindings_open_entity`：`CREATE UNIQUE INDEX uq_code_bindings_open_entity ON public.code_bindings USING btree (entity_type, entity_id) WHERE (unbound_at IS NULL)`

### `code_namespaces`

| 列 | 类型 | 可空 | 默认值 | 注释 |
|----|------|------|--------|------|
| `id` | `uuid` | 否 | — | — |
| `family_id` | `uuid` | 否 | — | — |
| `prefix` | `character(4)` | 否 | — | — |
| `next_item_serial` | `integer` | 否 | `1` | — |
| `next_container_serial` | `integer` | 否 | `1` | — |
| `created_at` | `timestamp with time zone` | 否 | `now()` | — |
| `updated_at` | `timestamp with time zone` | 否 | `now()` | — |

约束：

- `pk_code_namespaces` 主键：`PRIMARY KEY (id)`
- `uq_code_namespaces_family` 唯一：`UNIQUE (family_id)`
- `uq_code_namespaces_prefix` 唯一：`UNIQUE (prefix)`
- `ck_code_namespaces_next_container_serial` CHECK：`CHECK (next_container_serial >= 1 AND next_container_serial <= 1000000)`
- `ck_code_namespaces_next_item_serial` CHECK：`CHECK (next_item_serial >= 1 AND next_item_serial <= 1000000)`
- `ck_code_namespaces_prefix` CHECK：`CHECK (prefix::text ~ '^[0-9]{4}$'::text)`
- `fk_code_namespaces_family` 外键：`FOREIGN KEY (family_id) REFERENCES families(id) ON DELETE CASCADE`

索引：

- `pk_code_namespaces`：`CREATE UNIQUE INDEX pk_code_namespaces ON public.code_namespaces USING btree (id)`（约束支撑索引）
- `uq_code_namespaces_family`：`CREATE UNIQUE INDEX uq_code_namespaces_family ON public.code_namespaces USING btree (family_id)`（约束支撑索引）
- `uq_code_namespaces_prefix`：`CREATE UNIQUE INDEX uq_code_namespaces_prefix ON public.code_namespaces USING btree (prefix)`（约束支撑索引）

### `codes`

| 列 | 类型 | 可空 | 默认值 | 注释 |
|----|------|------|--------|------|
| `id` | `uuid` | 否 | — | — |
| `family_id` | `uuid` | 否 | — | — |
| `namespace` | `character(4)` | 否 | — | — |
| `type` | `smallint` | 否 | — | — |
| `serial` | `integer` | 否 | — | — |
| `code` | `text` | 否 | — | — |
| `state` | `text` | 否 | `'active'::text` | — |
| `retired_at` | `timestamp with time zone` | 是 | — | — |
| `retired_reason` | `text` | 是 | — | — |
| `version` | `integer` | 否 | `1` | — |
| `created_at` | `timestamp with time zone` | 否 | `now()` | — |
| `updated_at` | `timestamp with time zone` | 否 | `now()` | — |

约束：

- `pk_codes` 主键：`PRIMARY KEY (id)`
- `uq_codes_code` 唯一：`UNIQUE (code)`
- `uq_codes_id_family` 唯一：`UNIQUE (id, family_id)`
- `uq_codes_ns_type_serial` 唯一：`UNIQUE (namespace, type, serial)`
- `ck_codes_code_format` CHECK：`CHECK (code = gw_label_format(namespace, type, serial))`
- `ck_codes_retired_consistent` CHECK：`CHECK (state = 'retired'::text AND retired_at IS NOT NULL AND retired_reason IS NOT NULL OR state = 'active'::text AND retired_at IS NULL AND retired_reason IS NULL)`
- `ck_codes_retired_pair` CHECK：`CHECK ((retired_at IS NULL) = (retired_reason IS NULL))`
- `ck_codes_retired_reason` CHECK：`CHECK (retired_reason IS NULL OR (retired_reason = ANY (ARRAY['label_lost'::text, 'label_damaged'::text, 'manual'::text, 'replaced_by_transfer'::text, 'entity_purged'::text])))`
- `ck_codes_serial` CHECK：`CHECK (serial >= 1 AND serial <= 999999)`
- `ck_codes_state` CHECK：`CHECK (state = ANY (ARRAY['active'::text, 'retired'::text]))`
- `ck_codes_type` CHECK：`CHECK (type = ANY (ARRAY[1, 2]))`
- `ck_codes_version` CHECK：`CHECK (version > 0)`
- `fk_codes_family` 外键：`FOREIGN KEY (family_id) REFERENCES families(id) ON DELETE CASCADE`

索引：

- `ix_codes_family_created`：`CREATE INDEX ix_codes_family_created ON public.codes USING btree (family_id, created_at DESC, id DESC)`
- `ix_codes_family_state_created`：`CREATE INDEX ix_codes_family_state_created ON public.codes USING btree (family_id, state, created_at DESC, id DESC)`
- `pk_codes`：`CREATE UNIQUE INDEX pk_codes ON public.codes USING btree (id)`（约束支撑索引）
- `uq_codes_code`：`CREATE UNIQUE INDEX uq_codes_code ON public.codes USING btree (code)`（约束支撑索引）
- `uq_codes_id_family`：`CREATE UNIQUE INDEX uq_codes_id_family ON public.codes USING btree (id, family_id)`（约束支撑索引）
- `uq_codes_ns_type_serial`：`CREATE UNIQUE INDEX uq_codes_ns_type_serial ON public.codes USING btree (namespace, type, serial)`（约束支撑索引）

### `containers`

| 列 | 类型 | 可空 | 默认值 | 注释 |
|----|------|------|--------|------|
| `id` | `uuid` | 否 | — | — |
| `family_id` | `uuid` | 否 | — | — |
| `cabinet_id` | `uuid` | 否 | — | — |
| `cell_id` | `uuid` | 是 | — | — |
| `parent_container_id` | `uuid` | 是 | — | — |
| `kind` | `text` | 否 | — | — |
| `name` | `text` | 否 | — | — |
| `color` | `text` | 是 | — | — |
| `capacity_points` | `numeric(5,1)` | 是 | — | — |
| `compartments` | `jsonb` | 否 | `'{"columns": []}'::jsonb` | — |
| `placement_layer` | `integer` | 否 | `0` | — |
| `placement_column` | `integer` | 否 | `0` | — |
| `placement_units` | `integer` | 否 | `1` | — |
| `depth` | `smallint` | 否 | `0` | — |
| `sort_order` | `integer` | 否 | `0` | — |
| `version` | `integer` | 否 | `1` | — |
| `created_at` | `timestamp with time zone` | 否 | `now()` | — |
| `updated_at` | `timestamp with time zone` | 否 | `now()` | — |
| `deleted_at` | `timestamp with time zone` | 是 | — | — |

约束：

- `containers_pkey` 主键：`PRIMARY KEY (id)`
- `containers_id_family_id_key` 唯一：`UNIQUE (id, family_id)`
- `containers_capacity_points_check` CHECK：`CHECK (capacity_points > 0::numeric)`
- `containers_check` CHECK：`CHECK (NOT (cell_id IS NOT NULL AND parent_container_id IS NOT NULL))`
- `containers_check1` CHECK：`CHECK ((depth = 1) = (parent_container_id IS NOT NULL))`
- `containers_depth_check` CHECK：`CHECK (depth = ANY (ARRAY[0, 1]))`
- `containers_kind_check` CHECK：`CHECK (kind = ANY (ARRAY['box'::text, 'basket'::text, 'divider'::text, 'stack'::text]))`
- `containers_placement_column_check` CHECK：`CHECK (placement_column >= 0)`
- `containers_placement_layer_check` CHECK：`CHECK (placement_layer >= 0)`
- `containers_placement_units_check` CHECK：`CHECK (placement_units >= 1 AND placement_units <= 4)`
- `fk_containers_cabinet_family` 外键：`FOREIGN KEY (cabinet_id, family_id) REFERENCES cabinets(id, family_id) ON DELETE CASCADE`
- `fk_containers_cell_family` 外键：`FOREIGN KEY (cell_id, family_id) REFERENCES cells(id, family_id) ON DELETE RESTRICT`
- `fk_containers_family` 外键：`FOREIGN KEY (family_id) REFERENCES families(id) ON DELETE CASCADE`
- `fk_containers_parent` 外键：`FOREIGN KEY (parent_container_id) REFERENCES containers(id) ON DELETE RESTRICT`

索引：

- `containers_id_family_id_key`：`CREATE UNIQUE INDEX containers_id_family_id_key ON public.containers USING btree (id, family_id)`（约束支撑索引）
- `containers_pkey`：`CREATE UNIQUE INDEX containers_pkey ON public.containers USING btree (id)`（约束支撑索引）
- `ix_containers_cabinet`：`CREATE INDEX ix_containers_cabinet ON public.containers USING btree (cabinet_id) WHERE (deleted_at IS NULL)`
- `ix_containers_cell`：`CREATE INDEX ix_containers_cell ON public.containers USING btree (cell_id) WHERE ((cell_id IS NOT NULL) AND (deleted_at IS NULL))`
- `ix_containers_family_id`：`CREATE INDEX ix_containers_family_id ON public.containers USING btree (family_id)`
- `ix_containers_parent`：`CREATE INDEX ix_containers_parent ON public.containers USING btree (parent_container_id) WHERE ((parent_container_id IS NOT NULL) AND (deleted_at IS NULL))`
- `uq_containers_stack_slot`：`CREATE UNIQUE INDEX uq_containers_stack_slot ON public.containers USING btree (cell_id, placement_layer, placement_column) WHERE ((parent_container_id IS NULL) AND (deleted_at IS NULL))`

### `export_jobs`

| 列 | 类型 | 可空 | 默认值 | 注释 |
|----|------|------|--------|------|
| `id` | `uuid` | 否 | — | — |
| `family_id` | `uuid` | 否 | — | — |
| `format` | `text` | 否 | `'json_zip'::text` | — |
| `filters` | `jsonb` | 否 | `'{}'::jsonb` | — |
| `status` | `text` | 否 | `'queued'::text` | — |
| `progress` | `integer` | 否 | `0` | — |
| `file_id` | `uuid` | 是 | — | — |
| `row_count` | `integer` | 是 | — | — |
| `error` | `jsonb` | 是 | — | — |
| `created_by` | `uuid` | 是 | — | — |
| `created_at` | `timestamp with time zone` | 否 | `now()` | — |
| `finished_at` | `timestamp with time zone` | 是 | — | — |
| `expires_at` | `timestamp with time zone` | 是 | — | — |

约束：

- `export_jobs_pkey` 主键：`PRIMARY KEY (id)`
- `export_jobs_format_check` CHECK：`CHECK (format = ANY (ARRAY['json_zip'::text, 'csv'::text]))`
- `export_jobs_progress_check` CHECK：`CHECK (progress >= 0 AND progress <= 100)`
- `export_jobs_row_count_check` CHECK：`CHECK (row_count >= 0)`
- `export_jobs_status_check` CHECK：`CHECK (status = ANY (ARRAY['queued'::text, 'processing'::text, 'ready'::text, 'failed'::text, 'expired'::text]))`
- `fk_export_jobs_created_by` 外键：`FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL`
- `fk_export_jobs_family` 外键：`FOREIGN KEY (family_id) REFERENCES families(id) ON DELETE CASCADE`
- `fk_export_jobs_file` 外键：`FOREIGN KEY (file_id) REFERENCES files(id) ON DELETE SET NULL`

索引：

- `export_jobs_pkey`：`CREATE UNIQUE INDEX export_jobs_pkey ON public.export_jobs USING btree (id)`（约束支撑索引）
- `ix_export_jobs_created_by`：`CREATE INDEX ix_export_jobs_created_by ON public.export_jobs USING btree (created_by)`
- `ix_export_jobs_family`：`CREATE INDEX ix_export_jobs_family ON public.export_jobs USING btree (family_id, created_at DESC)`
- `ix_export_jobs_file_id`：`CREATE INDEX ix_export_jobs_file_id ON public.export_jobs USING btree (file_id)`

### `families`

| 列 | 类型 | 可空 | 默认值 | 注释 |
|----|------|------|--------|------|
| `id` | `uuid` | 否 | — | — |
| `name` | `text` | 否 | — | — |
| `owner_user_id` | `uuid` | 否 | — | — |
| `status` | `text` | 否 | `'active'::text` | — |
| `deletion_scheduled_at` | `timestamp with time zone` | 是 | — | — |
| `settings` | `jsonb` | 否 | `'{}'::jsonb` | — |
| `version` | `integer` | 否 | `1` | — |
| `created_at` | `timestamp with time zone` | 否 | `now()` | — |
| `updated_at` | `timestamp with time zone` | 否 | `now()` | — |
| `deleted_at` | `timestamp with time zone` | 是 | — | — |

约束：

- `families_pkey` 主键：`PRIMARY KEY (id)`
- `families_status_check` CHECK：`CHECK (status = ANY (ARRAY['active'::text, 'pending_deletion'::text, 'deleted'::text]))`
- `fk_families_owner` 外键：`FOREIGN KEY (owner_user_id) REFERENCES users(id) ON DELETE RESTRICT`

索引：

- `families_pkey`：`CREATE UNIQUE INDEX families_pkey ON public.families USING btree (id)`（约束支撑索引）
- `ix_families_owner_user_id`：`CREATE INDEX ix_families_owner_user_id ON public.families USING btree (owner_user_id)`

### `family_members`

| 列 | 类型 | 可空 | 默认值 | 注释 |
|----|------|------|--------|------|
| `id` | `uuid` | 否 | — | — |
| `family_id` | `uuid` | 否 | — | — |
| `user_id` | `uuid` | 否 | — | — |
| `role` | `text` | 否 | — | — |
| `ai_enabled` | `boolean` | 否 | `false` | — |
| `nickname` | `text` | 是 | — | — |
| `joined_at` | `timestamp with time zone` | 否 | `now()` | — |
| `updated_at` | `timestamp with time zone` | 否 | `now()` | — |

约束：

- `family_members_pkey` 主键：`PRIMARY KEY (id)`
- `family_members_family_id_user_id_key` 唯一：`UNIQUE (family_id, user_id)`
- `family_members_role_check` CHECK：`CHECK (role = ANY (ARRAY['owner'::text, 'admin'::text, 'editor'::text, 'viewer'::text, 'child'::text]))`
- `fk_family_members_family` 外键：`FOREIGN KEY (family_id) REFERENCES families(id) ON DELETE CASCADE`
- `fk_family_members_user` 外键：`FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE`

索引：

- `family_members_family_id_user_id_key`：`CREATE UNIQUE INDEX family_members_family_id_user_id_key ON public.family_members USING btree (family_id, user_id)`（约束支撑索引）
- `family_members_pkey`：`CREATE UNIQUE INDEX family_members_pkey ON public.family_members USING btree (id)`（约束支撑索引）
- `ix_family_members_user`：`CREATE INDEX ix_family_members_user ON public.family_members USING btree (user_id)`

### `file_refs`

| 列 | 类型 | 可空 | 默认值 | 注释 |
|----|------|------|--------|------|
| `file_id` | `uuid` | 否 | — | — |
| `owner_type` | `text` | 否 | — | — |
| `owner_id` | `uuid` | 否 | — | — |
| `created_at` | `timestamp with time zone` | 否 | `now()` | — |
| `owner_revision` | `text` | 是 | — | — |

约束：

- `ck_file_refs_owner_revision` CHECK：`CHECK ((owner_type = ANY (ARRAY['model_revision'::text, 'model_release_staging'::text])) AND owner_revision IS NOT NULL AND owner_revision ~ '^sha256:[0-9a-f]{64}$'::text OR (owner_type <> ALL (ARRAY['model_revision'::text, 'model_release_staging'::text])) AND (owner_revision IS NULL OR owner_revision ~ '^[1-9][0-9]*$'::text))`
- `ck_file_refs_owner_type` CHECK：`CHECK (owner_type = ANY (ARRAY['item'::text, 'item_photo'::text, 'cabinet'::text, 'room'::text, 'clay_model'::text, 'clay_model_revision'::text, 'clay_publication'::text, 'model_review'::text, 'export_job'::text, 'user_avatar'::text, 'import_upload'::text, 'model_revision'::text, 'model_release_staging'::text]))`
- `fk_file_refs_file` 外键：`FOREIGN KEY (file_id) REFERENCES files(id) ON DELETE CASCADE`

索引：

- `ix_file_refs_owner`：`CREATE INDEX ix_file_refs_owner ON public.file_refs USING btree (owner_type, owner_id, owner_revision)`
- `uq_file_refs_owner`：`CREATE UNIQUE INDEX uq_file_refs_owner ON public.file_refs USING btree (file_id, owner_type, owner_id, owner_revision) NULLS NOT DISTINCT`

### `files`

| 列 | 类型 | 可空 | 默认值 | 注释 |
|----|------|------|--------|------|
| `id` | `uuid` | 否 | — | — |
| `family_id` | `uuid` | 是 | — | — |
| `storage_key` | `text` | 否 | — | — |
| `sha256` | `bytea` | 否 | — | — |
| `mime` | `text` | 否 | — | — |
| `original_name` | `text` | 是 | — | — |
| `size_bytes` | `bigint` | 否 | — | — |
| `kind` | `text` | 否 | — | — |
| `state` | `text` | 否 | `'pending'::text` | — |
| `source` | `text` | 是 | — | — |
| `width` | `integer` | 是 | — | — |
| `height` | `integer` | 是 | — | — |
| `meta` | `jsonb` | 否 | `'{}'::jsonb` | — |
| `created_at` | `timestamp with time zone` | 否 | `now()` | — |
| `committed_at` | `timestamp with time zone` | 是 | — | — |
| `deleted_at` | `timestamp with time zone` | 是 | — | — |

约束：

- `files_pkey` 主键：`PRIMARY KEY (id)`
- `files_storage_key_key` 唯一：`UNIQUE (storage_key)`
- `ck_files_kind` CHECK：`CHECK (kind = ANY (ARRAY['item_photo'::text, 'item_photo_display'::text, 'item_photo_thumb'::text, 'cabinet_photo'::text, 'room_cover'::text, 'avatar'::text, 'reference_source'::text, 'model_thumb'::text, 'model_preview'::text, 'export_archive'::text, 'import_csv'::text]))`
- `files_size_bytes_check` CHECK：`CHECK (size_bytes > 0)`
- `files_state_check` CHECK：`CHECK (state = ANY (ARRAY['pending'::text, 'committed'::text, 'deleted'::text]))`
- `fk_files_family` 外键：`FOREIGN KEY (family_id) REFERENCES families(id) ON DELETE CASCADE`

索引：

- `files_pkey`：`CREATE UNIQUE INDEX files_pkey ON public.files USING btree (id)`（约束支撑索引）
- `files_storage_key_key`：`CREATE UNIQUE INDEX files_storage_key_key ON public.files USING btree (storage_key)`（约束支撑索引）
- `ix_files_derivatives_display`：`CREATE INDEX ix_files_derivatives_display ON public.files USING btree ((((meta -> 'derivatives'::text) ->> 'displayFileId'::text)))`
- `ix_files_derivatives_thumb`：`CREATE INDEX ix_files_derivatives_thumb ON public.files USING btree ((((meta -> 'derivatives'::text) ->> 'thumbFileId'::text)))`
- `ix_files_family_kind`：`CREATE INDEX ix_files_family_kind ON public.files USING btree (family_id, kind, created_at DESC)`
- `ix_files_meta_source_file_id`：`CREATE INDEX ix_files_meta_source_file_id ON public.files USING btree (((meta ->> 'sourceFileId'::text)))`
- `ix_files_sha`：`CREATE INDEX ix_files_sha ON public.files USING btree (sha256)`
- `uq_files_sha_committed`：`CREATE UNIQUE INDEX uq_files_sha_committed ON public.files USING btree (sha256) WHERE ((state = 'committed'::text) AND (deleted_at IS NULL))`

### `idempotency_keys`

| 列 | 类型 | 可空 | 默认值 | 注释 |
|----|------|------|--------|------|
| `id` | `uuid` | 否 | — | — |
| `family_id` | `uuid` | 是 | — | — |
| `user_id` | `uuid` | 是 | — | — |
| `endpoint` | `text` | 否 | — | — |
| `key` | `text` | 否 | — | — |
| `request_hash` | `bytea` | 否 | — | — |
| `status_code` | `integer` | 否 | — | — |
| `response_body` | `jsonb` | 否 | — | — |
| `created_at` | `timestamp with time zone` | 否 | `now()` | — |
| `expires_at` | `timestamp with time zone` | 否 | — | — |

约束：

- `idempotency_keys_pkey` 主键：`PRIMARY KEY (id)`
- `fk_idempotency_keys_family` 外键：`FOREIGN KEY (family_id) REFERENCES families(id) ON DELETE CASCADE`
- `fk_idempotency_keys_user` 外键：`FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL`

索引：

- `idempotency_keys_pkey`：`CREATE UNIQUE INDEX idempotency_keys_pkey ON public.idempotency_keys USING btree (id)`（约束支撑索引）
- `ix_idempotency_keys_expires`：`CREATE INDEX ix_idempotency_keys_expires ON public.idempotency_keys USING btree (expires_at)`
- `ix_idempotency_keys_user_id`：`CREATE INDEX ix_idempotency_keys_user_id ON public.idempotency_keys USING btree (user_id)`
- `uq_idempotency_keys_scope`：`CREATE UNIQUE INDEX uq_idempotency_keys_scope ON public.idempotency_keys USING btree (family_id, user_id, endpoint, key) NULLS NOT DISTINCT`

### `invitations`

| 列 | 类型 | 可空 | 默认值 | 注释 |
|----|------|------|--------|------|
| `id` | `uuid` | 否 | — | — |
| `family_id` | `uuid` | 否 | — | — |
| `token_hash` | `bytea` | 否 | — | — |
| `token_prefix` | `text` | 否 | — | — |
| `role` | `text` | 否 | — | — |
| `created_by` | `uuid` | 否 | — | — |
| `expires_at` | `timestamp with time zone` | 否 | — | — |
| `max_uses` | `integer` | 否 | `1` | — |
| `used_count` | `integer` | 否 | `0` | — |
| `revoked_at` | `timestamp with time zone` | 是 | — | — |
| `created_at` | `timestamp with time zone` | 否 | `now()` | — |

约束：

- `invitations_pkey` 主键：`PRIMARY KEY (id)`
- `invitations_token_hash_key` 唯一：`UNIQUE (token_hash)`
- `invitations_check` CHECK：`CHECK (used_count >= 0 AND used_count <= max_uses)`
- `invitations_max_uses_check` CHECK：`CHECK (max_uses >= 1)`
- `invitations_role_check` CHECK：`CHECK (role = ANY (ARRAY['editor'::text, 'viewer'::text]))`
- `fk_invitations_created_by` 外键：`FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE RESTRICT`
- `fk_invitations_family` 外键：`FOREIGN KEY (family_id) REFERENCES families(id) ON DELETE CASCADE`

索引：

- `invitations_pkey`：`CREATE UNIQUE INDEX invitations_pkey ON public.invitations USING btree (id)`（约束支撑索引）
- `invitations_token_hash_key`：`CREATE UNIQUE INDEX invitations_token_hash_key ON public.invitations USING btree (token_hash)`（约束支撑索引）
- `ix_invitations_created_by`：`CREATE INDEX ix_invitations_created_by ON public.invitations USING btree (created_by)`
- `ix_invitations_family`：`CREATE INDEX ix_invitations_family ON public.invitations USING btree (family_id, created_at DESC)`

### `item_events`

| 列 | 类型 | 可空 | 默认值 | 注释 |
|----|------|------|--------|------|
| `id` | `uuid` | 否 | — | — |
| `family_id` | `uuid` | 否 | — | — |
| `item_id` | `uuid` | 否 | — | — |
| `event_type` | `text` | 否 | — | — |
| `payload` | `jsonb` | 否 | `'{}'::jsonb` | — |
| `actor_user_id` | `uuid` | 是 | — | — |
| `request_id` | `text` | 是 | — | — |
| `created_at` | `timestamp with time zone` | 否 | `now()` | — |

约束：

- `item_events_pkey` 主键：`PRIMARY KEY (id)`
- `item_events_event_type_check` CHECK：`CHECK (event_type = ANY (ARRAY['created'::text, 'status_changed'::text, 'model_changed'::text, 'lot_changed'::text, 'inventory_changed'::text]))`
- `fk_item_events_actor` 外键：`FOREIGN KEY (actor_user_id) REFERENCES users(id) ON DELETE SET NULL`
- `fk_item_events_family` 外键：`FOREIGN KEY (family_id) REFERENCES families(id) ON DELETE CASCADE`
- `fk_item_events_item` 外键：`FOREIGN KEY (item_id) REFERENCES items(id) ON DELETE CASCADE`

索引：

- `item_events_pkey`：`CREATE UNIQUE INDEX item_events_pkey ON public.item_events USING btree (id)`（约束支撑索引）
- `ix_item_events_actor_user_id`：`CREATE INDEX ix_item_events_actor_user_id ON public.item_events USING btree (actor_user_id)`
- `ix_item_events_family`：`CREATE INDEX ix_item_events_family ON public.item_events USING btree (family_id, created_at DESC)`
- `ix_item_events_item`：`CREATE INDEX ix_item_events_item ON public.item_events USING btree (item_id, created_at DESC)`
- `ix_item_events_type`：`CREATE INDEX ix_item_events_type ON public.item_events USING btree (event_type, created_at DESC)`

### `item_favorites`

| 列 | 类型 | 可空 | 默认值 | 注释 |
|----|------|------|--------|------|
| `member_id` | `uuid` | 否 | — | — |
| `item_id` | `uuid` | 否 | — | — |
| `created_at` | `timestamp with time zone` | 否 | `now()` | — |

约束：

- `item_favorites_pkey` 主键：`PRIMARY KEY (member_id, item_id)`
- `fk_item_favorites_item` 外键：`FOREIGN KEY (item_id) REFERENCES items(id) ON DELETE CASCADE`
- `fk_item_favorites_member` 外键：`FOREIGN KEY (member_id) REFERENCES family_members(id) ON DELETE CASCADE`

索引：

- `item_favorites_pkey`：`CREATE UNIQUE INDEX item_favorites_pkey ON public.item_favorites USING btree (member_id, item_id)`（约束支撑索引）
- `ix_item_favorites_item`：`CREATE INDEX ix_item_favorites_item ON public.item_favorites USING btree (item_id)`
- `ix_item_favorites_member_created`：`CREATE INDEX ix_item_favorites_member_created ON public.item_favorites USING btree (member_id, created_at DESC)`

### `item_import_batch_items`

| 列 | 类型 | 可空 | 默认值 | 注释 |
|----|------|------|--------|------|
| `batch_id` | `uuid` | 否 | — | — |
| `item_id` | `uuid` | 否 | — | — |
| `item_version` | `integer` | 否 | — | — |

约束：

- `item_import_batch_items_pkey` 主键：`PRIMARY KEY (batch_id, item_id)`
- `item_import_batch_items_batch_id_fkey` 外键：`FOREIGN KEY (batch_id) REFERENCES item_import_batches(id) ON DELETE CASCADE`
- `item_import_batch_items_item_id_fkey` 外键：`FOREIGN KEY (item_id) REFERENCES items(id) ON DELETE CASCADE`

索引：

- `item_import_batch_items_pkey`：`CREATE UNIQUE INDEX item_import_batch_items_pkey ON public.item_import_batch_items USING btree (batch_id, item_id)`（约束支撑索引）
- `ix_item_import_batch_items_item`：`CREATE INDEX ix_item_import_batch_items_item ON public.item_import_batch_items USING btree (item_id)`

### `item_import_batches`

| 列 | 类型 | 可空 | 默认值 | 注释 |
|----|------|------|--------|------|
| `id` | `uuid` | 否 | — | — |
| `family_id` | `uuid` | 否 | — | — |
| `request_id` | `text` | 否 | — | — |
| `content_hash` | `text` | 否 | — | — |
| `file_id` | `uuid` | 是 | — | — |
| `row_count` | `integer` | 否 | `0` | — |
| `created_count` | `integer` | 否 | `0` | — |
| `failed_count` | `integer` | 否 | `0` | — |
| `status` | `text` | 否 | `'applied'::text` | — |
| `created_by` | `uuid` | 是 | — | — |
| `created_at` | `timestamp with time zone` | 否 | `now()` | — |
| `rolled_back_at` | `timestamp with time zone` | 是 | — | — |
| `rolled_back_by` | `uuid` | 是 | — | — |

约束：

- `item_import_batches_pkey` 主键：`PRIMARY KEY (id)`
- `item_import_batches_family_id_content_hash_key` 唯一：`UNIQUE (family_id, content_hash)`
- `item_import_batches_family_id_request_id_key` 唯一：`UNIQUE (family_id, request_id)`
- `item_import_batches_status_check` CHECK：`CHECK (status = ANY (ARRAY['applied'::text, 'rolled_back'::text, 'partially_rolled_back'::text]))`
- `item_import_batches_created_by_fkey` 外键：`FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL`
- `item_import_batches_family_id_fkey` 外键：`FOREIGN KEY (family_id) REFERENCES families(id) ON DELETE CASCADE`
- `item_import_batches_file_id_fkey` 外键：`FOREIGN KEY (file_id) REFERENCES files(id) ON DELETE SET NULL`
- `item_import_batches_rolled_back_by_fkey` 外键：`FOREIGN KEY (rolled_back_by) REFERENCES users(id) ON DELETE SET NULL`

索引：

- `item_import_batches_family_id_content_hash_key`：`CREATE UNIQUE INDEX item_import_batches_family_id_content_hash_key ON public.item_import_batches USING btree (family_id, content_hash)`（约束支撑索引）
- `item_import_batches_family_id_request_id_key`：`CREATE UNIQUE INDEX item_import_batches_family_id_request_id_key ON public.item_import_batches USING btree (family_id, request_id)`（约束支撑索引）
- `item_import_batches_pkey`：`CREATE UNIQUE INDEX item_import_batches_pkey ON public.item_import_batches USING btree (id)`（约束支撑索引）
- `ix_item_import_batches_created_by`：`CREATE INDEX ix_item_import_batches_created_by ON public.item_import_batches USING btree (created_by)`
- `ix_item_import_batches_family_created`：`CREATE INDEX ix_item_import_batches_family_created ON public.item_import_batches USING btree (family_id, created_at DESC)`
- `ix_item_import_batches_file_id`：`CREATE INDEX ix_item_import_batches_file_id ON public.item_import_batches USING btree (file_id)`
- `ix_item_import_batches_rolled_back_by`：`CREATE INDEX ix_item_import_batches_rolled_back_by ON public.item_import_batches USING btree (rolled_back_by)`

### `item_inventory`

| 列 | 类型 | 可空 | 默认值 | 注释 |
|----|------|------|--------|------|
| `id` | `uuid` | 否 | — | — |
| `family_id` | `uuid` | 否 | — | — |
| `item_id` | `uuid` | 否 | — | — |
| `total` | `numeric(12,2)` | 否 | — | — |
| `remaining` | `numeric(12,2)` | 否 | — | — |
| `unit` | `text` | 否 | — | — |
| `low_threshold` | `numeric(12,2)` | 是 | — | — |
| `version` | `integer` | 否 | `1` | — |
| `created_at` | `timestamp with time zone` | 否 | `now()` | — |
| `updated_at` | `timestamp with time zone` | 否 | `now()` | — |

约束：

- `item_inventory_pkey` 主键：`PRIMARY KEY (id)`
- `item_inventory_item_id_key` 唯一：`UNIQUE (item_id)`
- `item_inventory_check` CHECK：`CHECK (remaining >= 0::numeric AND remaining = trunc(remaining) AND remaining <= total)`
- `item_inventory_low_threshold_check` CHECK：`CHECK (low_threshold >= 0::numeric AND low_threshold = trunc(low_threshold))`
- `item_inventory_total_check` CHECK：`CHECK (total >= 0::numeric AND total = trunc(total))`
- `fk_item_inventory_family` 外键：`FOREIGN KEY (family_id) REFERENCES families(id) ON DELETE CASCADE`
- `fk_item_inventory_item` 外键：`FOREIGN KEY (item_id) REFERENCES items(id) ON DELETE CASCADE`

索引：

- `item_inventory_item_id_key`：`CREATE UNIQUE INDEX item_inventory_item_id_key ON public.item_inventory USING btree (item_id)`（约束支撑索引）
- `item_inventory_pkey`：`CREATE UNIQUE INDEX item_inventory_pkey ON public.item_inventory USING btree (id)`（约束支撑索引）
- `ix_item_inventory_family`：`CREATE INDEX ix_item_inventory_family ON public.item_inventory USING btree (family_id)`

### `item_lots`

| 列 | 类型 | 可空 | 默认值 | 注释 |
|----|------|------|--------|------|
| `id` | `uuid` | 否 | — | — |
| `family_id` | `uuid` | 否 | — | — |
| `item_id` | `uuid` | 否 | — | — |
| `batch_no` | `text` | 是 | — | — |
| `expires_at` | `date` | 是 | — | — |
| `quantity` | `numeric(12,2)` | 否 | — | — |
| `note` | `text` | 是 | — | — |
| `version` | `integer` | 否 | `1` | — |
| `created_at` | `timestamp with time zone` | 否 | `now()` | — |
| `updated_at` | `timestamp with time zone` | 否 | `now()` | — |

约束：

- `item_lots_pkey` 主键：`PRIMARY KEY (id)`
- `item_lots_item_id_batch_no_expires_at_key` 唯一：`UNIQUE NULLS NOT DISTINCT (item_id, batch_no, expires_at)`
- `item_lots_quantity_check` CHECK：`CHECK (quantity > 0::numeric AND quantity = trunc(quantity))`
- `fk_item_lots_family` 外键：`FOREIGN KEY (family_id) REFERENCES families(id) ON DELETE CASCADE`
- `fk_item_lots_item` 外键：`FOREIGN KEY (item_id) REFERENCES items(id) ON DELETE CASCADE`

索引：

- `item_lots_item_id_batch_no_expires_at_key`：`CREATE UNIQUE INDEX item_lots_item_id_batch_no_expires_at_key ON public.item_lots USING btree (item_id, batch_no, expires_at) NULLS NOT DISTINCT`（约束支撑索引）
- `item_lots_pkey`：`CREATE UNIQUE INDEX item_lots_pkey ON public.item_lots USING btree (id)`（约束支撑索引）
- `ix_item_lots_family_expiry`：`CREATE INDEX ix_item_lots_family_expiry ON public.item_lots USING btree (family_id, expires_at) WHERE (expires_at IS NOT NULL)`
- `ix_item_lots_item`：`CREATE INDEX ix_item_lots_item ON public.item_lots USING btree (item_id, expires_at)`

### `item_moves`

| 列 | 类型 | 可空 | 默认值 | 注释 |
|----|------|------|--------|------|
| `id` | `uuid` | 否 | — | — |
| `family_id` | `uuid` | 否 | — | — |
| `item_id` | `uuid` | 否 | — | — |
| `from_state` | `jsonb` | 否 | — | — |
| `to_state` | `jsonb` | 否 | — | — |
| `reason` | `text` | 否 | — | — |
| `actor_user_id` | `uuid` | 是 | — | — |
| `request_id` | `text` | 是 | — | — |
| `created_at` | `timestamp with time zone` | 否 | `now()` | — |

约束：

- `item_moves_pkey` 主键：`PRIMARY KEY (id)`
- `item_moves_reason_check` CHECK：`CHECK (reason = ANY (ARRAY['move'::text, 'structure_migration'::text, 'container_delete'::text, 'split'::text, 'inbox_restore'::text, 'bulk_import'::text]))`
- `fk_item_moves_actor` 外键：`FOREIGN KEY (actor_user_id) REFERENCES users(id) ON DELETE SET NULL`
- `fk_item_moves_family` 外键：`FOREIGN KEY (family_id) REFERENCES families(id) ON DELETE CASCADE`
- `fk_item_moves_item` 外键：`FOREIGN KEY (item_id) REFERENCES items(id) ON DELETE CASCADE`

索引：

- `item_moves_pkey`：`CREATE UNIQUE INDEX item_moves_pkey ON public.item_moves USING btree (id)`（约束支撑索引）
- `ix_item_moves_actor_user_id`：`CREATE INDEX ix_item_moves_actor_user_id ON public.item_moves USING btree (actor_user_id)`
- `ix_item_moves_family`：`CREATE INDEX ix_item_moves_family ON public.item_moves USING btree (family_id, created_at DESC)`
- `ix_item_moves_item`：`CREATE INDEX ix_item_moves_item ON public.item_moves USING btree (item_id, created_at DESC)`

### `item_photos`

| 列 | 类型 | 可空 | 默认值 | 注释 |
|----|------|------|--------|------|
| `id` | `uuid` | 否 | — | — |
| `family_id` | `uuid` | 否 | — | — |
| `item_id` | `uuid` | 否 | — | — |
| `file_id` | `uuid` | 否 | — | — |
| `sort_order` | `integer` | 否 | `0` | — |
| `created_at` | `timestamp with time zone` | 否 | `now()` | — |

约束：

- `item_photos_pkey` 主键：`PRIMARY KEY (id)`
- `item_photos_item_id_file_id_key` 唯一：`UNIQUE (item_id, file_id)`
- `fk_item_photos_family` 外键：`FOREIGN KEY (family_id) REFERENCES families(id) ON DELETE CASCADE`
- `fk_item_photos_file` 外键：`FOREIGN KEY (file_id) REFERENCES files(id) ON DELETE RESTRICT`
- `fk_item_photos_item` 外键：`FOREIGN KEY (item_id) REFERENCES items(id) ON DELETE CASCADE`

索引：

- `item_photos_item_id_file_id_key`：`CREATE UNIQUE INDEX item_photos_item_id_file_id_key ON public.item_photos USING btree (item_id, file_id)`（约束支撑索引）
- `item_photos_pkey`：`CREATE UNIQUE INDEX item_photos_pkey ON public.item_photos USING btree (id)`（约束支撑索引）
- `ix_item_photos_family_id`：`CREATE INDEX ix_item_photos_family_id ON public.item_photos USING btree (family_id)`
- `ix_item_photos_file_id`：`CREATE INDEX ix_item_photos_file_id ON public.item_photos USING btree (file_id)`
- `ix_item_photos_item`：`CREATE INDEX ix_item_photos_item ON public.item_photos USING btree (item_id, sort_order)`

### `item_search_index`

| 列 | 类型 | 可空 | 默认值 | 注释 |
|----|------|------|--------|------|
| `item_id` | `uuid` | 否 | — | — |
| `family_id` | `uuid` | 否 | — | — |
| `name` | `text` | 否 | — | — |
| `aliases` | `text[]` | 否 | `'{}'::text[]` | — |
| `pinyin_full` | `text` | 否 | `''::text` | — |
| `pinyin_initials` | `text` | 否 | `''::text` | — |
| `category_path` | `text` | 是 | — | — |
| `tags` | `text[]` | 否 | `'{}'::text[]` | — |
| `location_path` | `text` | 否 | `''::text` | — |
| `note_text` | `text` | 是 | — | — |
| `search_text` | `text` | 否 | `''::text` | — |
| `tsv` | `tsvector` | 否 | — | — |
| `item_version` | `integer` | 否 | `1` | — |
| `index_version` | `integer` | 否 | `1` | — |
| `updated_at` | `timestamp with time zone` | 否 | `now()` | — |
| `deleted_at` | `timestamp with time zone` | 是 | — | — |

约束：

- `item_search_index_pkey` 主键：`PRIMARY KEY (item_id)`
- `fk_item_search_index_family` 外键：`FOREIGN KEY (family_id) REFERENCES families(id) ON DELETE CASCADE`
- `fk_item_search_index_item` 外键：`FOREIGN KEY (item_id) REFERENCES items(id) ON DELETE CASCADE`

索引：

- `item_search_index_pkey`：`CREATE UNIQUE INDEX item_search_index_pkey ON public.item_search_index USING btree (item_id)`（约束支撑索引）
- `ix_search_family_deleted`：`CREATE INDEX ix_search_family_deleted ON public.item_search_index USING btree (family_id, deleted_at)`
- `ix_search_family_updated`：`CREATE INDEX ix_search_family_updated ON public.item_search_index USING btree (family_id, updated_at)`
- `ix_search_text_trgm`：`CREATE INDEX ix_search_text_trgm ON public.item_search_index USING gin (search_text gin_trgm_ops)`
- `ix_search_tsv`：`CREATE INDEX ix_search_tsv ON public.item_search_index USING gin (tsv)`

### `item_tags`

| 列 | 类型 | 可空 | 默认值 | 注释 |
|----|------|------|--------|------|
| `item_id` | `uuid` | 否 | — | — |
| `tag_id` | `uuid` | 否 | — | — |

约束：

- `item_tags_pkey` 主键：`PRIMARY KEY (item_id, tag_id)`
- `fk_item_tags_item` 外键：`FOREIGN KEY (item_id) REFERENCES items(id) ON DELETE CASCADE`
- `fk_item_tags_tag` 外键：`FOREIGN KEY (tag_id) REFERENCES tags(id) ON DELETE CASCADE`

索引：

- `item_tags_pkey`：`CREATE UNIQUE INDEX item_tags_pkey ON public.item_tags USING btree (item_id, tag_id)`（约束支撑索引）
- `ix_item_tags_tag_id`：`CREATE INDEX ix_item_tags_tag_id ON public.item_tags USING btree (tag_id)`

### `items`

| 列 | 类型 | 可空 | 默认值 | 注释 |
|----|------|------|--------|------|
| `id` | `uuid` | 否 | — | — |
| `family_id` | `uuid` | 否 | — | — |
| `cabinet_id` | `uuid` | 是 | — | — |
| `cell_id` | `uuid` | 是 | — | — |
| `container_id` | `uuid` | 是 | — | — |
| `name` | `text` | 否 | — | — |
| `description` | `text` | 是 | — | — |
| `category_id` | `uuid` | 是 | — | — |
| `quantity` | `numeric(10,2)` | 否 | `1` | — |
| `unit` | `text` | 否 | `'件'::text` | — |
| `status` | `text` | 否 | `'stored'::text` | — |
| `brand` | `text` | 是 | — | — |
| `barcode` | `text` | 是 | — | — |
| `color` | `text` | 是 | — | — |
| `material` | `text` | 是 | — | — |
| `dimensions_cm` | `jsonb` | 是 | — | — |
| `attributes` | `jsonb` | 否 | `'{}'::jsonb` | — |
| `packaging` | `jsonb` | 是 | — | — |
| `specs` | `jsonb` | 否 | `'[]'::jsonb` | — |
| `purchase_date` | `date` | 是 | — | — |
| `purchase_price_cents` | `integer` | 是 | — | — |
| `currency` | `text` | 是 | `'CNY'::text` | — |
| `warranty_until` | `date` | 是 | — | — |
| `expires_at` | `date` | 是 | — | — |
| `model_id` | `uuid` | 是 | — | — |
| `model_revision` | `integer` | 是 | — | — |
| `model_override` | `jsonb` | 否 | `'{}'::jsonb` | — |
| `sort_order` | `integer` | 否 | `0` | — |
| `last_used_at` | `timestamp with time zone` | 是 | — | — |
| `last_moved_at` | `timestamp with time zone` | 是 | — | — |
| `split_from_item_id` | `uuid` | 是 | — | — |
| `version` | `integer` | 否 | `1` | — |
| `created_by` | `uuid` | 是 | — | — |
| `updated_by` | `uuid` | 是 | — | — |
| `deleted_by` | `uuid` | 是 | — | — |
| `created_at` | `timestamp with time zone` | 否 | `now()` | — |
| `updated_at` | `timestamp with time zone` | 否 | `now()` | — |
| `deleted_at` | `timestamp with time zone` | 是 | — | — |
| `manufacturer` | `text` | 是 | — | — |
| `model_name` | `text` | 是 | — | — |
| `model_revision_digest` | `text` | 是 | — | — |

约束：

- `items_pkey` 主键：`PRIMARY KEY (id)`
- `ck_items_model_binding` CHECK：`CHECK ((model_revision IS NULL OR model_id IS NOT NULL) AND (model_revision_digest IS NULL OR model_id IS NOT NULL) AND (model_id IS NULL OR model_revision IS NOT NULL OR model_revision_digest IS NOT NULL))`
- `ck_items_model_revision_digest` CHECK：`CHECK (model_revision_digest IS NULL OR model_revision_digest ~ '^sha256:[0-9a-f]{64}$'::text)`
- `items_check` CHECK：`CHECK (NOT (cell_id IS NOT NULL AND container_id IS NOT NULL))`
- `items_purchase_price_cents_check` CHECK：`CHECK (purchase_price_cents >= 0)`
- `items_quantity_check` CHECK：`CHECK (quantity >= 0::numeric AND quantity = trunc(quantity))`
- `items_status_check` CHECK：`CHECK (status = ANY (ARRAY['stored'::text, 'lent'::text, 'lost'::text, 'discarded'::text, 'donated'::text, 'wishlist'::text]))`
- `fk_items_cabinet_family` 外键：`FOREIGN KEY (cabinet_id, family_id) REFERENCES cabinets(id, family_id) ON DELETE RESTRICT`
- `fk_items_category` 外键：`FOREIGN KEY (category_id) REFERENCES categories(id) ON DELETE SET NULL`
- `fk_items_cell_family` 外键：`FOREIGN KEY (cell_id, family_id) REFERENCES cells(id, family_id) ON DELETE RESTRICT`
- `fk_items_container_family` 外键：`FOREIGN KEY (container_id, family_id) REFERENCES containers(id, family_id) ON DELETE RESTRICT`
- `fk_items_created_by` 外键：`FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL`
- `fk_items_deleted_by` 外键：`FOREIGN KEY (deleted_by) REFERENCES users(id) ON DELETE SET NULL`
- `fk_items_family` 外键：`FOREIGN KEY (family_id) REFERENCES families(id) ON DELETE CASCADE`
- `fk_items_model` 外键：`FOREIGN KEY (model_id, model_revision) REFERENCES clay_model_revisions(model_id, revision) ON DELETE RESTRICT`
- `fk_items_model_revision_digest` 外键：`FOREIGN KEY (model_id, model_revision_digest) REFERENCES model_revisions(model_id, content_digest) ON DELETE RESTRICT`
- `fk_items_split_from` 外键：`FOREIGN KEY (split_from_item_id) REFERENCES items(id) ON DELETE SET NULL`
- `fk_items_updated_by` 外键：`FOREIGN KEY (updated_by) REFERENCES users(id) ON DELETE SET NULL`

索引：

- `items_pkey`：`CREATE UNIQUE INDEX items_pkey ON public.items USING btree (id)`（约束支撑索引）
- `ix_items_barcode`：`CREATE INDEX ix_items_barcode ON public.items USING btree (barcode) WHERE (barcode IS NOT NULL)`
- `ix_items_cabinet`：`CREATE INDEX ix_items_cabinet ON public.items USING btree (cabinet_id) WHERE ((cabinet_id IS NOT NULL) AND (deleted_at IS NULL))`
- `ix_items_category_id`：`CREATE INDEX ix_items_category_id ON public.items USING btree (category_id)`
- `ix_items_cell`：`CREATE INDEX ix_items_cell ON public.items USING btree (cell_id) WHERE ((cell_id IS NOT NULL) AND (deleted_at IS NULL))`
- `ix_items_container`：`CREATE INDEX ix_items_container ON public.items USING btree (container_id) WHERE ((container_id IS NOT NULL) AND (deleted_at IS NULL))`
- `ix_items_created_by`：`CREATE INDEX ix_items_created_by ON public.items USING btree (created_by)`
- `ix_items_deleted_by`：`CREATE INDEX ix_items_deleted_by ON public.items USING btree (deleted_by)`
- `ix_items_family`：`CREATE INDEX ix_items_family ON public.items USING btree (family_id) WHERE (deleted_at IS NULL)`
- `ix_items_family_category`：`CREATE INDEX ix_items_family_category ON public.items USING btree (family_id, category_id) WHERE ((deleted_at IS NULL) AND (category_id IS NOT NULL))`
- `ix_items_family_deleted`：`CREATE INDEX ix_items_family_deleted ON public.items USING btree (family_id, deleted_at DESC) WHERE (deleted_at IS NOT NULL)`
- `ix_items_family_expires`：`CREATE INDEX ix_items_family_expires ON public.items USING btree (family_id, expires_at) WHERE ((deleted_at IS NULL) AND (expires_at IS NOT NULL))`
- `ix_items_family_updated`：`CREATE INDEX ix_items_family_updated ON public.items USING btree (family_id, updated_at DESC, id DESC) WHERE (deleted_at IS NULL)`
- `ix_items_inbox`：`CREATE INDEX ix_items_inbox ON public.items USING btree (family_id) WHERE ((cell_id IS NULL) AND (container_id IS NULL) AND (deleted_at IS NULL))`
- `ix_items_last_moved`：`CREATE INDEX ix_items_last_moved ON public.items USING btree (family_id, last_moved_at DESC) WHERE (last_moved_at IS NOT NULL)`
- `ix_items_model`：`CREATE INDEX ix_items_model ON public.items USING btree (model_id, model_revision) WHERE (model_id IS NOT NULL)`
- `ix_items_model_revision_digest`：`CREATE INDEX ix_items_model_revision_digest ON public.items USING btree (model_id, model_revision_digest) WHERE (model_revision_digest IS NOT NULL)`
- `ix_items_name_trgm`：`CREATE INDEX ix_items_name_trgm ON public.items USING gin (name gin_trgm_ops)`
- `ix_items_split_from_item_id`：`CREATE INDEX ix_items_split_from_item_id ON public.items USING btree (split_from_item_id)`
- `ix_items_updated_by`：`CREATE INDEX ix_items_updated_by ON public.items USING btree (updated_by)`

### `job_events`

| 列 | 类型 | 可空 | 默认值 | 注释 |
|----|------|------|--------|------|
| `id` | `bigint` | 否 | `nextval('job_events_id_seq'::regclass)` | — |
| `job_id` | `uuid` | 否 | — | — |
| `seq` | `bigint` | 否 | — | — |
| `event` | `text` | 否 | — | — |
| `data` | `jsonb` | 否 | `'{}'::jsonb` | — |
| `created_at` | `timestamp with time zone` | 否 | `now()` | — |

约束：

- `job_events_pkey` 主键：`PRIMARY KEY (id)`
- `job_events_job_id_seq_key` 唯一：`UNIQUE (job_id, seq)`
- `job_events_event_check` CHECK：`CHECK (event = ANY (ARRAY['progress'::text, 'done'::text, 'error'::text]))`
- `fk_job_events_job` 外键：`FOREIGN KEY (job_id) REFERENCES jobs(id) ON DELETE CASCADE`

索引：

- `ix_job_events_created`：`CREATE INDEX ix_job_events_created ON public.job_events USING btree (created_at)`
- `ix_job_events_job`：`CREATE INDEX ix_job_events_job ON public.job_events USING btree (job_id, seq)`
- `job_events_job_id_seq_key`：`CREATE UNIQUE INDEX job_events_job_id_seq_key ON public.job_events USING btree (job_id, seq)`（约束支撑索引）
- `job_events_pkey`：`CREATE UNIQUE INDEX job_events_pkey ON public.job_events USING btree (id)`（约束支撑索引）

### `jobs`

| 列 | 类型 | 可空 | 默认值 | 注释 |
|----|------|------|--------|------|
| `id` | `uuid` | 否 | — | — |
| `family_id` | `uuid` | 是 | — | — |
| `type` | `text` | 否 | — | — |
| `payload` | `jsonb` | 否 | — | — |
| `status` | `text` | 否 | `'queued'::text` | — |
| `priority` | `integer` | 否 | `0` | — |
| `run_at` | `timestamp with time zone` | 否 | `now()` | — |
| `attempts` | `integer` | 否 | `0` | — |
| `max_attempts` | `integer` | 否 | `3` | — |
| `progress` | `integer` | 否 | `0` | — |
| `stage` | `text` | 是 | — | — |
| `idempotency_key` | `text` | 是 | — | — |
| `cancel_requested_at` | `timestamp with time zone` | 是 | — | — |
| `last_error` | `jsonb` | 是 | — | — |
| `created_at` | `timestamp with time zone` | 否 | `now()` | — |
| `updated_at` | `timestamp with time zone` | 否 | `now()` | — |
| `finished_at` | `timestamp with time zone` | 是 | — | — |
| `retry_of_job_id` | `uuid` | 是 | — | — |

约束：

- `jobs_pkey` 主键：`PRIMARY KEY (id)`
- `jobs_attempts_check` CHECK：`CHECK (attempts >= 0)`
- `jobs_max_attempts_check` CHECK：`CHECK (max_attempts >= 1 AND max_attempts <= 10)`
- `jobs_progress_check` CHECK：`CHECK (progress >= 0 AND progress <= 100)`
- `jobs_status_check` CHECK：`CHECK (status = ANY (ARRAY['queued'::text, 'running'::text, 'done'::text, 'dead'::text, 'canceled'::text]))`
- `jobs_type_check` CHECK：`CHECK (type = ANY (ARRAY['media.thumbnail'::text, 'media.gc'::text, 'clay.generate'::text, 'clay.render'::text, 'clay.review'::text, 'clay.publish'::text, 'clay.continue'::text, 'clay.batch'::text, 'clay.recompile'::text, 'search.index.item'::text, 'search.reindex.family'::text, 'ai.storage_advice'::text, 'ai.memory.aggregate'::text, 'export.family'::text, 'notify.reminder.scan'::text, 'ops.cleanup'::text]))`
- `fk_jobs_family` 外键：`FOREIGN KEY (family_id) REFERENCES families(id) ON DELETE CASCADE`
- `jobs_retry_of_job_id_fkey` 外键：`FOREIGN KEY (retry_of_job_id) REFERENCES jobs(id) ON DELETE SET NULL`

索引：

- `ix_jobs_cancel_requested`：`CREATE INDEX ix_jobs_cancel_requested ON public.jobs USING btree (status, cancel_requested_at)`
- `ix_jobs_claim`：`CREATE INDEX ix_jobs_claim ON public.jobs USING btree (priority DESC, run_at) WHERE (status = 'queued'::text)`
- `ix_jobs_dead`：`CREATE INDEX ix_jobs_dead ON public.jobs USING btree (created_at DESC) WHERE (status = 'dead'::text)`
- `ix_jobs_family_status`：`CREATE INDEX ix_jobs_family_status ON public.jobs USING btree (family_id, status, created_at DESC)`
- `ix_jobs_retry_of_job_id`：`CREATE INDEX ix_jobs_retry_of_job_id ON public.jobs USING btree (retry_of_job_id)`
- `jobs_pkey`：`CREATE UNIQUE INDEX jobs_pkey ON public.jobs USING btree (id)`（约束支撑索引）
- `uq_jobs_idem_active`：`CREATE UNIQUE INDEX uq_jobs_idem_active ON public.jobs USING btree (family_id, idempotency_key) WHERE ((idempotency_key IS NOT NULL) AND (status = ANY (ARRAY['queued'::text, 'running'::text])))`

### `label_prints`

| 列 | 类型 | 可空 | 默认值 | 注释 |
|----|------|------|--------|------|
| `id` | `uuid` | 否 | — | — |
| `family_id` | `uuid` | 否 | — | — |
| `code_id` | `uuid` | 否 | — | — |
| `template_id` | `uuid` | 是 | — | — |
| `template_name_snapshot` | `text` | 否 | — | — |
| `template_snapshot` | `jsonb` | 否 | — | — |
| `entity_type` | `text` | 否 | — | — |
| `entity_id` | `uuid` | 否 | — | — |
| `entity_name_snapshot` | `text` | 否 | — | — |
| `fields_snapshot` | `jsonb` | 否 | — | — |
| `action` | `text` | 否 | — | — |
| `variant` | `text` | 否 | — | — |
| `width_dots` | `integer` | 否 | — | — |
| `height_dots` | `integer` | 否 | — | — |
| `render_key` | `text` | 否 | — | — |
| `renderer_version` | `text` | 否 | — | — |
| `actor_user_id` | `uuid` | 是 | — | — |
| `created_at` | `timestamp with time zone` | 否 | `now()` | — |

约束：

- `pk_label_prints` 主键：`PRIMARY KEY (id)`
- `ck_label_prints_action` CHECK：`CHECK (action = ANY (ARRAY['exported'::text, 'shared'::text, 'stuck'::text]))`
- `ck_label_prints_entity_type` CHECK：`CHECK (entity_type = ANY (ARRAY['item'::text, 'container'::text]))`
- `ck_label_prints_size` CHECK：`CHECK (width_dots > 0 AND height_dots > 0)`
- `ck_label_prints_snapshot` CHECK：`CHECK (jsonb_typeof(template_snapshot) = 'object'::text AND jsonb_typeof(fields_snapshot) = 'object'::text)`
- `ck_label_prints_variant` CHECK：`CHECK (variant = ANY (ARRAY['png_1x'::text, 'png_2x'::text, 'label_pdf'::text, 'batch_pdf'::text]))`
- `fk_label_prints_actor` 外键：`FOREIGN KEY (actor_user_id) REFERENCES users(id) ON DELETE SET NULL`
- `fk_label_prints_code` 外键：`FOREIGN KEY (code_id, family_id) REFERENCES codes(id, family_id) ON DELETE RESTRICT`
- `fk_label_prints_family` 外键：`FOREIGN KEY (family_id) REFERENCES families(id) ON DELETE CASCADE`
- `fk_label_prints_template` 外键：`FOREIGN KEY (template_id) REFERENCES label_templates(id) ON DELETE SET NULL`

索引：

- `ix_label_prints_actor`：`CREATE INDEX ix_label_prints_actor ON public.label_prints USING btree (actor_user_id) WHERE (actor_user_id IS NOT NULL)`
- `ix_label_prints_code_created`：`CREATE INDEX ix_label_prints_code_created ON public.label_prints USING btree (code_id, created_at DESC, id DESC)`
- `ix_label_prints_entity_created`：`CREATE INDEX ix_label_prints_entity_created ON public.label_prints USING btree (entity_type, entity_id, created_at DESC, id DESC)`
- `ix_label_prints_family_created`：`CREATE INDEX ix_label_prints_family_created ON public.label_prints USING btree (family_id, created_at DESC, id DESC)`
- `ix_label_prints_template`：`CREATE INDEX ix_label_prints_template ON public.label_prints USING btree (template_id) WHERE (template_id IS NOT NULL)`
- `pk_label_prints`：`CREATE UNIQUE INDEX pk_label_prints ON public.label_prints USING btree (id)`（约束支撑索引）

### `label_templates`

| 列 | 类型 | 可空 | 默认值 | 注释 |
|----|------|------|--------|------|
| `id` | `uuid` | 否 | — | — |
| `family_id` | `uuid` | 是 | — | — |
| `kind` | `text` | 否 | — | — |
| `name` | `text` | 否 | — | — |
| `spec` | `jsonb` | 否 | — | — |
| `is_default` | `boolean` | 否 | `false` | — |
| `created_by` | `uuid` | 是 | — | — |
| `created_at` | `timestamp with time zone` | 否 | `now()` | — |
| `updated_at` | `timestamp with time zone` | 否 | `now()` | — |

约束：

- `pk_label_templates` 主键：`PRIMARY KEY (id)`
- `ck_label_templates_default` CHECK：`CHECK (NOT is_default OR family_id IS NOT NULL)`
- `ck_label_templates_kind` CHECK：`CHECK (kind = ANY (ARRAY['item'::text, 'container'::text]))`
- `ck_label_templates_name` CHECK：`CHECK (char_length(name) >= 1 AND char_length(name) <= 60)`
- `ck_label_templates_spec` CHECK：`CHECK (jsonb_typeof(spec) = 'object'::text)`
- `fk_label_templates_created_by` 外键：`FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL`
- `fk_label_templates_family` 外键：`FOREIGN KEY (family_id) REFERENCES families(id) ON DELETE CASCADE`

索引：

- `ix_label_templates_created_by`：`CREATE INDEX ix_label_templates_created_by ON public.label_templates USING btree (created_by) WHERE (created_by IS NOT NULL)`
- `ix_label_templates_family_kind`：`CREATE INDEX ix_label_templates_family_kind ON public.label_templates USING btree (family_id, kind, updated_at DESC)`
- `pk_label_templates`：`CREATE UNIQUE INDEX pk_label_templates ON public.label_templates USING btree (id)`（约束支撑索引）
- `uq_label_templates_default`：`CREATE UNIQUE INDEX uq_label_templates_default ON public.label_templates USING btree (family_id, kind) WHERE (is_default AND (family_id IS NOT NULL))`
- `uq_label_templates_family_name`：`CREATE UNIQUE INDEX uq_label_templates_family_name ON public.label_templates USING btree (family_id, name) NULLS NOT DISTINCT`

### `library_state`

| 列 | 类型 | 可空 | 默认值 | 注释 |
|----|------|------|--------|------|
| `id` | `smallint` | 否 | `1` | — |
| `active_runtime_profile` | `text` | 否 | — | — |
| `catalog_version` | `bigint` | 否 | `1` | — |
| `current_release_digest` | `text` | 是 | — | — |
| `updated_at` | `timestamp with time zone` | 否 | `now()` | — |

约束：

- `pk_library_state_id` 主键：`PRIMARY KEY (id)`
- `ck_library_state_catalog_version` CHECK：`CHECK (catalog_version > 0)`
- `ck_library_state_profile_length` CHECK：`CHECK (char_length(active_runtime_profile) >= 1 AND char_length(active_runtime_profile) <= 64)`
- `ck_library_state_release_digest` CHECK：`CHECK (current_release_digest IS NULL OR current_release_digest ~ '^sha256:[0-9a-f]{64}$'::text)`
- `ck_library_state_singleton` CHECK：`CHECK (id = 1)`

索引：

- `pk_library_state_id`：`CREATE UNIQUE INDEX pk_library_state_id ON public.library_state USING btree (id)`（约束支撑索引）

### `media_file_migrations`

| 列 | 类型 | 可空 | 默认值 | 注释 |
|----|------|------|--------|------|
| `old_file_id` | `uuid` | 否 | — | — |
| `family_id` | `uuid` | 否 | — | — |
| `kind` | `text` | 否 | — | — |
| `status` | `text` | 否 | — | — |
| `reason` | `text` | 是 | — | — |
| `new_file_id` | `uuid` | 是 | — | — |
| `old_sha256` | `bytea` | 否 | — | — |
| `old_mime` | `text` | 否 | — | — |
| `old_size_bytes` | `bigint` | 否 | — | — |
| `old_width` | `integer` | 是 | — | — |
| `old_height` | `integer` | 是 | — | — |
| `new_sha256` | `bytea` | 是 | — | — |
| `new_mime` | `text` | 是 | — | — |
| `new_size_bytes` | `bigint` | 是 | — | — |
| `new_width` | `integer` | 是 | — | — |
| `new_height` | `integer` | 是 | — | — |
| `new_storage_key` | `text` | 是 | — | — |
| `attempts` | `integer` | 否 | `0` | — |
| `last_error` | `text` | 是 | — | — |
| `created_at` | `timestamp with time zone` | 否 | `now()` | — |
| `updated_at` | `timestamp with time zone` | 否 | `now()` | — |
| `applied_at` | `timestamp with time zone` | 是 | — | — |

约束：

- `media_file_migrations_pkey` 主键：`PRIMARY KEY (old_file_id)`
- `media_file_migrations_attempts_check` CHECK：`CHECK (attempts >= 0)`
- `media_file_migrations_check` CHECK：`CHECK (status <> 'applied'::text OR new_file_id IS NOT NULL AND new_sha256 IS NOT NULL AND applied_at IS NOT NULL)`
- `media_file_migrations_check1` CHECK：`CHECK (status <> 'skipped'::text OR reason IS NOT NULL)`
- `media_file_migrations_check2` CHECK：`CHECK (status <> 'failed'::text OR reason IS NOT NULL)`
- `media_file_migrations_new_size_bytes_check` CHECK：`CHECK (new_size_bytes IS NULL OR new_size_bytes > 0)`
- `media_file_migrations_old_size_bytes_check` CHECK：`CHECK (old_size_bytes > 0)`
- `media_file_migrations_status_check` CHECK：`CHECK (status = ANY (ARRAY['applied'::text, 'failed'::text, 'skipped'::text]))`
- `media_file_migrations_old_file_id_fkey` 外键：`FOREIGN KEY (old_file_id) REFERENCES files(id) ON DELETE CASCADE`

索引：

- `ix_media_file_migrations_family`：`CREATE INDEX ix_media_file_migrations_family ON public.media_file_migrations USING btree (family_id, status)`
- `ix_media_file_migrations_new_file`：`CREATE INDEX ix_media_file_migrations_new_file ON public.media_file_migrations USING btree (new_file_id) WHERE (new_file_id IS NOT NULL)`
- `ix_media_file_migrations_status`：`CREATE INDEX ix_media_file_migrations_status ON public.media_file_migrations USING btree (status, updated_at)`
- `media_file_migrations_pkey`：`CREATE UNIQUE INDEX media_file_migrations_pkey ON public.media_file_migrations USING btree (old_file_id)`（约束支撑索引）

### `model_batches`

| 列 | 类型 | 可空 | 默认值 | 注释 |
|----|------|------|--------|------|
| `id` | `uuid` | 否 | — | — |
| `name` | `text` | 否 | — | — |
| `status` | `text` | 否 | `'open'::text` | — |
| `created_by` | `uuid` | 是 | — | — |
| `created_at` | `timestamp with time zone` | 否 | `now()` | — |
| `updated_at` | `timestamp with time zone` | 否 | `now()` | — |

约束：

- `pk_model_batches_id` 主键：`PRIMARY KEY (id)`
- `ck_model_batches_name_length` CHECK：`CHECK (char_length(name) >= 1 AND char_length(name) <= 80)`
- `ck_model_batches_status` CHECK：`CHECK (status = ANY (ARRAY['open'::text, 'running'::text, 'done'::text, 'failed'::text, 'cancelled'::text]))`
- `fk_model_batches_created_by` 外键：`FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL`

索引：

- `ix_model_batches_created_by`：`CREATE INDEX ix_model_batches_created_by ON public.model_batches USING btree (created_by) WHERE (created_by IS NOT NULL)`
- `ix_model_batches_status_created`：`CREATE INDEX ix_model_batches_status_created ON public.model_batches USING btree (status, created_at DESC, id)`
- `pk_model_batches_id`：`CREATE UNIQUE INDEX pk_model_batches_id ON public.model_batches USING btree (id)`（约束支撑索引）

### `model_revision_legacy_map`

| 列 | 类型 | 可空 | 默认值 | 注释 |
|----|------|------|--------|------|
| `model_id` | `uuid` | 否 | — | — |
| `legacy_revision` | `integer` | 否 | — | — |
| `content_digest` | `text` | 否 | — | — |

约束：

- `pk_model_revision_legacy_map` 主键：`PRIMARY KEY (model_id, legacy_revision)`
- `uq_model_revision_legacy_map_digest` 唯一：`UNIQUE (model_id, content_digest)`
- `ck_model_revision_legacy_map_digest` CHECK：`CHECK (content_digest ~ '^sha256:[0-9a-f]{64}$'::text)`
- `ck_model_revision_legacy_map_revision` CHECK：`CHECK (legacy_revision >= 1)`
- `fk_model_revision_legacy_map_revision` 外键：`FOREIGN KEY (model_id, content_digest) REFERENCES model_revisions(model_id, content_digest) ON DELETE CASCADE`

索引：

- `pk_model_revision_legacy_map`：`CREATE UNIQUE INDEX pk_model_revision_legacy_map ON public.model_revision_legacy_map USING btree (model_id, legacy_revision)`（约束支撑索引）
- `uq_model_revision_legacy_map_digest`：`CREATE UNIQUE INDEX uq_model_revision_legacy_map_digest ON public.model_revision_legacy_map USING btree (model_id, content_digest)`（约束支撑索引）

### `model_revisions`

| 列 | 类型 | 可空 | 默认值 | 注释 |
|----|------|------|--------|------|
| `model_id` | `uuid` | 否 | — | — |
| `content_digest` | `text` | 否 | — | — |
| `runtime_profile` | `text` | 否 | — | — |
| `source_digest` | `text` | 是 | — | — |
| `source_ref` | `text` | 是 | — | — |
| `ir_asset_digest` | `text` | 否 | — | — |
| `assets` | `jsonb` | 否 | — | — |
| `version_vector` | `jsonb` | 否 | — | — |
| `measurements` | `jsonb` | 否 | `'{}'::jsonb` | — |
| `evaluation` | `jsonb` | 否 | `'{}'::jsonb` | — |
| `review_status` | `text` | 否 | `'pending'::text` | — |
| `review_note` | `text` | 是 | — | — |
| `reviewed_at` | `timestamp with time zone` | 是 | — | — |
| `reviewed_by` | `uuid` | 是 | — | — |
| `registered_by_run_id` | `uuid` | 是 | — | — |
| `created_at` | `timestamp with time zone` | 否 | `now()` | — |

约束：

- `pk_model_revisions` 主键：`PRIMARY KEY (model_id, content_digest)`
- `ck_model_revisions_assets_array` CHECK：`CHECK (jsonb_typeof(assets) = 'array'::text AND jsonb_array_length(assets) >= 1)`
- `ck_model_revisions_assets_ir` CHECK：`CHECK (assets @> jsonb_build_array(jsonb_build_object('role', 'ir', 'digest', ir_asset_digest)))`
- `ck_model_revisions_content_digest` CHECK：`CHECK (content_digest ~ '^sha256:[0-9a-f]{64}$'::text)`
- `ck_model_revisions_evaluation` CHECK：`CHECK (jsonb_typeof(evaluation) = 'object'::text)`
- `ck_model_revisions_ir_digest` CHECK：`CHECK (ir_asset_digest ~ '^sha256:[0-9a-f]{64}$'::text)`
- `ck_model_revisions_measurements` CHECK：`CHECK (jsonb_typeof(measurements) = 'object'::text)`
- `ck_model_revisions_review_note` CHECK：`CHECK (review_note IS NULL OR char_length(review_note) <= 2000)`
- `ck_model_revisions_review_pair` CHECK：`CHECK ((review_status = 'pending'::text) = (reviewed_at IS NULL) AND (review_status <> 'pending'::text OR reviewed_by IS NULL))`
- `ck_model_revisions_review_status` CHECK：`CHECK (review_status = ANY (ARRAY['pending'::text, 'approved'::text, 'rejected'::text]))`
- `ck_model_revisions_runtime_profile` CHECK：`CHECK (char_length(runtime_profile) >= 1 AND char_length(runtime_profile) <= 64)`
- `ck_model_revisions_source_digest` CHECK：`CHECK (source_digest IS NULL OR source_digest ~ '^sha256:[0-9a-f]{64}$'::text)`
- `ck_model_revisions_source_ref` CHECK：`CHECK (source_ref IS NULL OR char_length(source_ref) >= 1 AND char_length(source_ref) <= 1024)`
- `ck_model_revisions_version_vector` CHECK：`CHECK (jsonb_typeof(version_vector) = 'object'::text)`
- `fk_model_revisions_model` 外键：`FOREIGN KEY (model_id) REFERENCES models(id) ON DELETE CASCADE`
- `fk_model_revisions_registered_by_run` 外键：`FOREIGN KEY (registered_by_run_id) REFERENCES model_runs(id) ON DELETE SET NULL`
- `fk_model_revisions_reviewed_by` 外键：`FOREIGN KEY (reviewed_by) REFERENCES users(id) ON DELETE SET NULL`

索引：

- `ix_model_revisions_approved_profile`：`CREATE INDEX ix_model_revisions_approved_profile ON public.model_revisions USING btree (runtime_profile) WHERE (review_status = 'approved'::text)`
- `ix_model_revisions_model_created`：`CREATE INDEX ix_model_revisions_model_created ON public.model_revisions USING btree (model_id, created_at DESC, content_digest DESC)`
- `ix_model_revisions_registered_by_run`：`CREATE INDEX ix_model_revisions_registered_by_run ON public.model_revisions USING btree (registered_by_run_id) WHERE (registered_by_run_id IS NOT NULL)`
- `ix_model_revisions_reviewed_by`：`CREATE INDEX ix_model_revisions_reviewed_by ON public.model_revisions USING btree (reviewed_by) WHERE (reviewed_by IS NOT NULL)`
- `pk_model_revisions`：`CREATE UNIQUE INDEX pk_model_revisions ON public.model_revisions USING btree (model_id, content_digest)`（约束支撑索引）

### `model_runs`

| 列 | 类型 | 可空 | 默认值 | 注释 |
|----|------|------|--------|------|
| `id` | `uuid` | 否 | — | — |
| `target_id` | `uuid` | 否 | — | — |
| `status` | `text` | 否 | `'queued'::text` | — |
| `execution_ref` | `text` | 是 | — | — |
| `content_digest` | `text` | 是 | — | — |
| `error_code` | `text` | 是 | — | — |
| `error_summary` | `text` | 是 | — | — |
| `cancel_requested_at` | `timestamp with time zone` | 是 | — | — |
| `created_by` | `uuid` | 是 | — | — |
| `created_at` | `timestamp with time zone` | 否 | `now()` | — |
| `started_at` | `timestamp with time zone` | 是 | — | — |
| `finished_at` | `timestamp with time zone` | 是 | — | — |

约束：

- `pk_model_runs_id` 主键：`PRIMARY KEY (id)`
- `ck_model_runs_content_digest` CHECK：`CHECK (content_digest IS NULL OR content_digest ~ '^sha256:[0-9a-f]{64}$'::text)`
- `ck_model_runs_error_code` CHECK：`CHECK (error_code IS NULL OR char_length(error_code) >= 1 AND char_length(error_code) <= 64)`
- `ck_model_runs_error_summary` CHECK：`CHECK (error_summary IS NULL OR char_length(error_summary) <= 2000)`
- `ck_model_runs_execution_ref` CHECK：`CHECK (execution_ref IS NULL OR char_length(execution_ref) >= 1 AND char_length(execution_ref) <= 200)`
- `ck_model_runs_finished_at` CHECK：`CHECK ((status = ANY (ARRAY['succeeded'::text, 'failed'::text, 'cancelled'::text])) = (finished_at IS NOT NULL))`
- `ck_model_runs_status` CHECK：`CHECK (status = ANY (ARRAY['queued'::text, 'running'::text, 'succeeded'::text, 'failed'::text, 'cancelled'::text]))`
- `ck_model_runs_succeeded_digest` CHECK：`CHECK ((status = 'succeeded'::text) = (content_digest IS NOT NULL))`
- `fk_model_runs_created_by` 外键：`FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL`
- `fk_model_runs_target` 外键：`FOREIGN KEY (target_id) REFERENCES model_targets(id) ON DELETE CASCADE`

索引：

- `ix_model_runs_created_by`：`CREATE INDEX ix_model_runs_created_by ON public.model_runs USING btree (created_by) WHERE (created_by IS NOT NULL)`
- `ix_model_runs_status_created`：`CREATE INDEX ix_model_runs_status_created ON public.model_runs USING btree (status, created_at) WHERE (status = ANY (ARRAY['queued'::text, 'running'::text]))`
- `pk_model_runs_id`：`CREATE UNIQUE INDEX pk_model_runs_id ON public.model_runs USING btree (id)`（约束支撑索引）
- `uq_model_runs_target`：`CREATE UNIQUE INDEX uq_model_runs_target ON public.model_runs USING btree (target_id)`

### `model_sessions`

| 列 | 类型 | 可空 | 默认值 | 注释 |
|----|------|------|--------|------|
| `id` | `uuid` | 否 | — | — |
| `family_id` | `uuid` | 是 | — | — |
| `run_id` | `uuid` | 是 | — | — |
| `model_key` | `text` | 否 | — | — |
| `context` | `jsonb` | 否 | `'{}'::jsonb` | — |
| `summary` | `jsonb` | 是 | — | — |
| `created_at` | `timestamp with time zone` | 否 | `now()` | — |
| `updated_at` | `timestamp with time zone` | 否 | `now()` | — |

约束：

- `model_sessions_pkey` 主键：`PRIMARY KEY (id)`
- `fk_model_sessions_family` 外键：`FOREIGN KEY (family_id) REFERENCES families(id) ON DELETE CASCADE`
- `fk_model_sessions_run` 外键：`FOREIGN KEY (run_id) REFERENCES runs(id) ON DELETE SET NULL`

索引：

- `ix_model_sessions_family_id`：`CREATE INDEX ix_model_sessions_family_id ON public.model_sessions USING btree (family_id)`
- `ix_model_sessions_run`：`CREATE INDEX ix_model_sessions_run ON public.model_sessions USING btree (run_id)`
- `model_sessions_pkey`：`CREATE UNIQUE INDEX model_sessions_pkey ON public.model_sessions USING btree (id)`（约束支撑索引）

### `model_targets`

| 列 | 类型 | 可空 | 默认值 | 注释 |
|----|------|------|--------|------|
| `id` | `uuid` | 否 | — | — |
| `model_id` | `uuid` | 否 | — | — |
| `batch_id` | `uuid` | 是 | — | — |
| `item_id` | `uuid` | 是 | — | — |
| `spec` | `jsonb` | 否 | — | — |
| `status` | `text` | 否 | `'queued'::text` | — |
| `created_by` | `uuid` | 是 | — | — |
| `created_at` | `timestamp with time zone` | 否 | `now()` | — |
| `updated_at` | `timestamp with time zone` | 否 | `now()` | — |

约束：

- `pk_model_targets_id` 主键：`PRIMARY KEY (id)`
- `ck_model_targets_spec_object` CHECK：`CHECK (jsonb_typeof(spec) = 'object'::text)`
- `ck_model_targets_status` CHECK：`CHECK (status = ANY (ARRAY['queued'::text, 'running'::text, 'review_pending'::text, 'done'::text, 'failed'::text, 'cancelled'::text]))`
- `fk_model_targets_batch` 外键：`FOREIGN KEY (batch_id) REFERENCES model_batches(id) ON DELETE SET NULL`
- `fk_model_targets_created_by` 外键：`FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL`
- `fk_model_targets_item` 外键：`FOREIGN KEY (item_id) REFERENCES items(id) ON DELETE SET NULL`
- `fk_model_targets_model` 外键：`FOREIGN KEY (model_id) REFERENCES models(id) ON DELETE CASCADE`

索引：

- `ix_model_targets_batch`：`CREATE INDEX ix_model_targets_batch ON public.model_targets USING btree (batch_id) WHERE (batch_id IS NOT NULL)`
- `ix_model_targets_created_by`：`CREATE INDEX ix_model_targets_created_by ON public.model_targets USING btree (created_by) WHERE (created_by IS NOT NULL)`
- `ix_model_targets_item`：`CREATE INDEX ix_model_targets_item ON public.model_targets USING btree (item_id) WHERE (item_id IS NOT NULL)`
- `ix_model_targets_model_created`：`CREATE INDEX ix_model_targets_model_created ON public.model_targets USING btree (model_id, created_at DESC, id DESC)`
- `pk_model_targets_id`：`CREATE UNIQUE INDEX pk_model_targets_id ON public.model_targets USING btree (id)`（约束支撑索引）
- `uq_model_targets_active`：`CREATE UNIQUE INDEX uq_model_targets_active ON public.model_targets USING btree (model_id) WHERE (status = ANY (ARRAY['queued'::text, 'running'::text, 'review_pending'::text]))`

### `model_workspaces`

| 列 | 类型 | 可空 | 默认值 | 注释 |
|----|------|------|--------|------|
| `id` | `uuid` | 否 | — | — |
| `family_id` | `uuid` | 是 | — | — |
| `run_id` | `uuid` | 否 | — | — |
| `item_id` | `uuid` | 是 | — | — |
| `model_id` | `uuid` | 是 | — | — |
| `source_artifact_id` | `uuid` | 是 | — | — |
| `ir_artifact_id` | `uuid` | 是 | — | — |
| `target_snapshot` | `jsonb` | 否 | — | — |
| `status` | `text` | 否 | — | — |
| `source_hash` | `bytea` | 是 | — | — |
| `ir_hash` | `bytea` | 是 | — | — |
| `revision` | `integer` | 是 | — | — |
| `score` | `numeric(4,3)` | 是 | — | — |
| `stop_reason` | `text` | 是 | — | — |
| `workspace_version` | `integer` | 否 | `0` | — |
| `created_at` | `timestamp with time zone` | 否 | `now()` | — |
| `updated_at` | `timestamp with time zone` | 否 | `now()` | — |
| `scope` | `text` | 否 | `'family'::text` | — |

约束：

- `model_workspaces_pkey` 主键：`PRIMARY KEY (id)`
- `model_workspaces_run_id_key` 唯一：`UNIQUE (run_id)`
- `ck_model_workspaces_scope` CHECK：`CHECK (scope = ANY (ARRAY['family'::text, 'system'::text]))`
- `ck_model_workspaces_scope_family` CHECK：`CHECK ((scope = 'family'::text) = (family_id IS NOT NULL))`
- `model_workspaces_revision_check` CHECK：`CHECK (revision IS NULL OR revision >= 1)`
- `model_workspaces_score_check` CHECK：`CHECK (score IS NULL OR score >= 0::numeric AND score <= 1::numeric)`
- `model_workspaces_status_check` CHECK：`CHECK (status = ANY (ARRAY['generating'::text, 'checking'::text, 'ready_for_confirmation'::text, 'needs_revision'::text, 'check_incomplete'::text]))`
- `model_workspaces_workspace_version_check` CHECK：`CHECK (workspace_version >= 0)`
- `model_workspaces_family_id_fkey` 外键：`FOREIGN KEY (family_id) REFERENCES families(id) ON DELETE CASCADE`
- `model_workspaces_item_id_fkey` 外键：`FOREIGN KEY (item_id) REFERENCES items(id) ON DELETE CASCADE`
- `model_workspaces_model_id_fkey` 外键：`FOREIGN KEY (model_id) REFERENCES clay_models(id) ON DELETE SET NULL`
- `model_workspaces_run_id_fkey` 外键：`FOREIGN KEY (run_id) REFERENCES runs(id) ON DELETE CASCADE`

索引：

- `ix_model_workspaces_family_status`：`CREATE INDEX ix_model_workspaces_family_status ON public.model_workspaces USING btree (family_id, status, updated_at DESC)`
- `ix_model_workspaces_model`：`CREATE INDEX ix_model_workspaces_model ON public.model_workspaces USING btree (model_id) WHERE (model_id IS NOT NULL)`
- `ix_model_workspaces_scope_status`：`CREATE INDEX ix_model_workspaces_scope_status ON public.model_workspaces USING btree (scope, status, updated_at DESC)`
- `model_workspaces_pkey`：`CREATE UNIQUE INDEX model_workspaces_pkey ON public.model_workspaces USING btree (id)`（约束支撑索引）
- `model_workspaces_run_id_key`：`CREATE UNIQUE INDEX model_workspaces_run_id_key ON public.model_workspaces USING btree (run_id)`（约束支撑索引）
- `uq_model_workspaces_active_item`：`CREATE UNIQUE INDEX uq_model_workspaces_active_item ON public.model_workspaces USING btree (item_id) WHERE (item_id IS NOT NULL)`

### `models`

| 列 | 类型 | 可空 | 默认值 | 注释 |
|----|------|------|--------|------|
| `id` | `uuid` | 否 | — | — |
| `scope` | `text` | 否 | — | — |
| `family_id` | `uuid` | 是 | — | — |
| `name` | `text` | 否 | — | — |
| `description` | `text` | 是 | — | — |
| `category` | `text` | 是 | — | — |
| `tags` | `text[]` | 否 | `'{}'::text[]` | — |
| `cover_asset_digest` | `text` | 是 | — | — |
| `current_revision_digest` | `text` | 是 | — | — |
| `published_at` | `timestamp with time zone` | 是 | — | — |
| `published_by` | `uuid` | 是 | — | — |
| `version` | `integer` | 否 | `1` | — |
| `created_by` | `uuid` | 是 | — | — |
| `created_at` | `timestamp with time zone` | 否 | `now()` | — |
| `updated_at` | `timestamp with time zone` | 否 | `now()` | — |

约束：

- `pk_models_id` 主键：`PRIMARY KEY (id)`
- `ck_models_category_length` CHECK：`CHECK (category IS NULL OR char_length(category) >= 1 AND char_length(category) <= 64)`
- `ck_models_cover_digest` CHECK：`CHECK (cover_asset_digest IS NULL OR cover_asset_digest ~ '^sha256:[0-9a-f]{64}$'::text)`
- `ck_models_current_revision_digest` CHECK：`CHECK (current_revision_digest IS NULL OR current_revision_digest ~ '^sha256:[0-9a-f]{64}$'::text)`
- `ck_models_description_length` CHECK：`CHECK (description IS NULL OR char_length(description) <= 2000)`
- `ck_models_name_length` CHECK：`CHECK (char_length(name) >= 1 AND char_length(name) <= 80)`
- `ck_models_published_at_pair` CHECK：`CHECK ((current_revision_digest IS NULL) = (published_at IS NULL))`
- `ck_models_published_by_pointer` CHECK：`CHECK (published_by IS NULL OR current_revision_digest IS NOT NULL)`
- `ck_models_scope` CHECK：`CHECK (scope = ANY (ARRAY['system'::text, 'family'::text]))`
- `ck_models_scope_family` CHECK：`CHECK ((scope = 'system'::text) = (family_id IS NULL))`
- `ck_models_tags_cardinality` CHECK：`CHECK (cardinality(tags) <= 20)`
- `ck_models_version` CHECK：`CHECK (version >= 1)`
- `fk_models_created_by` 外键：`FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL`
- `fk_models_current_revision` 外键：`FOREIGN KEY (id, current_revision_digest) REFERENCES model_revisions(model_id, content_digest)`
- `fk_models_family` 外键：`FOREIGN KEY (family_id) REFERENCES families(id) ON DELETE CASCADE`
- `fk_models_published_by` 外键：`FOREIGN KEY (published_by) REFERENCES users(id) ON DELETE SET NULL`

索引：

- `ix_models_catalog_family`：`CREATE INDEX ix_models_catalog_family ON public.models USING btree (family_id, updated_at DESC, id DESC) WHERE ((scope = 'family'::text) AND (current_revision_digest IS NOT NULL))`
- `ix_models_catalog_system`：`CREATE INDEX ix_models_catalog_system ON public.models USING btree (updated_at DESC, id DESC) WHERE ((scope = 'system'::text) AND (current_revision_digest IS NOT NULL))`
- `ix_models_created_by`：`CREATE INDEX ix_models_created_by ON public.models USING btree (created_by) WHERE (created_by IS NOT NULL)`
- `ix_models_published_by`：`CREATE INDEX ix_models_published_by ON public.models USING btree (published_by) WHERE (published_by IS NOT NULL)`
- `ix_models_scope_updated_at`：`CREATE INDEX ix_models_scope_updated_at ON public.models USING btree (scope, updated_at DESC, id DESC)`
- `pk_models_id`：`CREATE UNIQUE INDEX pk_models_id ON public.models USING btree (id)`（约束支撑索引）

### `notifications`

| 列 | 类型 | 可空 | 默认值 | 注释 |
|----|------|------|--------|------|
| `id` | `uuid` | 否 | — | — |
| `family_id` | `uuid` | 否 | — | — |
| `member_id` | `uuid` | 是 | — | — |
| `kind` | `text` | 否 | — | — |
| `target_type` | `text` | 是 | — | — |
| `target_id` | `uuid` | 是 | — | — |
| `title` | `text` | 否 | — | — |
| `body` | `text` | 是 | — | — |
| `state` | `text` | 否 | `'unread'::text` | — |
| `dedupe_key` | `text` | 否 | — | — |
| `created_at` | `timestamp with time zone` | 否 | `now()` | — |
| `read_at` | `timestamp with time zone` | 是 | — | — |

约束：

- `notifications_pkey` 主键：`PRIMARY KEY (id)`
- `notifications_kind_check` CHECK：`CHECK (kind = ANY (ARRAY['low_stock'::text, 'expiring'::text, 'expired'::text, 'inbox'::text, 'seasonal'::text, 'system'::text, 'borrow_due'::text]))`
- `notifications_state_check` CHECK：`CHECK (state = ANY (ARRAY['unread'::text, 'read'::text, 'dismissed'::text, 'handled'::text]))`
- `fk_notifications_family` 外键：`FOREIGN KEY (family_id) REFERENCES families(id) ON DELETE CASCADE`
- `fk_notifications_member` 外键：`FOREIGN KEY (member_id) REFERENCES family_members(id) ON DELETE CASCADE`

索引：

- `ix_notifications_inbox`：`CREATE INDEX ix_notifications_inbox ON public.notifications USING btree (family_id, member_id, state, created_at DESC)`
- `ix_notifications_member_id`：`CREATE INDEX ix_notifications_member_id ON public.notifications USING btree (member_id)`
- `notifications_pkey`：`CREATE UNIQUE INDEX notifications_pkey ON public.notifications USING btree (id)`（约束支撑索引）
- `uq_notifications_dedupe`：`CREATE UNIQUE INDEX uq_notifications_dedupe ON public.notifications USING btree (family_id, member_id, dedupe_key) NULLS NOT DISTINCT`

### `passkeys`

| 列 | 类型 | 可空 | 默认值 | 注释 |
|----|------|------|--------|------|
| `id` | `uuid` | 否 | — | — |
| `user_id` | `uuid` | 否 | — | — |
| `credential_id` | `bytea` | 否 | — | — |
| `public_key` | `bytea` | 否 | — | — |
| `counter` | `bigint` | 否 | `0` | — |
| `transports` | `text[]` | 否 | `'{}'::text[]` | — |
| `aaguid` | `uuid` | 是 | — | — |
| `device_name` | `text` | 是 | — | — |
| `backup_eligible` | `boolean` | 否 | `false` | — |
| `backup_state` | `boolean` | 否 | `false` | — |
| `created_at` | `timestamp with time zone` | 否 | `now()` | — |
| `last_used_at` | `timestamp with time zone` | 是 | — | — |
| `label` | `text` | 是 | — | — |
| `created_via` | `text` | 否 | `'registration'::text` | — |
| `revoked_at` | `timestamp with time zone` | 是 | — | — |

约束：

- `passkeys_pkey` 主键：`PRIMARY KEY (id)`
- `passkeys_credential_id_key` 唯一：`UNIQUE (credential_id)`
- `fk_passkeys_user` 外键：`FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE`

索引：

- `ix_passkeys_user`：`CREATE INDEX ix_passkeys_user ON public.passkeys USING btree (user_id)`
- `ix_passkeys_user_active`：`CREATE INDEX ix_passkeys_user_active ON public.passkeys USING btree (user_id, created_at DESC) WHERE (revoked_at IS NULL)`
- `passkeys_credential_id_key`：`CREATE UNIQUE INDEX passkeys_credential_id_key ON public.passkeys USING btree (credential_id)`（约束支撑索引）
- `passkeys_pkey`：`CREATE UNIQUE INDEX passkeys_pkey ON public.passkeys USING btree (id)`（约束支撑索引）

### `password_credentials`

| 列 | 类型 | 可空 | 默认值 | 注释 |
|----|------|------|--------|------|
| `user_id` | `uuid` | 否 | — | — |
| `password_hash` | `text` | 否 | — | — |
| `params_version` | `integer` | 否 | `1` | — |
| `updated_at` | `timestamp with time zone` | 否 | `now()` | — |

约束：

- `password_credentials_pkey` 主键：`PRIMARY KEY (user_id)`
- `fk_password_credentials_user` 外键：`FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE`

索引：

- `password_credentials_pkey`：`CREATE UNIQUE INDEX password_credentials_pkey ON public.password_credentials USING btree (user_id)`（约束支撑索引）

### `product_barcodes`

| 列 | 类型 | 可空 | 默认值 | 注释 |
|----|------|------|--------|------|
| `id` | `uuid` | 否 | — | — |
| `barcode` | `text` | 否 | — | — |
| `product_id` | `uuid` | 否 | — | — |
| `is_primary` | `boolean` | 否 | `true` | — |

约束：

- `product_barcodes_pkey` 主键：`PRIMARY KEY (id)`
- `product_barcodes_barcode_product_id_key` 唯一：`UNIQUE (barcode, product_id)`
- `product_barcodes_barcode_check` CHECK：`CHECK (barcode ~ '^[0-9]{8,14}$'::text)`
- `fk_product_barcodes_product` 外键：`FOREIGN KEY (product_id) REFERENCES catalog_products(id) ON DELETE CASCADE`

索引：

- `ix_product_barcodes_barcode`：`CREATE INDEX ix_product_barcodes_barcode ON public.product_barcodes USING btree (barcode)`
- `ix_product_barcodes_product_id`：`CREATE INDEX ix_product_barcodes_product_id ON public.product_barcodes USING btree (product_id)`
- `product_barcodes_barcode_product_id_key`：`CREATE UNIQUE INDEX product_barcodes_barcode_product_id_key ON public.product_barcodes USING btree (barcode, product_id)`（约束支撑索引）
- `product_barcodes_pkey`：`CREATE UNIQUE INDEX product_barcodes_pkey ON public.product_barcodes USING btree (id)`（约束支撑索引）

### `profile_tool_switches`

| 列 | 类型 | 可空 | 默认值 | 注释 |
|----|------|------|--------|------|
| `profile_id` | `text` | 否 | — | — |
| `profile_version` | `integer` | 否 | — | — |
| `tool_id` | `text` | 否 | — | — |
| `enabled` | `boolean` | 否 | `true` | — |
| `updated_at` | `timestamp with time zone` | 否 | `now()` | — |

约束：

- `profile_tool_switches_pkey` 主键：`PRIMARY KEY (profile_id, profile_version, tool_id)`
- `fk_profile_tool_switches_profile` 外键：`FOREIGN KEY (profile_id, profile_version) REFERENCES profiles(id, version) ON DELETE CASCADE`

索引：

- `profile_tool_switches_pkey`：`CREATE UNIQUE INDEX profile_tool_switches_pkey ON public.profile_tool_switches USING btree (profile_id, profile_version, tool_id)`（约束支撑索引）

### `profiles`

| 列 | 类型 | 可空 | 默认值 | 注释 |
|----|------|------|--------|------|
| `id` | `text` | 否 | — | — |
| `version` | `integer` | 否 | — | — |
| `definition` | `jsonb` | 否 | — | — |
| `created_at` | `timestamp with time zone` | 否 | `now()` | — |

约束：

- `profiles_pkey` 主键：`PRIMARY KEY (id, version)`

索引：

- `profiles_pkey`：`CREATE UNIQUE INDEX profiles_pkey ON public.profiles USING btree (id, version)`（约束支撑索引）

### `push_subscriptions`

| 列 | 类型 | 可空 | 默认值 | 注释 |
|----|------|------|--------|------|
| `id` | `uuid` | 否 | — | — |
| `user_id` | `uuid` | 否 | — | — |
| `endpoint` | `text` | 否 | — | — |
| `p256dh` | `text` | 否 | — | — |
| `auth` | `text` | 否 | — | — |
| `user_agent` | `text` | 是 | — | — |
| `created_at` | `timestamp with time zone` | 否 | `now()` | — |
| `last_used_at` | `timestamp with time zone` | 是 | — | — |

约束：

- `push_subscriptions_pkey` 主键：`PRIMARY KEY (id)`
- `push_subscriptions_endpoint_key` 唯一：`UNIQUE (endpoint)`
- `fk_push_subscriptions_user` 外键：`FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE`

索引：

- `ix_push_subscriptions_user_id`：`CREATE INDEX ix_push_subscriptions_user_id ON public.push_subscriptions USING btree (user_id)`
- `push_subscriptions_endpoint_key`：`CREATE UNIQUE INDEX push_subscriptions_endpoint_key ON public.push_subscriptions USING btree (endpoint)`（约束支撑索引）
- `push_subscriptions_pkey`：`CREATE UNIQUE INDEX push_subscriptions_pkey ON public.push_subscriptions USING btree (id)`（约束支撑索引）

### `recovery_codes`

| 列 | 类型 | 可空 | 默认值 | 注释 |
|----|------|------|--------|------|
| `id` | `uuid` | 否 | — | — |
| `user_id` | `uuid` | 否 | — | — |
| `code_hash` | `bytea` | 是 | — | — |
| `used_at` | `timestamp with time zone` | 是 | — | — |
| `created_at` | `timestamp with time zone` | 否 | `now()` | — |
| `hash_kind` | `text` | 否 | `'sha256'::text` | — |
| `code_hash_text` | `text` | 是 | — | — |
| `expires_at` | `timestamp with time zone` | 是 | — | — |

约束：

- `recovery_codes_pkey` 主键：`PRIMARY KEY (id)`
- `recovery_codes_user_id_code_hash_key` 唯一：`UNIQUE (user_id, code_hash)`
- `ck_recovery_codes_hash_kind` CHECK：`CHECK (hash_kind = 'sha256'::text AND code_hash IS NOT NULL AND code_hash_text IS NULL OR hash_kind = 'argon2id'::text AND code_hash IS NULL AND code_hash_text IS NOT NULL)`
- `fk_recovery_codes_user` 外键：`FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE`

索引：

- `ix_recovery_codes_user`：`CREATE INDEX ix_recovery_codes_user ON public.recovery_codes USING btree (user_id) WHERE (used_at IS NULL)`
- `ix_recovery_codes_user_unused`：`CREATE INDEX ix_recovery_codes_user_unused ON public.recovery_codes USING btree (user_id) WHERE (used_at IS NULL)`
- `recovery_codes_pkey`：`CREATE UNIQUE INDEX recovery_codes_pkey ON public.recovery_codes USING btree (id)`（约束支撑索引）
- `recovery_codes_user_id_code_hash_key`：`CREATE UNIQUE INDEX recovery_codes_user_id_code_hash_key ON public.recovery_codes USING btree (user_id, code_hash)`（约束支撑索引）

### `reminders`

| 列 | 类型 | 可空 | 默认值 | 注释 |
|----|------|------|--------|------|
| `id` | `uuid` | 否 | — | — |
| `family_id` | `uuid` | 否 | — | — |
| `type` | `text` | 否 | — | — |
| `target_type` | `text` | 是 | — | — |
| `target_id` | `uuid` | 是 | — | — |
| `rule` | `jsonb` | 否 | `'{}'::jsonb` | — |
| `enabled` | `boolean` | 否 | `true` | — |
| `next_run_at` | `timestamp with time zone` | 是 | — | — |
| `last_run_at` | `timestamp with time zone` | 是 | — | — |
| `created_at` | `timestamp with time zone` | 否 | `now()` | — |
| `updated_at` | `timestamp with time zone` | 否 | `now()` | — |

约束：

- `reminders_pkey` 主键：`PRIMARY KEY (id)`
- `reminders_type_check` CHECK：`CHECK (type = ANY (ARRAY['low_stock'::text, 'expiring'::text, 'expired'::text, 'inbox'::text, 'borrow_due'::text, 'seasonal'::text]))`
- `fk_reminders_family` 外键：`FOREIGN KEY (family_id) REFERENCES families(id) ON DELETE CASCADE`

索引：

- `ix_reminders_family_id`：`CREATE INDEX ix_reminders_family_id ON public.reminders USING btree (family_id)`
- `ix_reminders_scan`：`CREATE INDEX ix_reminders_scan ON public.reminders USING btree (next_run_at) WHERE enabled`
- `reminders_pkey`：`CREATE UNIQUE INDEX reminders_pkey ON public.reminders USING btree (id)`（约束支撑索引）

### `rooms`

| 列 | 类型 | 可空 | 默认值 | 注释 |
|----|------|------|--------|------|
| `id` | `uuid` | 否 | — | — |
| `family_id` | `uuid` | 否 | — | — |
| `name` | `text` | 否 | — | — |
| `icon` | `text` | 是 | — | — |
| `color` | `text` | 是 | — | — |
| `sort_order` | `integer` | 否 | `0` | — |
| `cover_file_id` | `uuid` | 是 | — | — |
| `note` | `text` | 是 | — | — |
| `version` | `integer` | 否 | `1` | — |
| `created_at` | `timestamp with time zone` | 否 | `now()` | — |
| `updated_at` | `timestamp with time zone` | 否 | `now()` | — |
| `deleted_at` | `timestamp with time zone` | 是 | — | — |

约束：

- `rooms_pkey` 主键：`PRIMARY KEY (id)`
- `fk_rooms_cover_file` 外键：`FOREIGN KEY (cover_file_id) REFERENCES files(id) ON DELETE SET NULL`
- `fk_rooms_family` 外键：`FOREIGN KEY (family_id) REFERENCES families(id) ON DELETE CASCADE`

索引：

- `ix_rooms_cover_file_id`：`CREATE INDEX ix_rooms_cover_file_id ON public.rooms USING btree (cover_file_id)`
- `ix_rooms_family`：`CREATE INDEX ix_rooms_family ON public.rooms USING btree (family_id, sort_order) WHERE (deleted_at IS NULL)`
- `rooms_pkey`：`CREATE UNIQUE INDEX rooms_pkey ON public.rooms USING btree (id)`（约束支撑索引）

### `run_steps`

| 列 | 类型 | 可空 | 默认值 | 注释 |
|----|------|------|--------|------|
| `id` | `uuid` | 否 | — | — |
| `run_id` | `uuid` | 否 | — | — |
| `seq` | `integer` | 否 | — | — |
| `type` | `text` | 否 | — | — |
| `data` | `jsonb` | 否 | `'{}'::jsonb` | — |
| `created_at` | `timestamp with time zone` | 否 | `now()` | — |

约束：

- `run_steps_pkey` 主键：`PRIMARY KEY (id)`
- `run_steps_run_id_seq_key` 唯一：`UNIQUE (run_id, seq)`
- `run_steps_seq_check` CHECK：`CHECK (seq >= 1)`
- `run_steps_type_check` CHECK：`CHECK (type = ANY (ARRAY['model'::text, 'tool'::text, 'human'::text, 'stage'::text]))`
- `fk_run_steps_run` 外键：`FOREIGN KEY (run_id) REFERENCES runs(id) ON DELETE CASCADE`

索引：

- `run_steps_pkey`：`CREATE UNIQUE INDEX run_steps_pkey ON public.run_steps USING btree (id)`（约束支撑索引）
- `run_steps_run_id_seq_key`：`CREATE UNIQUE INDEX run_steps_run_id_seq_key ON public.run_steps USING btree (run_id, seq)`（约束支撑索引）

### `runs`

| 列 | 类型 | 可空 | 默认值 | 注释 |
|----|------|------|--------|------|
| `id` | `uuid` | 否 | — | — |
| `job_id` | `uuid` | 是 | — | — |
| `family_id` | `uuid` | 是 | — | — |
| `kind` | `text` | 否 | — | — |
| `capability` | `text` | 是 | — | — |
| `profile` | `text` | 否 | — | — |
| `profile_version` | `integer` | 是 | — | — |
| `call_version` | `text` | 是 | — | — |
| `status` | `text` | 否 | `'queued'::text` | — |
| `waiting_reason` | `text` | 是 | — | — |
| `input` | `jsonb` | 否 | `'{}'::jsonb` | — |
| `output` | `jsonb` | 是 | — | — |
| `error` | `jsonb` | 是 | — | — |
| `checkpoint` | `jsonb` | 是 | — | — |
| `created_at` | `timestamp with time zone` | 否 | `now()` | — |
| `updated_at` | `timestamp with time zone` | 否 | `now()` | — |
| `finished_at` | `timestamp with time zone` | 是 | — | — |
| `canceled_by` | `uuid` | 是 | — | — |
| `canceled_reason` | `text` | 是 | — | — |
| `scope` | `text` | 否 | `'family'::text` | — |

约束：

- `runs_pkey` 主键：`PRIMARY KEY (id)`
- `ck_runs_scope` CHECK：`CHECK (scope = ANY (ARRAY['family'::text, 'system'::text]))`
- `runs_canceled_reason_check` CHECK：`CHECK (canceled_reason IS NULL OR char_length(canceled_reason) <= 200)`
- `runs_kind_check` CHECK：`CHECK (kind = ANY (ARRAY['runtime'::text, 'production'::text]))`
- `runs_status_check` CHECK：`CHECK (status = ANY (ARRAY['queued'::text, 'running'::text, 'waiting_human'::text, 'done'::text, 'failed'::text, 'canceled'::text]))`
- `fk_runs_family` 外键：`FOREIGN KEY (family_id) REFERENCES families(id) ON DELETE CASCADE`
- `fk_runs_job` 外键：`FOREIGN KEY (job_id) REFERENCES jobs(id) ON DELETE CASCADE`
- `runs_canceled_by_fkey` 外键：`FOREIGN KEY (canceled_by) REFERENCES users(id) ON DELETE SET NULL`

索引：

- `ix_runs_canceled_by`：`CREATE INDEX ix_runs_canceled_by ON public.runs USING btree (canceled_by)`
- `ix_runs_family_status`：`CREATE INDEX ix_runs_family_status ON public.runs USING btree (family_id, status, created_at DESC)`
- `ix_runs_job`：`CREATE INDEX ix_runs_job ON public.runs USING btree (job_id)`
- `ix_runs_scope_status`：`CREATE INDEX ix_runs_scope_status ON public.runs USING btree (scope, status, created_at DESC)`
- `ix_runs_waiting`：`CREATE INDEX ix_runs_waiting ON public.runs USING btree (created_at) WHERE (status = 'waiting_human'::text)`
- `runs_pkey`：`CREATE UNIQUE INDEX runs_pkey ON public.runs USING btree (id)`（约束支撑索引）
- `uq_runs_job_production`：`CREATE UNIQUE INDEX uq_runs_job_production ON public.runs USING btree (job_id) WHERE (kind = 'production'::text)`

### `sessions`

| 列 | 类型 | 可空 | 默认值 | 注释 |
|----|------|------|--------|------|
| `id` | `uuid` | 否 | — | — |
| `user_id` | `uuid` | 否 | — | — |
| `token_hash` | `bytea` | 否 | — | — |
| `active_family_id` | `uuid` | 是 | — | — |
| `user_agent` | `text` | 是 | — | — |
| `ip` | `inet` | 是 | — | — |
| `created_at` | `timestamp with time zone` | 否 | `now()` | — |
| `last_seen_at` | `timestamp with time zone` | 否 | `now()` | — |
| `expires_at` | `timestamp with time zone` | 否 | — | — |
| `revoked_at` | `timestamp with time zone` | 是 | — | — |
| `auth_method` | `text` | 是 | — | — |
| `step_up_at` | `timestamp with time zone` | 是 | — | — |
| `step_up_method` | `text` | 是 | — | — |
| `device_label` | `text` | 是 | — | — |
| `revoked_reason` | `text` | 是 | — | — |

约束：

- `sessions_pkey` 主键：`PRIMARY KEY (id)`
- `sessions_token_hash_key` 唯一：`UNIQUE (token_hash)`
- `fk_sessions_active_family` 外键：`FOREIGN KEY (active_family_id) REFERENCES families(id) ON DELETE SET NULL`
- `fk_sessions_user` 外键：`FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE`

索引：

- `ix_sessions_active_family_id`：`CREATE INDEX ix_sessions_active_family_id ON public.sessions USING btree (active_family_id)`
- `ix_sessions_expires`：`CREATE INDEX ix_sessions_expires ON public.sessions USING btree (expires_at)`
- `ix_sessions_user`：`CREATE INDEX ix_sessions_user ON public.sessions USING btree (user_id, revoked_at)`
- `ix_sessions_user_active`：`CREATE INDEX ix_sessions_user_active ON public.sessions USING btree (user_id, created_at DESC) WHERE (revoked_at IS NULL)`
- `sessions_pkey`：`CREATE UNIQUE INDEX sessions_pkey ON public.sessions USING btree (id)`（约束支撑索引）
- `sessions_token_hash_key`：`CREATE UNIQUE INDEX sessions_token_hash_key ON public.sessions USING btree (token_hash)`（约束支撑索引）

### `stock_logs`

| 列 | 类型 | 可空 | 默认值 | 注释 |
|----|------|------|--------|------|
| `id` | `uuid` | 否 | — | — |
| `family_id` | `uuid` | 否 | — | — |
| `item_id` | `uuid` | 否 | — | — |
| `inventory_id` | `uuid` | 否 | — | — |
| `action` | `text` | 否 | — | — |
| `amount` | `numeric(12,2)` | 否 | — | — |
| `note` | `text` | 是 | — | — |
| `request_id` | `text` | 否 | — | — |
| `by_member_id` | `uuid` | 是 | — | — |
| `created_at` | `timestamp with time zone` | 否 | `now()` | — |

约束：

- `stock_logs_pkey` 主键：`PRIMARY KEY (id)`
- `stock_logs_action_check` CHECK：`CHECK (action = ANY (ARRAY['in'::text, 'out'::text, 'adjust'::text]))`
- `stock_logs_amount_check` CHECK：`CHECK (amount <> 0::numeric)`
- `fk_stock_logs_by_member` 外键：`FOREIGN KEY (by_member_id) REFERENCES family_members(id) ON DELETE SET NULL`
- `fk_stock_logs_family` 外键：`FOREIGN KEY (family_id) REFERENCES families(id) ON DELETE CASCADE`
- `fk_stock_logs_inventory` 外键：`FOREIGN KEY (inventory_id) REFERENCES item_inventory(id) ON DELETE CASCADE`
- `fk_stock_logs_item` 外键：`FOREIGN KEY (item_id) REFERENCES items(id) ON DELETE CASCADE`

索引：

- `ix_stock_logs_by_member_id`：`CREATE INDEX ix_stock_logs_by_member_id ON public.stock_logs USING btree (by_member_id)`
- `ix_stock_logs_family`：`CREATE INDEX ix_stock_logs_family ON public.stock_logs USING btree (family_id, created_at DESC)`
- `ix_stock_logs_inventory_id`：`CREATE INDEX ix_stock_logs_inventory_id ON public.stock_logs USING btree (inventory_id)`
- `ix_stock_logs_item`：`CREATE INDEX ix_stock_logs_item ON public.stock_logs USING btree (item_id, created_at DESC)`
- `ix_stock_logs_request`：`CREATE INDEX ix_stock_logs_request ON public.stock_logs USING btree (request_id)`
- `stock_logs_pkey`：`CREATE UNIQUE INDEX stock_logs_pkey ON public.stock_logs USING btree (id)`（约束支撑索引）

### `system_memory`

| 列 | 类型 | 可空 | 默认值 | 注释 |
|----|------|------|--------|------|
| `id` | `uuid` | 否 | — | — |
| `scope` | `text` | 否 | `'system'::text` | — |
| `key` | `text` | 否 | — | — |
| `content` | `jsonb` | 否 | — | — |
| `version` | `integer` | 否 | `1` | — |
| `updated_by` | `uuid` | 是 | — | — |
| `created_at` | `timestamp with time zone` | 否 | `now()` | — |
| `updated_at` | `timestamp with time zone` | 否 | `now()` | — |

约束：

- `system_memory_pkey` 主键：`PRIMARY KEY (id)`
- `system_memory_scope_key_key` 唯一：`UNIQUE (scope, key)`
- `system_memory_scope_check` CHECK：`CHECK (scope = 'system'::text)`
- `fk_system_memory_updated_by` 外键：`FOREIGN KEY (updated_by) REFERENCES users(id) ON DELETE SET NULL`

索引：

- `ix_system_memory_updated_by`：`CREATE INDEX ix_system_memory_updated_by ON public.system_memory USING btree (updated_by)`
- `system_memory_pkey`：`CREATE UNIQUE INDEX system_memory_pkey ON public.system_memory USING btree (id)`（约束支撑索引）
- `system_memory_scope_key_key`：`CREATE UNIQUE INDEX system_memory_scope_key_key ON public.system_memory USING btree (scope, key)`（约束支撑索引）

### `tags`

| 列 | 类型 | 可空 | 默认值 | 注释 |
|----|------|------|--------|------|
| `id` | `uuid` | 否 | — | — |
| `family_id` | `uuid` | 否 | — | — |
| `name` | `text` | 否 | — | — |
| `color` | `text` | 是 | — | — |
| `sort_order` | `integer` | 否 | `0` | — |

约束：

- `tags_pkey` 主键：`PRIMARY KEY (id)`
- `tags_family_id_name_key` 唯一：`UNIQUE (family_id, name)`
- `fk_tags_family` 外键：`FOREIGN KEY (family_id) REFERENCES families(id) ON DELETE CASCADE`

索引：

- `ix_tags_family_sort`：`CREATE INDEX ix_tags_family_sort ON public.tags USING btree (family_id, sort_order, name)`
- `tags_family_id_name_key`：`CREATE UNIQUE INDEX tags_family_id_name_key ON public.tags USING btree (family_id, name)`（约束支撑索引）
- `tags_pkey`：`CREATE UNIQUE INDEX tags_pkey ON public.tags USING btree (id)`（约束支撑索引）

### `tool_artifacts`

| 列 | 类型 | 可空 | 默认值 | 注释 |
|----|------|------|--------|------|
| `id` | `uuid` | 否 | — | — |
| `family_id` | `uuid` | 是 | — | — |
| `run_id` | `uuid` | 是 | — | — |
| `tool_call_id` | `text` | 是 | — | — |
| `canonical_value` | `jsonb` | 否 | — | — |
| `content_text` | `text` | 是 | — | — |
| `refs` | `jsonb` | 否 | `'[]'::jsonb` | — |
| `truncated` | `boolean` | 否 | `false` | — |
| `next_cursor` | `text` | 是 | — | — |
| `created_at` | `timestamp with time zone` | 否 | `now()` | — |

约束：

- `tool_artifacts_pkey` 主键：`PRIMARY KEY (id)`
- `fk_tool_artifacts_family` 外键：`FOREIGN KEY (family_id) REFERENCES families(id) ON DELETE CASCADE`
- `fk_tool_artifacts_run` 外键：`FOREIGN KEY (run_id) REFERENCES runs(id) ON DELETE SET NULL`

索引：

- `ix_tool_artifacts_family_id`：`CREATE INDEX ix_tool_artifacts_family_id ON public.tool_artifacts USING btree (family_id)`
- `ix_tool_artifacts_run`：`CREATE INDEX ix_tool_artifacts_run ON public.tool_artifacts USING btree (run_id)`
- `tool_artifacts_pkey`：`CREATE UNIQUE INDEX tool_artifacts_pkey ON public.tool_artifacts USING btree (id)`（约束支撑索引）

### `upload_parts`

| 列 | 类型 | 可空 | 默认值 | 注释 |
|----|------|------|--------|------|
| `id` | `uuid` | 否 | — | — |
| `upload_id` | `uuid` | 否 | — | — |
| `part_no` | `integer` | 否 | — | — |
| `sha256` | `bytea` | 否 | — | — |
| `size_bytes` | `integer` | 否 | — | — |
| `received_at` | `timestamp with time zone` | 否 | `now()` | — |

约束：

- `upload_parts_pkey` 主键：`PRIMARY KEY (id)`
- `upload_parts_upload_id_part_no_key` 唯一：`UNIQUE (upload_id, part_no)`
- `upload_parts_part_no_check` CHECK：`CHECK (part_no >= 1)`
- `upload_parts_size_bytes_check` CHECK：`CHECK (size_bytes > 0)`
- `fk_upload_parts_upload` 外键：`FOREIGN KEY (upload_id) REFERENCES upload_sessions(id) ON DELETE CASCADE`

索引：

- `ix_upload_parts_upload`：`CREATE INDEX ix_upload_parts_upload ON public.upload_parts USING btree (upload_id, part_no)`
- `upload_parts_pkey`：`CREATE UNIQUE INDEX upload_parts_pkey ON public.upload_parts USING btree (id)`（约束支撑索引）
- `upload_parts_upload_id_part_no_key`：`CREATE UNIQUE INDEX upload_parts_upload_id_part_no_key ON public.upload_parts USING btree (upload_id, part_no)`（约束支撑索引）

### `upload_sessions`

| 列 | 类型 | 可空 | 默认值 | 注释 |
|----|------|------|--------|------|
| `id` | `uuid` | 否 | — | — |
| `family_id` | `uuid` | 否 | — | — |
| `user_id` | `uuid` | 否 | — | — |
| `kind` | `text` | 否 | — | — |
| `mode` | `text` | 否 | `'api_stream'::text` | — |
| `declared_name` | `text` | 是 | — | — |
| `declared_mime` | `text` | 否 | — | — |
| `declared_size` | `bigint` | 否 | — | — |
| `sha256_expected` | `bytea` | 是 | — | — |
| `received_bytes` | `bigint` | 否 | `0` | — |
| `part_size` | `integer` | 是 | — | — |
| `total_parts` | `integer` | 是 | — | — |
| `received_parts` | `integer` | 否 | `0` | — |
| `status` | `text` | 否 | `'open'::text` | — |
| `expires_at` | `timestamp with time zone` | 否 | — | — |
| `created_at` | `timestamp with time zone` | 否 | `now()` | — |
| `completed_at` | `timestamp with time zone` | 是 | — | — |
| `final_sha256` | `bytea` | 是 | — | — |

约束：

- `upload_sessions_pkey` 主键：`PRIMARY KEY (id)`
- `upload_sessions_declared_size_check` CHECK：`CHECK (declared_size > 0)`
- `upload_sessions_kind_check` CHECK：`CHECK (kind = ANY (ARRAY['item_photo'::text, 'avatar'::text, 'cabinet_photo'::text, 'room_cover'::text, 'reference_source'::text, 'export_archive'::text]))`
- `upload_sessions_mode_check` CHECK：`CHECK (mode = ANY (ARRAY['api_stream'::text, 'api_resumable'::text, 'presigned'::text]))`
- `upload_sessions_status_check` CHECK：`CHECK (status = ANY (ARRAY['open'::text, 'completed'::text, 'aborted'::text, 'expired'::text]))`
- `fk_upload_sessions_family` 外键：`FOREIGN KEY (family_id) REFERENCES families(id) ON DELETE CASCADE`
- `fk_upload_sessions_user` 外键：`FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE`

索引：

- `ix_upload_sessions_family_id`：`CREATE INDEX ix_upload_sessions_family_id ON public.upload_sessions USING btree (family_id)`
- `ix_upload_sessions_open`：`CREATE INDEX ix_upload_sessions_open ON public.upload_sessions USING btree (expires_at) WHERE (status = 'open'::text)`
- `ix_upload_sessions_user_id`：`CREATE INDEX ix_upload_sessions_user_id ON public.upload_sessions USING btree (user_id)`
- `upload_sessions_pkey`：`CREATE UNIQUE INDEX upload_sessions_pkey ON public.upload_sessions USING btree (id)`（约束支撑索引）

### `user_preferences`

| 列 | 类型 | 可空 | 默认值 | 注释 |
|----|------|------|--------|------|
| `user_id` | `uuid` | 否 | — | — |
| `recent_searches` | `jsonb` | 否 | `'[]'::jsonb` | — |
| `notification_prefs` | `jsonb` | 否 | `'{}'::jsonb` | — |
| `updated_at` | `timestamp with time zone` | 否 | `now()` | — |

约束：

- `user_preferences_pkey` 主键：`PRIMARY KEY (user_id)`
- `fk_user_preferences_user` 外键：`FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE`

索引：

- `user_preferences_pkey`：`CREATE UNIQUE INDEX user_preferences_pkey ON public.user_preferences USING btree (user_id)`（约束支撑索引）

### `users`

| 列 | 类型 | 可空 | 默认值 | 注释 |
|----|------|------|--------|------|
| `id` | `uuid` | 否 | — | — |
| `login_id` | `citext` | 否 | — | — |
| `email` | `citext` | 是 | — | — |
| `display_name` | `text` | 否 | — | — |
| `avatar_file_id` | `uuid` | 是 | — | — |
| `locale` | `text` | 否 | `'zh-CN'::text` | — |
| `timezone` | `text` | 否 | `'Asia/Shanghai'::text` | — |
| `status` | `text` | 否 | `'active'::text` | — |
| `last_login_at` | `timestamp with time zone` | 是 | — | — |
| `created_at` | `timestamp with time zone` | 否 | `now()` | — |
| `updated_at` | `timestamp with time zone` | 否 | `now()` | — |
| `deleted_at` | `timestamp with time zone` | 是 | — | — |
| `webauthn_user_handle` | `bytea` | 是 | — | — |
| `status_changed_at` | `timestamp with time zone` | 是 | — | — |
| `status_changed_by` | `uuid` | 是 | — | — |
| `status_reason` | `text` | 是 | — | — |

约束：

- `users_pkey` 主键：`PRIMARY KEY (id)`
- `users_login_id_key` 唯一：`UNIQUE (login_id)`
- `users_status_check` CHECK：`CHECK (status = ANY (ARRAY['active'::text, 'suspended'::text, 'deleted'::text]))`
- `users_status_reason_check` CHECK：`CHECK (status_reason IS NULL OR char_length(status_reason) <= 200)`
- `fk_users_avatar_file` 外键：`FOREIGN KEY (avatar_file_id) REFERENCES files(id) ON DELETE SET NULL`
- `users_status_changed_by_fkey` 外键：`FOREIGN KEY (status_changed_by) REFERENCES users(id) ON DELETE SET NULL`

索引：

- `ix_users_avatar_file_id`：`CREATE INDEX ix_users_avatar_file_id ON public.users USING btree (avatar_file_id)`
- `ix_users_status_changed_by`：`CREATE INDEX ix_users_status_changed_by ON public.users USING btree (status_changed_by)`
- `users_login_id_key`：`CREATE UNIQUE INDEX users_login_id_key ON public.users USING btree (login_id)`（约束支撑索引）
- `users_pkey`：`CREATE UNIQUE INDEX users_pkey ON public.users USING btree (id)`（约束支撑索引）
