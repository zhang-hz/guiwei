# Variable: RoomResponse

```ts
const RoomResponse: ZodObject<{
  room: ZodObject<{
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
}, $strip>;
```

单个房间响应。
