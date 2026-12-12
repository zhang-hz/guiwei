# Function: listProducts()

```ts
function listProducts(
   executor: SqlExecutor, 
   familyId: string, 
   query: CatalogListQuery, 
   window: number
): Promise<readonly CatalogProductRow[]>;
```

列表查询（系统商品始终可见 + 家庭商品仅本家庭；scope 显式过滤时只返回该 scope）。

## Parameters

### executor

[`SqlExecutor`](../interfaces/SqlExecutor.md)

### familyId

`string`

### query

[`CatalogListQuery`](../interfaces/CatalogListQuery.md)

### window

`number`

## Returns

`Promise`\<readonly [`CatalogProductRow`](../interfaces/CatalogProductRow.md)[]\>

当前窗口行（调用方截断 limit）与窗口前总数（用于 hasMore 近似）。
