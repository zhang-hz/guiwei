# Function: getActiveBorrow()

```ts
function getActiveBorrow(
   db: Queryable, 
   familyId: string, 
   itemId: string
): Promise<ActiveBorrowRow | null>;
```

读取物品当前未归还的借出记录（同一物品最多一条，由部分唯一索引保证）。

## Parameters

### db

`Queryable`

查询执行器。

### familyId

`string`

家庭作用域。

### itemId

`string`

物品 id。

## Returns

`Promise`\<[`ActiveBorrowRow`](../interfaces/ActiveBorrowRow.md) \| `null`\>

借出状态行；未借出返回 null。
