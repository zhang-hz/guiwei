# Interface: CompleteUploadOptions

完成上传的可选服务端语义。

## Properties

### source?

```ts
readonly source?: UploadFileSource;
```

文件来源；缺省 `upload`。

#### Remarks

只有服务端条码商品图导入传 `catalog_barcode`，此时强制跳过 WebP 规范化。
