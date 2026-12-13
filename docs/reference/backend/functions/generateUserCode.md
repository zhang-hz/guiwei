# Function: generateUserCode()

```ts
function generateUserCode(): string;
```

生成 8 位 Base32 用户码，形如 `ABCD-EFGH`。

用户码只用于 PC/手机两端人工比对与手机手动输入，不是 bearer token；
安全边界由 5 分钟 TTL、限流和手机 UV step-up 提供。

## Returns

`string`
