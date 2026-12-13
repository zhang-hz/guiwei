# Variable: CategoryDTO

```ts
const CategoryDTO: ZodObject<{
  color: ZodNullable<ZodString>;
  depth: ZodNumber;
  icon: ZodNullable<ZodString>;
  id: ZodString;
  isSystem: ZodBoolean;
  itemCount: ZodNumber;
  name: ZodString;
  parentId: ZodNullable<ZodString>;
  path: ZodString;
  sortOrder: ZodNumber;
}, $strip>;
```

分类目录条目（系统与家庭分类共用 DTO）。
