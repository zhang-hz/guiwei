# Variable: ItemHistoryEventType

```ts
const ItemHistoryEventType: ZodEnum<{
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
```

物品历史事件类型（投影来源：item_events + item_moves + stock_logs + borrow_records）。
