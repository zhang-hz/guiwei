# Function: parseCodeQrPayload()

```ts
function parseCodeQrPayload(raw: string, expectedOrigin: string): CodeQrPayloadParseResult;
```

解析二维码载荷（服务端权威 + 客户端本地预检共用）。

## Parameters

### raw

`string`

扫码原文或手输文本（本函数按 URL 形态解析；手输分支由调用方直接走码解析）。

### expectedOrigin

`string`

期望 origin：客户端传 `location.origin`，服务端传 `PUBLIC_ORIGIN`。

## Returns

[`CodeQrPayloadParseResult`](../type-aliases/CodeQrPayloadParseResult.md)

成功返回 canonical 码串；失败返回稳定错误码。

## Remarks

严格条件：trim 后 ≤512 字节且全可打印；`url.origin` 与 expected 完全相等；
pathname 严格匹配 `^/s/(CODE)$`；无 query/fragment/userinfo；CODE 正则 + 校验位。
不跟随链接、不发起请求、不记录原文。
