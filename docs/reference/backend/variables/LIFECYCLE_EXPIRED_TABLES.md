# Variable: LIFECYCLE\_EXPIRED\_TABLES

```ts
const LIFECYCLE_EXPIRED_TABLES: readonly ["auth_challenges", "sessions", "upload_sessions", "catalog_lookup_cache", "ai_cache", "invitations", "account_recovery_grants"];
```

支持分批清理的有界表白名单。

## Remarks

名称同时用于审计 `entity_type` 与 invariant 04 的 check 前缀，改动需同步
`scripts/db/reconcile/04_lifecycle.sql` 与 `ops.cleanup` 的 `lifecycle-expired` 目标。
