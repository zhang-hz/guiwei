# Variable: RoomWriteRequest

```ts
const RoomWriteRequest: ZodObject<{
  color: ZodOptional<ZodNullable<ZodString>>;
  coverFileId: ZodOptional<ZodNullable<ZodString>>;
  icon: ZodOptional<ZodNullable<ZodString>>;
  name: ZodString;
  note: ZodOptional<ZodNullable<ZodString>>;
  sortOrder: ZodOptional<ZodNumber>;
}, $strict>;
```

创建/整体写入房间请求。
