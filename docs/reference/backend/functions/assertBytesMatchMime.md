# Function: assertBytesMatchMime()

```ts
function assertBytesMatchMime(declaredMime: string, bytes: Uint8Array): void;
```

校验字节内容与声明 MIME 一致。

## Parameters

### declaredMime

`string`

客户端声明 MIME。

### bytes

`Uint8Array`

文件头字节。

## Returns

`void`

## Throws

import('./errors.js').MediaError HEIC/HEIF → 415（明确提示转码）；
  未知格式或与声明不一致 → 415 `UNSUPPORTED_FORMAT`。
