# Type Alias: AuthFailureSurface

```ts
type AuthFailureSurface = 
  | "password"
  | "passkey"
  | "recovery"
  | "password_change"
  | "recovery_codes"
  | "step_up";
```

认证入口类型（审计与限流键共用）。
