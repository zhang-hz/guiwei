# Variable: UpdateModelMetadataRequest

```ts
const UpdateModelMetadataRequest: ZodObject<{
  category: ZodOptional<ZodNullable<ZodString>>;
  coverAssetDigest: ZodOptional<ZodNullable<ZodString>>;
  description: ZodOptional<ZodNullable<ZodString>>;
  name: ZodOptional<ZodString>;
  tags: ZodOptional<ZodArray<ZodString>>;
}, $strict>;
```

元数据更新请求（至少一项）；公开元数据修改立即生效。
