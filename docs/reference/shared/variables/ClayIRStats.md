# Variable: ClayIRStats

```ts
const ClayIRStats: ZodObject<{
  irBytes: ZodOptional<ZodNumber>;
  nodes: ZodNumber;
  parts: ZodNumber;
  sourceBytes: ZodOptional<ZodNumber>;
  triangles: ZodNumber;
}, $strict>;
```

IR 结构统计（编译产物；同时用于列表摘要与审计）。
