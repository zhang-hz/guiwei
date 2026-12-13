# Type Alias: ExpiryState

```ts
type ExpiryState = "ok" | "expiring" | "expired" | "no_expiry";
```

到期派生状态；严重度 `expired > expiring > ok > no_expiry`。
