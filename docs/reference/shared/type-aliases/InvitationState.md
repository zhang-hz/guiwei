# Type Alias: InvitationState

```ts
type InvitationState = "active" | "accepted" | "expired" | "revoked" | "exhausted";
```

邀请状态；由 `revoked_at`/`expires_at`/`used_count` 派生，不落独立状态列。
