# Variable: TagListResponse

```ts
const TagListResponse: ZodObject<{
  items: ZodArray<ZodObject<{
     color: ZodNullable<ZodString>;
     id: ZodString;
     itemCount: ZodNumber;
     name: ZodString;
     sortOrder: ZodNumber;
  }, $strip>>;
}, $strip>;
```

标签目录响应（按 sortOrder、名称排序）。
