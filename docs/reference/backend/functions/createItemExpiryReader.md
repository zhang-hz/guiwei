# Function: createItemExpiryReader()

```ts
function createItemExpiryReader(options: {
  db: Queryable;
}): ItemExpiryReader;
```

创建物品级到期日读取器（items 表 `expires_at`）。

## Parameters

### options

数据库只读执行器（`uow.pool`）。

#### db

`Queryable`

## Returns

[`ItemExpiryReader`](../interfaces/ItemExpiryReader.md)

批量到期日端口。
