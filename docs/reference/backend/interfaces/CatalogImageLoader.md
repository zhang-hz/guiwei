# Interface: CatalogImageLoader

商品图下载端口。

## Methods

### load()

```ts
load(sourceUrl: string): Promise<LoadedCatalogImage>;
```

下载并校验一张源图。

#### Parameters

##### sourceUrl

`string`

第三方缓存中的源图地址（只允许 http/https）。

#### Returns

`Promise`\<[`LoadedCatalogImage`](LoadedCatalogImage.md)\>

校验通过的字节与 MIME。

#### Throws

[CatalogImageError](../classes/CatalogImageError.md) 地址非法、目标被 SSRF 策略拒绝、超时、超限、HTTP 失败或格式不支持。
