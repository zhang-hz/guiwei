# Function: selectIndexedRows()

```ts
function selectIndexedRows(
   executor: SqlExecutor, 
   familyId: string, 
   q: string, 
   window: number
): Promise<readonly IndexedSearchRow[]>;
```

查询候选索引行（按相关度降序；含过滤后的分页前窗口）。

## Parameters

### executor

[`SqlExecutor`](../interfaces/SqlExecutor.md)

事务执行器。

### familyId

`string`

家庭作用域。

### q

`string`

关键词。

### window

`number`

候选窗口大小（含游标偏移）。

## Returns

`Promise`\<readonly [`IndexedSearchRow`](../interfaces/IndexedSearchRow.md)[]\>

索引行（截断到 window）。
