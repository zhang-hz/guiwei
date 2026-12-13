# Interface: CatalogImageArchiver

商品图归档端口（由 API 组合根用媒体上传服务实现）。

## Methods

### archive()

```ts
archive(scope: FamilyScope, input: CatalogImageArchiveInput): Promise<CatalogArchivedImage>;
```

把图片字节归档为 `item_photo` 已提交文件并排队缩略图任务。

#### Parameters

##### scope

[`FamilyScope`](FamilyScope.md)

家庭作用域（文件归属与去重范围）。

##### input

[`CatalogImageArchiveInput`](CatalogImageArchiveInput.md)

已校验字节、MIME、文件名与请求 ID。

#### Returns

`Promise`\<[`CatalogArchivedImage`](CatalogArchivedImage.md)\>

已提交文件 ID 与像素尺寸。

#### Throws

媒体配额/格式/存储失败；由调用方映射为可读 warning。
