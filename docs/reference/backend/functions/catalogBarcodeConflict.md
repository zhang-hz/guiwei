# Function: catalogBarcodeConflict()

```ts
function catalogBarcodeConflict(barcode: string): CatalogDomainError;
```

家庭内条码冲突（同一家庭同一 active 商品仅允许一条该条码）。

## Parameters

### barcode

`string`

## Returns

[`CatalogDomainError`](../classes/CatalogDomainError.md)
