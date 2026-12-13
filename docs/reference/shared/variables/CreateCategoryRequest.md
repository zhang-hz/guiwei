# Variable: CreateCategoryRequest

```ts
const CreateCategoryRequest: ZodObject<{
  color: ZodOptional<ZodNullable<ZodString>>;
  icon: ZodOptional<ZodNullable<ZodString>>;
  name: ZodString;
  parentId: ZodOptional<ZodNullable<ZodString>>;
  sortOrder: ZodOptional<ZodNumber>;
}, $strict>;
```

创建家庭分类请求（幂等键必填）。
