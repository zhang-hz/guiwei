# Interface: CatalogResolveOptions

条码解析选项。

## Properties

### catalogEnabled?

```ts
readonly catalogEnabled?: boolean;
```

家庭级目录开关（部署开关与 `families.settings.catalog.enabled` 合成后的结果）。

#### Remarks

缺省视为 true；只有部署开关、家庭开关与 provider 凭据同时就绪才发起第三方外呼。
关闭时本地商品与永久正缓存仍可读，无缓存返回 `unavailable`。
