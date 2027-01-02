# Interface: ImportImageInput

服务端导入图片的归档入参（已通过来源侧校验的字节）。

## Properties

### bytes

```ts
readonly bytes: Buffer;
```

完整图片字节；调用方负责来源侧大小上限。

***

### fileName

```ts
readonly fileName: string;
```

归档后的原始文件名（仅展示/审计）。

***

### mime

```ts
readonly mime: "image/webp" | "image/jpeg" | "image/png" | "image/avif";
```

由文件头归一出的 MIME；必须在上传白名单内。

***

### requestId

```ts
readonly requestId: string;
```

关联请求 ID（上传审计使用）。

***

### source

```ts
readonly source: "upload" | "catalog_barcode";
```

文件来源标记；`catalog_barcode` 表示条码查询下载的商品图。

#### Remarks

条码来源必须原样归档：服务端跳过 WebP 规范化并在 `files.source` /
`meta.barcodeSource` 留下排除证据。
