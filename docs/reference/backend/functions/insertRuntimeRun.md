# Function: insertRuntimeRun()

```ts
function insertRuntimeRun(tx: SqlExecutor, input: CreateRuntimeRunInput): Promise<RunRow>;
```

插入运行时 Run 摘要（API 调用 AI 时）。

## Parameters

### tx

[`SqlExecutor`](../interfaces/SqlExecutor.md)

系统作用域事务。

### input

[`CreateRuntimeRunInput`](../interfaces/CreateRuntimeRunInput.md)

运行时 Run 参数。

## Returns

`Promise`\<[`RunRow`](../interfaces/RunRow.md)\>

新 Run 行；状态为 running。
