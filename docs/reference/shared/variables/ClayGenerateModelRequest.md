# Variable: ClayGenerateModelRequest

```ts
const ClayGenerateModelRequest: ZodObject<{
  authoringMode: ZodDefault<ZodLiteral<"clay">>;
  baseShapeHints: ZodDefault<ZodArray<ZodString>>;
  category: ZodString;
  color: ZodOptional<ZodString>;
  description: ZodOptional<ZodNullable<ZodString>>;
  dimsCm: ZodOptional<ZodTuple<[ZodNumber, ZodNumber, ZodNumber], null>>;
  identityCues: ZodOptional<ZodArray<ZodString>>;
  modelId: ZodOptional<ZodString>;
  name: ZodString;
  referenceFileIds: ZodDefault<ZodArray<ZodString>>;
}, $strict>;
```

生成请求里内容链解释的 Clay 目标字段（旧生成请求的运行面部分，新生成由模型库 target 规格承载）。
