# Function: selectNegativeCache()

```ts
function selectNegativeCache(
   executor: SqlExecutor, 
   barcode: string, 
   source: string
): Promise<NegativeCacheRow | null>;
```

读取未收录负缓存（是否过期由调用方按时钟判断）。

## Parameters

### executor

[`SqlExecutor`](../interfaces/SqlExecutor.md)

系统事务执行器。

### barcode

`string`

条码。

### source

`string`

负缓存来源（固定 `showapi`）。

## Returns

`Promise`\<[`NegativeCacheRow`](../interfaces/NegativeCacheRow.md) \| `null`\>

缓存行或 null。
