# Function: countGlobalActiveRuns()

```ts
function countGlobalActiveRuns(executor: ModelLibrarySqlExecutor): Promise<number>;
```

统计全局活跃 run 数（健康视图）。

## Parameters

### executor

[`ModelLibrarySqlExecutor`](../interfaces/ModelLibrarySqlExecutor.md)

事务执行器。

## Returns

`Promise`\<`number`\>

活跃 run 数。
