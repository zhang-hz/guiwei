# Function: putCachedResponse()

```ts
function putCachedResponse(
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
   cacheKey: string, 
   requestHash: Buffer, 
   response: unknown, 
   ttlMs: number
): Promise<void>;
```

写入缓存（同键覆盖，重置过期时间；不记录正文到日志）。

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

### requestHash

`Buffer`

### response

`unknown`

### ttlMs

`number`

## Returns

`Promise`\<`void`\>
