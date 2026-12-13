# Interface: CatalogImageImporter

商品图导入端口（商品目录服务唯一依赖）。

## Methods

### importImage()

```ts
importImage(scope: FamilyScope, request: CatalogImageImportRequest): Promise<CatalogArchivedImage>;
```

下载并归档一张商品图。

#### Parameters

##### scope

[`FamilyScope`](FamilyScope.md)

家庭作用域。

##### request

[`CatalogImageImportRequest`](CatalogImageImportRequest.md)

源图地址与请求 ID。

#### Returns

`Promise`\<[`CatalogArchivedImage`](CatalogArchivedImage.md)\>

已提交文件 ID 与像素尺寸。

#### Throws

[CatalogImageError](../classes/CatalogImageError.md) 下载、校验或归档失败；商品目录服务会降级为 warning。
