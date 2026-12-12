# Function: selectPendingReviewCounts()

```ts
function selectPendingReviewCounts(executor: ModelLibrarySqlExecutor, modelIds: readonly string[]): Promise<ReadonlyMap<string, number>>;
```

批量统计多个模型的待审 revision 数（工作台列表装配用）。

## Parameters

### executor

[`ModelLibrarySqlExecutor`](../interfaces/ModelLibrarySqlExecutor.md)

事务执行器。

### modelIds

readonly `string`[]

模型 id 集合。

## Returns

`Promise`\<`ReadonlyMap`\<`string`, `number`\>\>

模型 id → 待审数（无待审的模型不出现在结果中）。
