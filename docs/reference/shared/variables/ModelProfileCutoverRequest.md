# Variable: ModelProfileCutoverRequest

```ts
const ModelProfileCutoverRequest: ZodObject<{
  planDigest: ZodString;
  revisionMappings: ZodArray<ZodObject<{
     fromDigest: ZodString;
     modelId: ZodUUID;
     toDigest: ZodString;
  }, $strict>>;
  targetProfile: ZodString;
}, $strict>;
```

RuntimeProfile 原子 cutover 请求：必须携带 preflight 返回的摘要与映射。
