# Interface: CatalogImageArchiveInput

商品图归档入参；只包含已校验的字节与展示用文件名。

## Properties

### bytes

```ts
readonly bytes: Buffer;
```

已通过下载端口校验的图片字节。

***

### fileName

```ts
readonly fileName: string;
```

归档后的原始文件名（仅展示/审计；不得包含源图 URL）。

***

### mime

```ts
readonly mime: CatalogImageMime;
```

由文件头归一出的 MIME。

***

### requestId

```ts
readonly requestId: string;
```

关联请求 ID（上传审计使用）。

***

### source

```ts
readonly source: "catalog_barcode";
```

来源标记；条码商品图必须原样归档为 `catalog_barcode`。

#### Remarks

媒体服务据此跳过 WebP 规范化并写入条码排除证据。
