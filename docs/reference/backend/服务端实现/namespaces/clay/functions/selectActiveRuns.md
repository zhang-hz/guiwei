# Function: selectActiveRuns()

```ts
function selectActiveRuns(executor: ModelLibrarySqlExecutor, modelIds: readonly string[]): Promise<ReadonlyMap<string, ModelRunRow>>;
```

读取模型当前活跃 run（`queued`/`running`；工作台派生）。

## Parameters

### executor

[`ModelLibrarySqlExecutor`](../interfaces/ModelLibrarySqlExecutor.md)

事务执行器。

### modelIds

readonly `string`[]

模型 id 集合。

## Returns

`Promise`\<`ReadonlyMap`\<`string`, [`ModelRunRow`](../interfaces/ModelRunRow.md)\>\>

模型 id → 活跃 run 行。
