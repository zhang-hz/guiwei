# Variable: ModelOverrides

```ts
const ModelOverrides: ZodObject<{
  params: ZodOptional<ZodRecord<ZodString, ZodUnion<readonly [ZodNumber, ZodString, ZodBoolean]>>>;
  primaryColor: ZodOptional<ZodString>;
  rotationY: ZodOptional<ZodNumber>;
  scale: ZodOptional<ZodNumber>;
}, $strip>;
```

模型覆盖参数（不影响模型文档本身，只影响该物品的渲染）。
