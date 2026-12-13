# Function: clearTerminalRunCheckpoints()

```ts
function clearTerminalRunCheckpoints(tx: SqlExecutor, limit: number): Promise<number>;
```

清空一批终态 Run 的检查点正文（终态残留收敛；幂等、分批）。

## Parameters

### tx

[`SqlExecutor`](../interfaces/SqlExecutor.md)

事务执行器。

### limit

`number`

单批上限。

## Returns

`Promise`\<`number`\>

清理行数。
