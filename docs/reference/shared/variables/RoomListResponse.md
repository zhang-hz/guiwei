# Variable: RoomListResponse

```ts
const RoomListResponse: ZodObject<{
  items: ZodArray<ZodObject<{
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
  }, $strict>>;
}, $strip>;
```

房间列表响应（按 `sortOrder` 排序）。
