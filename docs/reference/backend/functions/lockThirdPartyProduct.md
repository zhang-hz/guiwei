# Function: lockThirdPartyProduct()

```ts
function lockThirdPartyProduct(executor: SqlExecutor, productId: string): Promise<CatalogProductRow | null>;
```

锁定第三方缓存商品行（`FOR UPDATE`；先锁行再读聚合条码，避免 GROUP BY 与 FOR UPDATE 冲突）。

## Parameters

### executor

[`SqlExecutor`](../interfaces/SqlExecutor.md)

系统事务执行器。

### productId

`string`

商品 id。

## Returns

`Promise`\<[`CatalogProductRow`](../interfaces/CatalogProductRow.md) \| `null`\>

仅 `scope='third_party_cache'` 时返回行；不存在或其它 scope 返回 null。
