# Function: detectBarcodeFormat()

```ts
function detectBarcodeFormat(barcode: string): BarcodeFormat;
```

判定条码制式（长度为主，UPC-E 以 8 位且前导 0/1 近似判定）。

## Parameters

### barcode

`string`

8–14 位数字条码（已在 schema/调用侧校验）。

## Returns

[`BarcodeFormat`](../type-aliases/BarcodeFormat.md)

共享 `ResolveResponse.format` 取值。
