# Function: selectRenderTask()

```ts
function selectRenderTask(executor: SqlExecutor, taskId: string): Promise<ClayRenderTaskRow | null>;
```

读取任务行。

## Parameters

### executor

[`SqlExecutor`](../../../../interfaces/SqlExecutor.md)

### taskId

`string`

## Returns

`Promise`\<[`ClayRenderTaskRow`](../interfaces/ClayRenderTaskRow.md) \| `null`\>
