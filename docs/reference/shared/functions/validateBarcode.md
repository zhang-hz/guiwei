# Function: validateBarcode()

```ts
function validateBarcode(raw: string): BarcodeValidation;
```

校验并规范化条码。

## Parameters

### raw

`string`

用户输入或扫码结果（可含空格/短横线、全角字符）。

## Returns

[`BarcodeValidation`](../type-aliases/BarcodeValidation.md)

成功时给出规范化存储值与制式；失败时给出稳定错误码与中文说明。

## Remarks

支持长度：13（EAN-13）、12（UPC-A）、8（EAN-8 或 UPC-E）；
其他长度返回 `BARCODE_SYMBOLOGY_UNSUPPORTED`，非法字符返回 `BARCODE_INVALID`，
校验位不匹配返回 `BARCODE_CHECKSUM_FAILED`。
