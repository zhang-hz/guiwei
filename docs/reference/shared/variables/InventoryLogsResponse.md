# Variable: InventoryLogsResponse

```ts
const InventoryLogsResponse: ZodObject<{
  hasMore: ZodBoolean;
  items: ZodArray<ZodObject<{
     action: ZodEnum<{
        adjust: "adjust";
        in: "in";
        out: "out";
     }>;
     amount: ZodNumber;
     at: ZodISODateTime;
     byMember: ZodNullable<ZodObject<{
        displayName: ZodString;
        id: ZodString;
     }, $strip>>;
     id: ZodString;
     note: ZodNullable<ZodString>;
     requestId: ZodString;
  }, $strip>>;
  nextCursor: ZodNullable<ZodString>;
}, $strip>;
```

库存流水列表响应（游标分页）。
