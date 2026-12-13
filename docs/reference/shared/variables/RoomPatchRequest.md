# Variable: RoomPatchRequest

```ts
const RoomPatchRequest: ZodObject<{
  color: ZodOptional<ZodOptional<ZodNullable<ZodString>>>;
  coverFileId: ZodOptional<ZodOptional<ZodNullable<ZodString>>>;
  icon: ZodOptional<ZodOptional<ZodNullable<ZodString>>>;
  name: ZodOptional<ZodString>;
  note: ZodOptional<ZodOptional<ZodNullable<ZodString>>>;
  sortOrder: ZodOptional<ZodOptional<ZodNumber>>;
}, $strict>;
```

PATCH 房间请求（`If-Match` 必填；字段同写入请求但全部可选）。
