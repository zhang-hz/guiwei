# Variable: DEFAULT\_IDEMPOTENCY\_RETENTION\_DAYS

```ts
const DEFAULT_IDEMPOTENCY_RETENTION_DAYS: 7 = 7;
```

幂等键默认保留期（天）：远小于任务保留期，仅按 `expires_at` 清理。
