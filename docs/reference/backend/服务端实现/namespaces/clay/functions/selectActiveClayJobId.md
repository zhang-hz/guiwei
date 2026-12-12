# Function: selectActiveClayJobId()

```ts
function selectActiveClayJobId(
   executor: SqlExecutor, 
   modelId: string, 
   excludeJobId?: string | null
): Promise<string | null>;
```

查询模型上另一个进行中的 Clay 任务（单写者校验）。

## Parameters

### executor

[`SqlExecutor`](../../../../interfaces/SqlExecutor.md)

事务/池执行器。

### modelId

`string`

目标模型 id。

### excludeJobId?

`string` \| `null` = `null`

正在写入该模型内容的当前任务 id；自身不算并发写者。

## Returns

`Promise`\<`string` \| `null`\>

另一个进行中任务 id；无则 null。
