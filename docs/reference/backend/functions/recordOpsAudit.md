# Function: recordOpsAudit()

```ts
function recordOpsAudit(pool: Pool, entry: OpsAuditEntry): Promise<void>;
```

写入一条运维审计记录。

## Parameters

### pool

`Pool`

连接池；调用方需自行确保数据库可用。

### entry

[`OpsAuditEntry`](../interfaces/OpsAuditEntry.md)

审计条目。

## Returns

`Promise`\<`void`\>

## Throws

数据库错误向上抛出；调用方应把「审计写入失败」视为命令失败。
