# Function: selectThirdPartyProductBySourceRef()

```ts
function selectThirdPartyProductBySourceRef(executor: SqlExecutor, sourceRef: string): Promise<CatalogProductRow | null>;
```

按来源键读取第三方永久缓存商品（只读；不按家庭过滤）。

## Parameters

### executor

[`SqlExecutor`](../interfaces/SqlExecutor.md)

事务执行器。

### sourceRef

`string`

来源键，固定为 `showapi:<barcode>`。

## Returns

`Promise`\<[`CatalogProductRow`](../interfaces/CatalogProductRow.md) \| `null`\>

第三方缓存行或 null；非 `third_party_cache` 行不会返回。
