# Interface: ClayAssetUrls

资产 URL 生成器（service 注入；测试可传假实现）。

## Methods

### fileContentUrl()

```ts
fileContentUrl(fileId: string): string;
```

文件内容 URL（缩略图/hero/技术视角/封面共用）。

#### Parameters

##### fileId

`string`

#### Returns

`string`

***

### irUrl()

```ts
irUrl(modelId: string, revision: number): string;
```

IR 只读 URL。

#### Parameters

##### modelId

`string`

##### revision

`number`

#### Returns

`string`
