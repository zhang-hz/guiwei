# Interface: ClearNotificationsAudit

清空通知的审计上下文（操作者与请求链路；由路由从会话/请求注入）。

## Properties

### actorUserId

```ts
readonly actorUserId: string;
```

操作者用户 id（`users.id`）。

***

### requestId

```ts
readonly requestId: string | null;
```

请求链路 id；缺省时审计落 null。

***

### sessionId

```ts
readonly sessionId: string;
```

会话 id（`sessions.id`），用于审计定位本次操作。
