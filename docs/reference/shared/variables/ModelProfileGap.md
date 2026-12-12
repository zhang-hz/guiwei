# Variable: ModelProfileGap

```ts
const ModelProfileGap: ZodObject<{
  detail: ZodString;
  fromDigest: ZodOptional<ZodString>;
  itemId: ZodOptional<ZodUUID>;
  kind: ZodEnum<{
     asset_missing: "asset_missing";
     binding_without_mapping: "binding_without_mapping";
     not_approved: "not_approved";
     uncompilable: "uncompilable";
  }>;
  modelId: ZodOptional<ZodUUID>;
}, $strict>;
```

preflight 缺口项；任一缺口阻塞 cutover。
