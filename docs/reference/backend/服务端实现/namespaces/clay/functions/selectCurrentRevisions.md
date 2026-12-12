# Function: selectCurrentRevisions()

```ts
function selectCurrentRevisions(executor: ModelLibrarySqlExecutor, models: readonly ModelRow[]): Promise<ReadonlyMap<string, ModelRevisionRow>>;
```

批量读取多个模型当前发布 revision（工作台/详情列表装配用）。

## Parameters

### executor

[`ModelLibrarySqlExecutor`](../interfaces/ModelLibrarySqlExecutor.md)

事务执行器。

### models

readonly [`ModelRow`](../interfaces/ModelRow.md)[]

模型行集合（只读取有当前指针的模型）。

## Returns

`Promise`\<`ReadonlyMap`\<`string`, [`ModelRevisionRow`](../interfaces/ModelRevisionRow.md)\>\>

模型 id → 当前 revision 行（无当前指针的模型不出现在结果中）。
