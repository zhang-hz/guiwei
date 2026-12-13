# Variable: CreateModelRequest

```ts
const CreateModelRequest: ZodObject<{
  category: ZodOptional<ZodNullable<ZodString>>;
  coverAssetDigest: ZodOptional<ZodNullable<ZodString>>;
  description: ZodOptional<ZodNullable<ZodString>>;
  name: ZodString;
  scope: ZodEnum<{
     family: "family";
     system: "system";
  }>;
  tags: ZodOptional<ZodArray<ZodString>>;
}, $strict>;
```

模型创建请求；作用域为 family 时 `familyId` 取自会话，请求体不得携带。
