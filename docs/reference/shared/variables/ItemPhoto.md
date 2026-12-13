# Variable: ItemPhoto

```ts
const ItemPhoto: ZodObject<{
  fileId: ZodString;
  height: ZodNullable<ZodNumber>;
  id: ZodString;
  isPrimary: ZodBoolean;
  sortOrder: ZodNumber;
  thumbUrl: ZodString;
  url: ZodString;
  width: ZodNullable<ZodNumber>;
}, $strip>;
```

物品照片（含内容寻址 URL；`sortOrder=0` 为主图）。
