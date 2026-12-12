# Variable: InventoryResponse

```ts
const InventoryResponse: ZodObject<{
  inventory: ZodObject<{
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
}, $strip>;
```

库存读取响应。
