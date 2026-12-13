# Function: selectRenderTaskForUpdate()

```ts
function selectRenderTaskForUpdate(executor: SqlExecutor, taskId: string): Promise<ClayRenderTaskRow | null>;
```

任务行加锁读取（完成/释放/过期结算）。

## Parameters

### executor

[`SqlExecutor`](../../../../interfaces/SqlExecutor.md)

### taskId

`string`

## Returns

`Promise`\<[`ClayRenderTaskRow`](../interfaces/ClayRenderTaskRow.md) \| `null`\>
