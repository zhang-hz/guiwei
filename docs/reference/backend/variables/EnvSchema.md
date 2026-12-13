# Variable: EnvSchema

```ts
const EnvSchema: ZodObject<{
  API_HOST: ZodDefault<ZodString>;
  API_PORT: ZodDefault<ZodPipe<ZodString, ZodTransform<number, string>>>;
  AUTH_ACCOUNT_DISTINCT_IP_MIN: ZodDefault<ZodPipe<ZodString, ZodTransform<number, string>>>;
  AUTH_ACCOUNT_FAILURE_LIMIT: ZodDefault<ZodPipe<ZodString, ZodTransform<number, string>>>;
  AUTH_IP_FAILURE_LIMIT: ZodDefault<ZodPipe<ZodString, ZodTransform<number, string>>>;
  AUTH_LOCK_BASE_SECONDS: ZodDefault<ZodPipe<ZodString, ZodTransform<number, string>>>;
  AUTH_LOCK_MAX_SECONDS: ZodDefault<ZodPipe<ZodString, ZodTransform<number, string>>>;
  AUTH_PAIR_FAILURE_LIMIT: ZodDefault<ZodPipe<ZodString, ZodTransform<number, string>>>;
  AUTH_THROTTLE_WINDOW_SECONDS: ZodDefault<ZodPipe<ZodString, ZodTransform<number, string>>>;
  BACKUP_ENCRYPTION_KEY: ZodOptional<ZodString>;
  CATALOG_API_KEY: ZodOptional<ZodString>;
  CATALOG_BASE_URL: ZodOptional<ZodURL>;
  CATALOG_ENABLED: ZodDefault<ZodPipe<ZodString, ZodTransform<boolean, string>>>;
  CDN_BASE_URL: ZodPreprocess<ZodOptional<ZodPipe<ZodString, ZodTransform<string, string>>>, unknown>;
  CLAY_LIBRARY_MODE: ZodDefault<ZodEnum<{
     authoring: "authoring";
     readonly: "readonly";
  }>>;
  DATABASE_URL: ZodString;
  DB_IDLE_IN_TRANSACTION_TIMEOUT_MS: ZodDefault<ZodPipe<ZodString, ZodTransform<number, string>>>;
  DB_LOCK_TIMEOUT_MS: ZodDefault<ZodPipe<ZodString, ZodTransform<number, string>>>;
  DB_STATEMENT_TIMEOUT_MS: ZodDefault<ZodPipe<ZodString, ZodTransform<number, string>>>;
  DB_TRANSACTION_TIMEOUT_MS: ZodDefault<ZodPipe<ZodString, ZodTransform<number, string>>>;
  EMBEDDING_ENABLED: ZodDefault<ZodPipe<ZodString, ZodTransform<boolean, string>>>;
  EMBEDDING_MODEL: ZodOptional<ZodString>;
  FAMILY_DELETION_BACKUP_CONFIRMED: ZodDefault<ZodPipe<ZodString, ZodTransform<boolean, string>>>;
  FAMILY_DELETION_ENABLED: ZodDefault<ZodPipe<ZodString, ZodTransform<boolean, string>>>;
  INDEX_VERSION: ZodDefault<ZodPipe<ZodString, ZodTransform<number, string>>>;
  JOB_MAX_ATTEMPTS: ZodDefault<ZodPipe<ZodString, ZodTransform<number, string>>>;
  JOB_POLL_INTERVAL_MS: ZodDefault<ZodPipe<ZodString, ZodTransform<number, string>>>;
  JOB_TIMEOUT_MS: ZodDefault<ZodPipe<ZodString, ZodTransform<number, string>>>;
  LOG_LEVEL: ZodDefault<ZodEnum<{
     debug: "debug";
     error: "error";
     fatal: "fatal";
     info: "info";
     trace: "trace";
     warn: "warn";
  }>>;
  MEDIA_GC_INTERVAL_MS: ZodDefault<ZodPipe<ZodString, ZodTransform<number, string>>>;
  MEDIA_QUOTA_BYTES: ZodDefault<ZodPipe<ZodString, ZodTransform<number, string>>>;
  MEDIA_ROOT: ZodDefault<ZodString>;
  MODEL_GENERATION_ENABLED: ZodDefault<ZodPipe<ZodString, ZodTransform<boolean, string>>>;
  MODEL_MAX_DOC_BYTES: ZodDefault<ZodPipe<ZodString, ZodTransform<number, string>>>;
  MODEL_MAX_TRIANGLES: ZodDefault<ZodPipe<ZodString, ZodTransform<number, string>>>;
  MODEL_WORKER_CONCURRENCY: ZodDefault<ZodPipe<ZodString, ZodTransform<number, string>>>;
  NODE_ENV: ZodDefault<ZodEnum<{
     development: "development";
     production: "production";
     test: "test";
  }>>;
  OPS_CLEANUP_INTERVAL_MS: ZodDefault<ZodPipe<ZodString, ZodTransform<number, string>>>;
  OPS_CONTROL_SOCKET: ZodDefault<ZodString>;
  OPS_LIBRARY_ARTIFACT_DIR: ZodDefault<ZodString>;
  OPS_OPERATOR_ID: ZodOptional<ZodString>;
  OTEL_ENABLED: ZodDefault<ZodPipe<ZodString, ZodTransform<boolean, string>>>;
  PG_POOL_SIZE: ZodDefault<ZodPipe<ZodString, ZodTransform<number, string>>>;
  PUBLIC_ORIGIN: ZodOptional<ZodString>;
  RETENTION_IDEMPOTENCY_DAYS: ZodDefault<ZodPipe<ZodString, ZodTransform<number, string>>>;
  RETENTION_JOBS_DAYS: ZodDefault<ZodPipe<ZodString, ZodTransform<number, string>>>;
  RETENTION_RUNS_DAYS: ZodDefault<ZodPipe<ZodString, ZodTransform<number, string>>>;
  SEARCH_REINDEX_INTERVAL_MS: ZodDefault<ZodPipe<ZodString, ZodTransform<number, string>>>;
  SEARCH_SYNONYM_VERSION: ZodDefault<ZodString>;
  SESSION_ABSOLUTE_DAYS: ZodDefault<ZodPipe<ZodString, ZodTransform<number, string>>>;
  SESSION_COOKIE_SECURE: ZodDefault<ZodPipe<ZodString, ZodTransform<boolean, string>>>;
  SESSION_TTL_DAYS: ZodDefault<ZodPipe<ZodString, ZodTransform<number, string>>>;
  SSE_MAX_CONN_PER_PROC: ZodDefault<ZodPipe<ZodString, ZodTransform<number, string>>>;
  UPLOAD_MAX_BYTES: ZodDefault<ZodPipe<ZodString, ZodTransform<number, string>>>;
  WORKER_CONCURRENCY: ZodDefault<ZodPipe<ZodString, ZodTransform<number, string>>>;
  WORKER_SCHEDULERS_ENABLED: ZodDefault<ZodPipe<ZodString, ZodTransform<boolean, string>>>;
  WORKER_SHUTDOWN_GRACE_MS: ZodDefault<ZodPipe<ZodString, ZodTransform<number, string>>>;
}, $strip>;
```

环境变量全量注册表（非 AI 段；目标：与 `backend.md` §9 配置注册表一一对应）。

## Remarks

`AI_*` 段由共享 `parseAiEnv`（`packages/shared/src/ai/env.ts`）解析后合并，
避免 shared/backend 两套键与默认值漂移；其余键在此按字符串解析并转换为业务类型。
新增配置键必须同步更新 `backend.md` §9 与 `.env.example`。
