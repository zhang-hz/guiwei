# Variable: CompleteItemRequest

```ts
const CompleteItemRequest: ZodObject<{
  fields: ZodArray<ZodEnum<{
     category: "category";
     color: "color";
     material: "material";
     packaging: "packaging";
     specs: "specs";
     tags: "tags";
  }>>;
  itemId: ZodString;
}, $strict>;
```

AI 补全请求（P1 边界）。
