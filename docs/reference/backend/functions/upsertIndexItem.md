# Function: upsertIndexItem()

```ts
function upsertIndexItem(
   executor: SqlExecutor, 
   familyId: string, 
   projection: SearchIndexProjection
): Promise<void>;
```

写入/更新索引项（幂等：同 itemVersion 覆盖；旧版本事件不回退新索引）。

## Parameters

### executor

[`SqlExecutor`](../interfaces/SqlExecutor.md)

### familyId

`string`

### projection

[`SearchIndexProjection`](../interfaces/SearchIndexProjection.md)

## Returns

`Promise`\<`void`\>

是否写入（版本更旧时返回 false）。
