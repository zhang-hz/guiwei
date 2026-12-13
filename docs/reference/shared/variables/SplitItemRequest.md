# Variable: SplitItemRequest

```ts
const SplitItemRequest: ZodObject<{
  splitCount: ZodNumber;
}, $strict>;
```

集合拆分请求（幂等键必填；库存型物品不可拆分）。
