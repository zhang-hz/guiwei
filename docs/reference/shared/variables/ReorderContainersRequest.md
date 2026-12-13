# Variable: ReorderContainersRequest

```ts
const ReorderContainersRequest: ZodObject<{
  ids: ZodArray<ZodString>;
}, $strict>;
```

整组重排顶层容器请求（ids 必须恰为该格位全部顶层容器，且顺序即目标顺序）。
