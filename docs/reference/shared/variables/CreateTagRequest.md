# Variable: CreateTagRequest

```ts
const CreateTagRequest: ZodObject<{
  color: ZodOptional<ZodNullable<ZodString>>;
  name: ZodString;
  sortOrder: ZodOptional<ZodNumber>;
}, $strict>;
```

创建标签请求（幂等键必填）。
