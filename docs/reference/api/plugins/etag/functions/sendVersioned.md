# Function: sendVersioned()

```ts
function sendVersioned(
   reply: FastifyReply, 
   statusCode: number, 
   payload: unknown, 
   version: number
): void;
```

发送版本化单资源响应：设置 ETag 与缓存头后写正文。

## Parameters

### reply

`FastifyReply`

Fastify 响应。

### statusCode

`number`

成功状态码（资源创建 201、动作/计算 200，ADR-153）。

### payload

`unknown`

响应体。

### version

`number`

资源版本。

## Returns

`void`
