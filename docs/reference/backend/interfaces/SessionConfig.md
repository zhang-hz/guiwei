# Interface: SessionConfig

会话配置分组。

## Properties

### absoluteDays

```ts
readonly absoluteDays: number;
```

会话绝对有效期（天），从创建时间起算，续期不可突破。

***

### cookieSecure

```ts
readonly cookieSecure: boolean;
```

会话 Cookie 是否带 Secure 并使用 `__Host-` 前缀；仅本机 HTTP 开发可关闭。

***

### ttlDays

```ts
readonly ttlDays: number;
```

会话闲置/滑动有效期（天）；每次请求续期但不超过绝对上限。
