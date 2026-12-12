# Function: selectSuggestions()

```ts
function selectSuggestions(
   executor: SqlExecutor, 
   familyId: string, 
   q: string, 
   limit?: number
): Promise<readonly SearchSuggestion[]>;
```

建议词：物品名称（type=item）与分类路径（type=category）匹配，去重后按相关度/名称排序。

## Parameters

### executor

[`SqlExecutor`](../interfaces/SqlExecutor.md)

事务执行器。

### familyId

`string`

家庭作用域。

### q

`string`

输入前缀（空串返回空数组；最近搜索表尚未建）。

### limit?

`number` = `5`

条数（1–10）。

## Returns

`Promise`\<readonly `SearchSuggestion`[]\>

建议对象数组（共享 `SuggestResponse` 形状）。
