# Variable: CategoryListResponse

```ts
const CategoryListResponse: ZodObject<{
  items: ZodArray<ZodObject<{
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
  }, $strip>>;
}, $strip>;
```

分类目录响应（系统分类在前，同级按 sortOrder、名称排序）。
