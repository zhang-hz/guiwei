# Variable: ItemDeleteResponse

```ts
const ItemDeleteResponse: ZodObject<{
  deletedAt: ZodISODateTime;
  ok: ZodLiteral<true>;
  version: ZodNumber;
}, $strip>;
```

软删物品响应（ADR-155 ⑤）：软删递增 version 并在响应中返回，前端/测试据此断言。

端点引用：DELETE /items/:id。
