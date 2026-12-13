# Variable: CategoryResponse

```ts
const CategoryResponse: ZodObject<{
  category: ZodObject<{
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
}, $strip>;
```

分类响应。
