# Class: HttpCatalogImageLoader

商品图 HTTP 下载器。

## Implements

- [`CatalogImageLoader`](../interfaces/CatalogImageLoader.md)

## Constructors

### Constructor

```ts
new HttpCatalogImageLoader(options?: HttpCatalogImageLoaderOptions): HttpCatalogImageLoader;
```

#### Parameters

##### options?

[`HttpCatalogImageLoaderOptions`](../interfaces/HttpCatalogImageLoaderOptions.md) = `{}`

fetch/DNS 注入与限制覆盖；缺省使用系统实现与文档规定上限。

#### Returns

`HttpCatalogImageLoader`

## Methods

### load()

```ts
load(sourceUrl: string): Promise<LoadedCatalogImage>;
```

下载并校验一张源图。

#### Parameters

##### sourceUrl

`string`

源图地址（必须是 http/https）。

#### Returns

`Promise`\<[`LoadedCatalogImage`](../interfaces/LoadedCatalogImage.md)\>

字节、归一 MIME 与 sha256（供归档/内容寻址使用）。

#### Throws

[CatalogImageError](CatalogImageError.md) 地址/目标/重定向/超时/大小/格式失败。

#### Implementation of

[`CatalogImageLoader`](../interfaces/CatalogImageLoader.md).[`load`](../interfaces/CatalogImageLoader.md#load)
