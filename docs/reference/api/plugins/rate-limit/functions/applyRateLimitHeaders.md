# Function: applyRateLimitHeaders()

```ts
function applyRateLimitHeaders(
   reply: FastifyReply, 
   decision: RateLimitDecision, 
   limit: number
): void;
```

写入 `RateLimit-*` 响应头。

## Parameters

### reply

`FastifyReply`

Fastify 响应。

### decision

[`RateLimitDecision`](../interfaces/RateLimitDecision.md)

限流判定。

### limit

`number`

窗口内允许次数。

## Returns

`void`
