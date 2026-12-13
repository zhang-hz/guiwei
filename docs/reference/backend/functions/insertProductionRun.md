# Function: insertProductionRun()

```ts
function insertProductionRun(tx: SqlExecutor, input: CreateProductionRunInput): Promise<RunRow>;
```

插入生产 Run（与 job 同事务）。

## Parameters

### tx

[`SqlExecutor`](../interfaces/SqlExecutor.md)

系统作用域事务。

### input

[`CreateProductionRunInput`](../interfaces/CreateProductionRunInput.md)

生产 Run 参数。

## Returns

`Promise`\<[`RunRow`](../interfaces/RunRow.md)\>

新 Run 行；状态为 queued。
