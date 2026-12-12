# Variable: PairInspectRequest

```ts
const PairInspectRequest: ZodObject<{
  qrSecret: ZodString;
  userCode: ZodString;
}, $strict>;
```

手机校验二维码：请求体（secret 来自 URL fragment，不进 query/log）。
