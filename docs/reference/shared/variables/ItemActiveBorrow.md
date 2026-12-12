# Variable: ItemActiveBorrow

```ts
const ItemActiveBorrow: ZodObject<{
  borrowerMemberId: ZodNullable<ZodString>;
  borrowerName: ZodString;
  dueAt: ZodNullable<ZodISODateTime>;
  id: ZodString;
  outAt: ZodISODateTime;
  overdue: ZodBoolean;
  quantity: ZodNumber;
}, $strip>;
```

物品当前借出状态（详情投影；只读派生）。

端点引用：`GET /items/:id` 的 `ItemDTO.activeBorrow`。
语义：`item.status='lent'` 时返回该物品唯一未归还的 `borrow_records`；否则为 null。
`overdue` 由服务端按当前时间与 `dueAt` 派生，客户端不自行计算，避免时区口径分叉。
