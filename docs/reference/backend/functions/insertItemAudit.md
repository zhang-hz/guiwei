# Function: insertItemAudit()

```ts
function insertItemAudit(executor: SqlExecutor, input: ItemAuditInput): Promise<void>;
```

写入一条成功审计（只追加）。

## Parameters

### executor

[`SqlExecutor`](../interfaces/SqlExecutor.md)

事务执行器（必须已处于家庭作用域）。

### input

[`ItemAuditInput`](../interfaces/ItemAuditInput.md)

审计内容。

## Returns

`Promise`\<`void`\>

无返回值；数据库错误向上抛出，由调用方事务回滚。
