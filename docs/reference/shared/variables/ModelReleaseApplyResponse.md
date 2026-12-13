# Variable: ModelReleaseApplyResponse

```ts
const ModelReleaseApplyResponse: ZodObject<{
  applied: ZodBoolean;
  manifestDigest: ZodString;
}, $strict>;
```

发行物导入 apply 响应；`applied=false` 表示目标状态已与发行物一致（no-op）。
