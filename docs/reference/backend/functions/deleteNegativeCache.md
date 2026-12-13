# Function: deleteNegativeCache()

```ts
function deleteNegativeCache(
   executor: SqlExecutor, 
   barcodes: readonly string[], 
   source: string
): Promise<void>;
```

删除指定条码的未收录负缓存（正缓存写入或第三方缓存删除后清理）。

## Parameters

### executor

[`SqlExecutor`](../interfaces/SqlExecutor.md)

事务执行器。

### barcodes

readonly `string`[]

条码列表；空数组为 no-op。

### source

`string`

负缓存来源（固定 `showapi`）。

## Returns

`Promise`\<`void`\>
