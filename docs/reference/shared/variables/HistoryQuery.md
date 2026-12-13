# Variable: HistoryQuery

```ts
const HistoryQuery: ZodObject<{
  cursor: ZodOptional<ZodString>;
  limit: ZodDefault<ZodCoercedNumber<unknown>>;
}, $strip> = CursorQuery;
```

物品历史查询参数（游标分页）。
