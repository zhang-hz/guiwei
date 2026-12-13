# Type Alias: CatalogProviderErrorKind

```ts
type CatalogProviderErrorKind = 
  | "network"
  | "timeout"
  | "server"
  | "rate_limited"
  | "client"
  | "protocol"
  | "provider";
```

provider 错误分类；决定目录服务是否自动重试一次。
