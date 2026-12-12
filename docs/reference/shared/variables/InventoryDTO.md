# Variable: InventoryDTO

```ts
const InventoryDTO: ZodObject<{
  effectiveThreshold: ZodNumber;
  itemId: ZodString;
  low: ZodBoolean;
  lowThreshold: ZodNullable<ZodNumber>;
  remaining: ZodNumber;
  total: ZodNumber;
  unit: ZodString;
  updatedAt: ZodISODateTime;
  version: ZodNumber;
}, $strip>;
```

库存展示 DTO（`remaining` 唯一可扣减口径）。
