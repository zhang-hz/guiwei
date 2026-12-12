# Variable: ModelReleaseMetadata

```ts
const ModelReleaseMetadata: ZodObject<{
  category: ZodNullable<ZodString>;
  coverAssetDigest: ZodNullable<ZodString>;
  description: ZodNullable<ZodString>;
  name: ZodString;
  tags: ZodArray<ZodString>;
}, $strict>;
```

发行物中的公开元数据（不含创建者/家庭/草稿/工作台字段）。
