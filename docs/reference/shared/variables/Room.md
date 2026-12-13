# Variable: Room

```ts
const Room: ZodObject<{
  color: ZodOptional<ZodNullable<ZodString>>;
  coverFileId: ZodOptional<ZodNullable<ZodString>>;
  createdAt: ZodISODateTime;
  icon: ZodOptional<ZodNullable<ZodString>>;
  id: ZodString;
  name: ZodString;
  note: ZodOptional<ZodNullable<ZodString>>;
  sortOrder: ZodOptional<ZodOptional<ZodNumber>>;
  updatedAt: ZodISODateTime;
  version: ZodNumber;
}, $strict>;
```

房间 DTO（`sortOrder` 在响应中可缺省，其余写入字段按请求形状返回）。
