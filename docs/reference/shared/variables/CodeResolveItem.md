# Variable: CodeResolveItem

```ts
const CodeResolveItem: ZodObject<{
  categoryPath: ZodNullable<ZodString>;
  id: ZodUUID;
  name: ZodString;
  photoFileId: ZodNullable<ZodUUID>;
  quantity: ZodNumber;
  status: ZodString;
  unit: ZodString;
}, $strip>;
```

扫码命中（物品）时的实体摘要。
