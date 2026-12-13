# Variable: IDEMPOTENCY\_ANONYMOUS\_SESSION

```ts
const IDEMPOTENCY_ANONYMOUS_SESSION: SessionContext;
```

公开幂等端点的匿名会话占位。

约束：`idempotency_keys.user_id` 是 uuid 列，匿名必须以 NULL 写入；占位值只用于
路由层传递，不允许出现在 SQL 参数里。公开端点若带合法会话（如已登录用户接受邀请），
应传真实会话，从而按用户隔离重放。
