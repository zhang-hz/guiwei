# Function: countActiveRuns()

```ts
function countActiveRuns(executor: ModelLibrarySqlExecutor, modelId: string): Promise<number>;
```

统计模型活跃 run 数（删除守卫/详情摘要）。

## Parameters

### executor

[`ModelLibrarySqlExecutor`](../interfaces/ModelLibrarySqlExecutor.md)

事务执行器。

### modelId

`string`

模型 id。

## Returns

`Promise`\<`number`\>

活跃 run 数。
