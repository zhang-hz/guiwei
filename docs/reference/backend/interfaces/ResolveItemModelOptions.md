# Interface: ResolveItemModelOptions

解析选项（测试/定制 URL 生成；生产使用默认同源地址）。

## Properties

### assetUrl?

```ts
readonly assetUrl?: (digest: string) => string;
```

资产内容 URL 生成器；缺省 `/api/v1/model-assets/<sha256>`。

#### Parameters

##### digest

`string`

#### Returns

`string`

***

### manifestUrl?

```ts
readonly manifestUrl?: (modelId: string, contentDigest: string) => string;
```

manifest URL 生成器；缺省 `/api/v1/models/<modelId>/revisions/<contentDigest>`。

#### Parameters

##### modelId

`string`

##### contentDigest

`string`

#### Returns

`string`
