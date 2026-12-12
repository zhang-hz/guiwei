# Type Alias: AuthLevel

```ts
type AuthLevel = 
  | "public"
  | "optional"
  | "authenticated"
  | "member"
  | "editor"
  | "admin"
  | "owner";
```

端点权限标签。

`optional` 用于「公开但可利用登录态」的端点（如已登录无家庭用户接受邀请）：
带有效会话时返回会话身份，缺失/失效时按匿名继续，不返回 401。
