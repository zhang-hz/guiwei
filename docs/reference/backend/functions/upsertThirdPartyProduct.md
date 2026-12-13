# Function: upsertThirdPartyProduct()

```ts
function upsertThirdPartyProduct(executor: SqlExecutor, fields: ThirdPartyProductFields): Promise<string>;
```

按 `source_ref` 写入或整条覆盖第三方永久正缓存，并替换该商品的条码映射。

## Parameters

### executor

[`SqlExecutor`](../interfaces/SqlExecutor.md)

系统事务执行器（第三方缓存 `family_id IS NULL`）。

### fields

[`ThirdPartyProductFields`](../interfaces/ThirdPartyProductFields.md)

已完成 provider 归一的商品字段与内部源图信息。

## Returns

`Promise`\<`string`\>

商品 id（首次插入或命中部分唯一索引后更新同一行）。

## Remarks

冲突目标 `(source_ref) WHERE scope='third_party_cache' AND source_ref IS NOT NULL`
必须与迁移 `0040` 的部分唯一索引一致；更新推进 `version` 供管理台 If-Match 使用。
