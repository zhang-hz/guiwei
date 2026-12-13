# Interface: CatalogImageImportRequest

商品图导入请求。

## Properties

### requestId

```ts
readonly requestId: string;
```

关联请求 ID（上传审计使用）。

***

### sourceUrl

```ts
readonly sourceUrl: string;
```

第三方缓存中的源图地址；只在下游使用，不进入日志与响应。
