# Variable: ItemHistoryEvent

```ts
const ItemHistoryEvent: ZodObject<{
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
}, $strip>;
```

物品历史事件（只读投影；保留期随物品生命周期 ≥1 年）。
