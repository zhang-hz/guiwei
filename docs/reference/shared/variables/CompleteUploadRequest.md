# Variable: CompleteUploadRequest

```ts
const CompleteUploadRequest: ZodObject<{
  sha256: ZodString;
}, $strict>;
```

完成上传请求（幂等键必填；校验声明与实际哈希一致后落库）。
