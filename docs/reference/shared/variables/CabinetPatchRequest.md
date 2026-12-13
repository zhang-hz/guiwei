# Variable: CabinetPatchRequest

```ts
const CabinetPatchRequest: ZodObject<{
  coverFileId: ZodOptional<ZodNullable<ZodString>>;
  name: ZodOptional<ZodString>;
  note: ZodOptional<ZodNullable<ZodString>>;
  roomId: ZodOptional<ZodString>;
  sortOrder: ZodOptional<ZodNumber>;
  template: ZodOptional<ZodEnum<{
     bookshelf: "bookshelf";
     custom: "custom";
     drawer_unit: "drawer_unit";
     shoe_rack: "shoe_rack";
     wall_cabinet: "wall_cabinet";
     wardrobe: "wardrobe";
  }>>;
}, $strict>;
```

PATCH 柜体请求（`If-Match` 必填；不含结构字段，结构走 validate/apply）。
