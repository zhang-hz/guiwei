# Type Alias: CatalogImageErrorKind

```ts
type CatalogImageErrorKind = 
  | "invalid_url"
  | "blocked_target"
  | "dns_failure"
  | "too_many_redirects"
  | "timeout"
  | "network"
  | "http_status"
  | "too_large"
  | "unsupported_type"
  | "invalid_image"
  | "archive_failed";
```

商品图导入失败分类（稳定枚举；不等于客户端错误码）。
