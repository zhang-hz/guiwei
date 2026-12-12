# Variable: OPS\_CLEANUP\_TARGETS

```ts
const OPS_CLEANUP_TARGETS: readonly ["media-expired", "media-references", "jobs-retention", "runs-retention", "idempotency-retention", "auth-throttle", "auth-pair", "lifecycle-expired", "admin-import", "export-retention", "items-trash", "spaces-trash", "family-deletion", "notifications-retention", "audit-retention", "history-retention", "render-retention", "model-library"];
```

已实现且必须每日编排的清理目标（顺序即执行顺序）。
