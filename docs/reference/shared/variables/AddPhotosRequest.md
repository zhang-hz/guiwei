# Variable: AddPhotosRequest

```ts
const AddPhotosRequest: ZodObject<{
  fileIds: ZodArray<ZodString>;
}, $strict>;
```

添加照片请求（单次 ≤10，服务端校验含主图总量 ≤10）。
