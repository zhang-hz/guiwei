# Variable: PatchCategoryRequest

```ts
const PatchCategoryRequest: ZodObject<{
  color: ZodOptional<ZodNullable<ZodString>>;
  icon: ZodOptional<ZodNullable<ZodString>>;
  name: ZodOptional<ZodString>;
  parentId: ZodOptional<ZodNullable<ZodString>>;
  sortOrder: ZodOptional<ZodNumber>;
}, $strict>;
```

更新分类请求（只允许家庭分类；系统分类返回 403）。
