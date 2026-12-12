# Function: toModelAssetDigest()

```ts
function toModelAssetDigest(sha256Hex: string): string;
```

由 64 位小写十六进制摘要构造内容寻址摘要。

## Parameters

### sha256Hex

`string`

sha256 十六进制（64 位小写）。

## Returns

`string`

`sha256:<hex>`。

## Throws

import('./errors.js').ModelLibraryError 格式非法时 422。
