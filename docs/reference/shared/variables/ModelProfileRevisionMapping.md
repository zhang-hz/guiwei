# Variable: ModelProfileRevisionMapping

```ts
const ModelProfileRevisionMapping: ZodObject<{
  fromDigest: ZodString;
  modelId: ZodUUID;
  toDigest: ZodString;
}, $strict>;
```

revision 的 profile 迁移映射：同一模型同一原 revision 恒映射到同一目标 revision。
