# Type Alias: SessionState

```ts
type SessionState = "active" | "revoked" | "expired";
```

会话状态；由 `revoked_at`/`expires_at` 派生。轮换后旧会话置 `revoked`。
