# Function: acquireTransactionAdvisoryLock()

```ts
function acquireTransactionAdvisoryLock(executor: SqlExecutor, lockName: string): Promise<void>;
```

在事务内获取 advisory lock（随事务结束自动释放）。

## Parameters

### executor

[`SqlExecutor`](../interfaces/SqlExecutor.md)

事务执行器（Tx 或连接）。

### lockName

`string`

锁名。

## Returns

`Promise`\<`void`\>
