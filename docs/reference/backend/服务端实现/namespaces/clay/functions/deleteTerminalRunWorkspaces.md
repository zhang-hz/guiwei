# Function: deleteTerminalRunWorkspaces()

```ts
function deleteTerminalRunWorkspaces(tx: SqlExecutor, limit: number): Promise<number>;
```

分批删除终态 Run 的工作区（终态残留收敛；G-02）。

## Parameters

### tx

[`SqlExecutor`](../../../../interfaces/SqlExecutor.md)

事务执行器。

### limit

`number`

单批上限。

## Returns

`Promise`\<`number`\>

实际删除行数。

## Remarks

正常路径由 Run 终态清理端口在同事务删除；本函数是启动恢复与 `ops.cleanup`
的幂等安全网，用于收敛历史版本或端口未接线时遗留的工作区行。
