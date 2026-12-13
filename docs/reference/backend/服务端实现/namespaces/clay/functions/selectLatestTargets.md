# Function: selectLatestTargets()

```ts
function selectLatestTargets(executor: ModelLibrarySqlExecutor, modelIds: readonly string[]): Promise<ReadonlyMap<string, ModelTargetRow>>;
```

读取模型最近 target 行（工作台列表派生）。

## Parameters

### executor

[`ModelLibrarySqlExecutor`](../interfaces/ModelLibrarySqlExecutor.md)

事务执行器。

### modelIds

readonly `string`[]

模型 id 集合。

## Returns

`Promise`\<`ReadonlyMap`\<`string`, [`ModelTargetRow`](../interfaces/ModelTargetRow.md)\>\>

模型 id → 最近 target 行。
