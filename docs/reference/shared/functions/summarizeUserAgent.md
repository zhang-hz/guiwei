# Function: summarizeUserAgent()

```ts
function summarizeUserAgent(userAgent: string | null | undefined): string;
```

从 User-Agent 提取「浏览器 · 系统」摘要。

## Parameters

### userAgent

`string` \| `null` \| `undefined`

原始 User-Agent（可为空）。

## Returns

`string`

形如 `Chrome · Windows` 的摘要；缺失/空串返回 [UNKNOWN\_DEVICE\_SUMMARY](../variables/UNKNOWN_DEVICE_SUMMARY.md)。
