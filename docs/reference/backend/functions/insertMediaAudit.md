# Function: insertMediaAudit()

```ts
function insertMediaAudit(executor: SqlExecutor, input: MediaAuditInput): Promise<void>;
```

写入业务审计（只追加表；与业务写同事务）。

## Parameters

### executor

[`SqlExecutor`](../interfaces/SqlExecutor.md)

### input

`MediaAuditInput`

## Returns

`Promise`\<`void`\>
