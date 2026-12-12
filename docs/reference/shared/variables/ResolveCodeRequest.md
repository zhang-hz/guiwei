# Variable: ResolveCodeRequest

```ts
const ResolveCodeRequest: ZodUnion<readonly [ZodObject<{
  raw: ZodString;
}, $strict>, ZodObject<{
  code: ZodString;
}, $strict>]>;
```

扫码解析请求：扫码原文（URL）或手输码串二选一。

## Remarks

`raw` 最多 512 字节；`code` 为只读手输分支（20/分独立限流），不涉及 URL/origin。
