# Type Alias: BarcodeErrorCode

```ts
type BarcodeErrorCode = 
  | "BARCODE_INVALID"
  | "BARCODE_SYMBOLOGY_UNSUPPORTED"
  | "BARCODE_CHECKSUM_FAILED";
```

条码校验失败时可能返回的稳定错误码（与错误码注册表一致）。
