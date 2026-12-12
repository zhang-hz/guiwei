# Variable: ModelTargetSpec

```ts
const ModelTargetSpec: ZodObject<{
  color: ZodOptional<ZodString>;
  description: ZodOptional<ZodString>;
  dimsCm: ZodOptional<ZodArray<ZodNumber>>;
  instruction: ZodOptional<ZodString>;
  mode: ZodEnum<{
     create: "create";
     instruction: "instruction";
  }>;
  referenceFileIds: ZodOptional<ZodArray<ZodUUID>>;
  seed: ZodOptional<ZodNumber>;
  shapeHints: ZodOptional<ZodArray<ZodString>>;
}, $strict>;
```

生产规格 schema（strict：拼写错误的字段直接 422，不静默丢弃）。
