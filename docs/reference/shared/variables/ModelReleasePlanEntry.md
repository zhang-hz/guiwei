# Variable: ModelReleasePlanEntry

```ts
const ModelReleasePlanEntry: ZodObject<{
  bindings: ZodOptional<ZodNumber>;
  currentRevisionDigest: ZodNullable<ZodString>;
  id: ZodUUID;
  name: ZodString;
}, $strict>;
```

发行物导入计划中的模型条目。
