# Variable: HISTORY\_RETENTION\_TABLES

```ts
const HISTORY_RETENTION_TABLES: readonly ["item_moves", "stock_logs", "borrow_records", "ai_usage", "files"];
```

支持历史保留清理的表白名单。

## Remarks

名称同时用于审计 `entity_type` 与 invariant 04 的 check 前缀，改动需同步
`scripts/db/reconcile/04_lifecycle.sql`、`scripts/db/repair/repair_expired_rows.sql` 与
`ops.cleanup` 的 `history-retention` 目标。
