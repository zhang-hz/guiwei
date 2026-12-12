# Variable: StockLog

```ts
const StockLog: ZodObject<{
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
}, $strip>;
```

库存流水（只追加；跨批次多条共享同一 `requestId`）。
