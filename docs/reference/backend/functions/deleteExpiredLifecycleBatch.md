# Function: deleteExpiredLifecycleBatch()

```ts
function deleteExpiredLifecycleBatch(
   executor: SqlExecutor, 
   table: 
  | "auth_challenges"
  | "sessions"
  | "upload_sessions"
  | "catalog_lookup_cache"
  | "ai_cache"
  | "invitations"
  | "account_recovery_grants", 
   referenceTime: Date, 
   limit?: number
): Promise<number>;
```

删除一批已过保留期的有界表行。

## Parameters

### executor

[`SqlExecutor`](../interfaces/SqlExecutor.md)

SQL 执行器（系统短事务）。

### table

  \| `"auth_challenges"`
  \| `"sessions"`
  \| `"upload_sessions"`
  \| `"catalog_lookup_cache"`
  \| `"ai_cache"`
  \| `"invitations"`
  \| `"account_recovery_grants"`

表名（必须来自 [LIFECYCLE\_EXPIRED\_TABLES](../variables/LIFECYCLE_EXPIRED_TABLES.md) 白名单）。

### referenceTime

`Date`

判定基准时刻：行 `expires_at` 早于「基准 - 宽限期」即删除。
  活库清理传当前时间；恢复演练对账可用备份时刻作为基准，避免把快照后自然到期误判为漂移。

### limit?

`number` = `LIFECYCLE_BATCH_LIMIT`

单批上限（正整数；越界收敛到 1..5000）。

## Returns

`Promise`\<`number`\>

实际删除行数（0 表示已无过期行）。

## Throws

当 `table` 不在白名单时抛 `Error`（调用方缺陷，不静默跳过）。
