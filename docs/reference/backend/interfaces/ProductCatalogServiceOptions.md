# Interface: ProductCatalogServiceOptions

服务选项。

## Properties

### catalogEnabled?

```ts
readonly catalogEnabled?: boolean;
```

部署级商品目录开关（关闭时第三方不调用；本地目录始终可读）。

***

### imageImporter?

```ts
readonly imageImporter?: CatalogImageImporter;
```

商品图导入端口；缺省表示商品图下载未启用（prepare 返回无图 warning）。

***

### logger?

```ts
readonly logger?: AppLogger;
```

***

### now?

```ts
readonly now?: () => Date;
```

时钟注入（测试确定性）；默认系统时钟。

#### Returns

`Date`

***

### provider?

```ts
readonly provider?: CatalogProvider;
```

第三方目录 provider；缺省表示第三方目录未配置（无缓存时返回 unavailable）。

***

### uow

```ts
readonly uow: UnitOfWork;
```
