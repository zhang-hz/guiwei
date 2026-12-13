# Function: lockRun()

```ts
function lockRun(executor: ModelLibrarySqlExecutor, runId: string): Promise<ModelRunRow | null>;
```

锁定 run 行。

## Parameters

### executor

[`ModelLibrarySqlExecutor`](../interfaces/ModelLibrarySqlExecutor.md)

事务执行器。

### runId

`string`

run id。

## Returns

`Promise`\<[`ModelRunRow`](../interfaces/ModelRunRow.md) \| `null`\>

run 行；不存在返回 null。
