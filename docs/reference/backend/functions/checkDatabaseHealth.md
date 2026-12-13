# Function: checkDatabaseHealth()

```ts
function checkDatabaseHealth(pool: Pool): Promise<DatabaseHealth>;
```

执行数据库健康检查。

## Parameters

### pool

`Pool`

连接池。

## Returns

`Promise`\<[`DatabaseHealth`](../interfaces/DatabaseHealth.md)\>

健康快照；不抛出异常（错误转换为 `ok:false` 与 `errorCode`）。

## Remarks

使用 `SELECT 1` 与 `SHOW server_version` 两次轻量查询；不检查业务表与迁移版本，
迁移版本由 `getMigrationStatus` 单独校验，便于 `/readyz` 分别报告原因。
