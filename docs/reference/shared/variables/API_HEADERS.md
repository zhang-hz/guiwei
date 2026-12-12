# Variable: API\_HEADERS

```ts
const API_HEADERS: {
  deprecation: "Deprecation";
  etag: "ETag";
  idempotencyKey: "Idempotency-Key";
  idempotentReplayed: "Idempotent-Replayed";
  ifMatch: "If-Match";
  ifNoneMatch: "If-None-Match";
  lastEventId: "Last-Event-ID";
  rateLimitLimit: "RateLimit-Limit";
  rateLimitRemaining: "RateLimit-Remaining";
  rateLimitReset: "RateLimit-Reset";
  requestId: "X-Request-Id";
  retryAfter: "Retry-After";
  sunset: "Sunset";
};
```

协议头常量；服务端、Worker、前端 DataSource 与契约测试共用同一份字符串，避免笔误。

## Type Declaration

### deprecation

```ts
readonly deprecation: "Deprecation" = 'Deprecation';
```

废弃提示（废弃期响应用）。

### etag

```ts
readonly etag: "ETag" = 'ETag';
```

响应头；版本化资源为 `W/"<version>"`，内容寻址资产为 `W/"<sha256 前 16 位>"`。

### idempotencyKey

```ts
readonly idempotencyKey: "Idempotency-Key" = 'Idempotency-Key';
```

幂等键请求头；作用域 `(familyId, userId, endpoint, key)`。

### idempotentReplayed

```ts
readonly idempotentReplayed: "Idempotent-Replayed" = 'Idempotent-Replayed';
```

重放响应头；幂等命中时为 `true`。

### ifMatch

```ts
readonly ifMatch: "If-Match" = 'If-Match';
```

条件写请求头；值为 `W/"<version>"`，缺失返回 428。

### ifNoneMatch

```ts
readonly ifNoneMatch: "If-None-Match" = 'If-None-Match';
```

条件读请求头；命中返回 304 且无响应体。

### lastEventId

```ts
readonly lastEventId: "Last-Event-ID" = 'Last-Event-ID';
```

SSE 续传请求头；值为 `job_events.seq`。

### rateLimitLimit

```ts
readonly rateLimitLimit: "RateLimit-Limit" = 'RateLimit-Limit';
```

限流响应头组。

### rateLimitRemaining

```ts
readonly rateLimitRemaining: "RateLimit-Remaining" = 'RateLimit-Remaining';
```

剩余额度。

### rateLimitReset

```ts
readonly rateLimitReset: "RateLimit-Reset" = 'RateLimit-Reset';
```

额度重置时间。

### requestId

```ts
readonly requestId: "X-Request-Id" = 'X-Request-Id';
```

请求/响应链路 id；客户端可传 ULID，缺省由服务端生成。

### retryAfter

```ts
readonly retryAfter: "Retry-After" = 'Retry-After';
```

重试等待秒数；429 响应必须携带。

### sunset

```ts
readonly sunset: "Sunset" = 'Sunset';
```

停止服务时间（废弃期响应用）。
