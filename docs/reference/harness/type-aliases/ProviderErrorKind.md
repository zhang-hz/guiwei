# Type Alias: ProviderErrorKind

```ts
type ProviderErrorKind = 
  | "timeout"
  | "network"
  | "rate_limited"
  | "server_error"
  | "auth_error"
  | "client_error"
  | "refusal"
  | "invalid_response"
  | "canceled";
```

Provider 调用错误分类。
