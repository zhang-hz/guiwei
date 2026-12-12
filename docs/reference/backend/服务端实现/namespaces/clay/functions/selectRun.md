# Function: selectRun()

```ts
function selectRun(executor: ModelLibrarySqlExecutor, runId: string): Promise<ModelRunRow | null>;
```

按 run id 读取 run（不加锁）。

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
