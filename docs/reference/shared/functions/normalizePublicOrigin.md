# Function: normalizePublicOrigin()

```ts
function normalizePublicOrigin(value: string): 
  | NormalizedPublicOrigin
  | null;
```

解析部署 origin（服务端 `PUBLIC_ORIGIN` 与客户端 `location.origin` 共用口径）。

## Parameters

### value

`string`

配置或运行时 origin，例如 `https://abcde.example.invalid`。

## Returns

  \| [`NormalizedPublicOrigin`](../interfaces/NormalizedPublicOrigin.md)
  \| `null`

规范化 origin；非法时返回 `null`。

## Remarks

只接受 `http:`/`https:`、无路径（或仅根路径 `/`）、无 query/fragment/userinfo；
生产必须 `https:` 由部署预检断言，本函数不区分环境。
