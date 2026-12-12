# Variable: HistoryResponse

```ts
const HistoryResponse: ZodObject<{
  hasMore: ZodBoolean;
  items: ZodArray<ZodObject<{
     actor: ZodNullable<ZodObject<{
        displayName: ZodString;
        memberId: ZodString;
     }, $strip>>;
     at: ZodISODateTime;
     data: ZodRecord<ZodString, ZodUnknown>;
     id: ZodString;
     type: ZodEnum<{
        created: "created";
        inventory_changed: "inventory_changed";
        lent: "lent";
        lot_changed: "lot_changed";
        model_changed: "model_changed";
        moved: "moved";
        returned: "returned";
        split: "split";
        status_changed: "status_changed";
     }>;
  }, $strip>>;
  nextCursor: ZodNullable<ZodString>;
}, $strip>;
```

物品历史响应（游标分页）。
