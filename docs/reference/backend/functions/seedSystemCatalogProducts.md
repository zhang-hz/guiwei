# Function: seedSystemCatalogProducts()

```ts
function seedSystemCatalogProducts(executor: SqlExecutor, products?: readonly SystemCatalogProductSeed[]): Promise<number>;
```

写入系统商品目录（幂等；条码按 `(barcode, product_id)` 去重）。

## Parameters

### executor

[`SqlExecutor`](../interfaces/SqlExecutor.md)

事务/连接执行器。

### products?

readonly [`SystemCatalogProductSeed`](../interfaces/SystemCatalogProductSeed.md)[] = `SYSTEM_CATALOG_PRODUCT_SEEDS`

商品种子（缺省使用内置 24 条）。

## Returns

`Promise`\<`number`\>

新建商品与条码行数。
