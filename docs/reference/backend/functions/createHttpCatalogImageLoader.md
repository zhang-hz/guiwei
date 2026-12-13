# Function: createHttpCatalogImageLoader()

```ts
function createHttpCatalogImageLoader(options?: HttpCatalogImageLoaderOptions): HttpCatalogImageLoader;
```

创建商品图 HTTP 下载器。

## Parameters

### options?

[`HttpCatalogImageLoaderOptions`](../interfaces/HttpCatalogImageLoaderOptions.md) = `{}`

fetch/DNS 注入与限制覆盖。

## Returns

[`HttpCatalogImageLoader`](../classes/HttpCatalogImageLoader.md)

可注入商品图导入器的下载端口。
