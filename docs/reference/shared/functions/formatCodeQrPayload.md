# Function: formatCodeQrPayload()

```ts
function formatCodeQrPayload(origin: string, code: string): string;
```

组装二维码载荷（`url-v1`）。

## Parameters

### origin

`string`

部署 PUBLIC_ORIGIN（可带尾斜杠；内部规范化）。

### code

`string`

canonical 码串；调用方须先通过 [parseLabelCode](parseLabelCode.md)。

## Returns

`string`

`https://{origin}/s/{CODE}`。

## Throws

RangeError origin 非法或码串非法（编程错误，不应出现在合法请求路径）。
