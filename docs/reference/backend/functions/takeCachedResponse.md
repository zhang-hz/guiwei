# Function: takeCachedResponse()

```ts
function takeCachedResponse(
   executor: SqlExecutor, 
   familyId: string, 
   capability: 
  | "model.review"
  | "add_item"
  | "complete_item"
  | "storage_advice"
  | "find.parse"
  | "find.answer"
  | "web.search"
  | "model.author"
  | "system.memory", 
   cacheKey: string
): Promise<unknown>;
```

读取缓存响应；命中时 `hit_count+1` 后再返回。

## Parameters

### executor

[`SqlExecutor`](../interfaces/SqlExecutor.md)

### familyId

`string`

### capability

  \| `"model.review"`
  \| `"add_item"`
  \| `"complete_item"`
  \| `"storage_advice"`
  \| `"find.parse"`
  \| `"find.answer"`
  \| `"web.search"`
  \| `"model.author"`
  \| `"system.memory"`

### cacheKey

`string`

## Returns

`Promise`\<`unknown`\>
