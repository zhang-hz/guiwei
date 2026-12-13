# Variable: ModelProfileCutoverResponse

```ts
const ModelProfileCutoverResponse: ZodObject<{
  activeProfile: ZodString;
  applied: ZodBoolean;
  migratedBindings: ZodNumber;
}, $strict>;
```

RuntimeProfile cutover 响应；`applied=false` 表示目标值等于当前值（no-op）。
