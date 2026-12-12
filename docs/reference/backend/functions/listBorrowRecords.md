# Function: listBorrowRecords()

```ts
function listBorrowRecords(
   db: Queryable, 
   familyId: string, 
   status: BorrowListStatus, 
   cursor: 
  | {
  id: string;
  outAt: string;
}
  | null, 
   limit: number
): Promise<BorrowListRow[]>;
```

查询家庭借还记录（keyset 游标：`out_at` + `id` 倒序）。

## Parameters

### db

`Queryable`

查询执行器。

### familyId

`string`

家庭作用域。

### status

[`BorrowListStatus`](../type-aliases/BorrowListStatus.md)

状态筛选。

### cursor

  \| \{
  `id`: `string`;
  `outAt`: `string`;
\}
  \| `null`

上一页游标（out_at 的数据库微秒文本与 id）；首页为 null。

### limit

`number`

每页条数（调用方加 1 判断 hasMore）。

## Returns

`Promise`\<[`BorrowListRow`](../interfaces/BorrowListRow.md)[]\>

借还记录行。
