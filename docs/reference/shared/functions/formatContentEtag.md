# Function: formatContentEtag()

```ts
function formatContentEtag(sha256Hex: string): `W/"${string}"`;
```

生成内容寻址资产的 ETag（`W/"<sha256 前 16 位>"`）。

## Parameters

### sha256Hex

`string`

64 位小写十六进制内容哈希（服务端计算）。

## Returns

`` `W/"${string}"` ``

可直接写入 `ETag` 响应头的弱 ETag。
