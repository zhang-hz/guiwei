# Function: replyNotModifiedIfMatched()

```ts
function replyNotModifiedIfMatched(
   request: FastifyRequest, 
   reply: FastifyReply, 
   etag: string
): boolean;
```

条件读：`If-None-Match` 命中当前 ETag 时设置 304。

## Parameters

### request

`FastifyRequest`

Fastify 请求。

### reply

`FastifyReply`

Fastify 响应。

### etag

`string`

当前资源 ETag。

## Returns

`boolean`

已发送 304 时返回 true（调用方应停止写正文）。
