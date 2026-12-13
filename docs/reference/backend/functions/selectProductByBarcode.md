# Function: selectProductByBarcode()

```ts
function selectProductByBarcode(
   executor: SqlExecutor, 
   barcode: string, 
   familyId: string
): Promise<CatalogProductRow | null>;
```

按条码解析商品（家庭商品 → 系统商品 → 第三方永久缓存；只返回 active）。

## Parameters

### executor

[`SqlExecutor`](../interfaces/SqlExecutor.md)

事务执行器。

### barcode

`string`

条码。

### familyId

`string`

当前家庭（家庭商品作用域）。

## Returns

`Promise`\<[`CatalogProductRow`](../interfaces/CatalogProductRow.md) \| `null`\>

命中行或 null。
