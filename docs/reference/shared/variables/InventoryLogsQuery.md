# Variable: InventoryLogsQuery

```ts
const InventoryLogsQuery: ZodObject<{
  cursor: ZodOptional<ZodString>;
  limit: ZodDefault<ZodCoercedNumber<unknown>>;
}, $strip> = CursorQuery;
```

库存流水查询参数（游标分页）。
