# Function: createCatalogImageImporter()

```ts
function createCatalogImageImporter(options: CatalogImageImporterOptions): CatalogImageImporter;
```

组装商品图导入器。

## Parameters

### options

[`CatalogImageImporterOptions`](../interfaces/CatalogImageImporterOptions.md)

下载与归档端口。

## Returns

[`CatalogImageImporter`](../interfaces/CatalogImageImporter.md)

商品目录服务可注入的导入器。

## Remarks

归档阶段抛出的异常统一归一为 `archive_failed`，避免媒体错误分类泄漏到目录契约；
下载端口抛出的 [CatalogImageError](../classes/CatalogImageError.md) 原样保留，便于服务层生成可读 warning。
