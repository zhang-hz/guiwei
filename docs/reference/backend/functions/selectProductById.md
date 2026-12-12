# Function: selectProductById()

```ts
function selectProductById(executor: SqlExecutor, productId: string): Promise<CatalogProductRow | null>;
```

按 id 读取商品（含条码；不按家庭过滤，调用方负责作用域断言）。

## Parameters

### executor

[`SqlExecutor`](../interfaces/SqlExecutor.md)

### productId

`string`

## Returns

`Promise`\<[`CatalogProductRow`](../interfaces/CatalogProductRow.md) \| `null`\>
