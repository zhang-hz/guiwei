# Function: executeIdempotent()

```ts
function executeIdempotent(
   app: FastifyInstance, 
   request: FastifyRequest, 
   reply: FastifyReply, 
   session: SessionContext, 
   operation: string, 
   execute: () => Promise<IdempotentExecutionResult>, 
   options?: IdempotencyExecutionOptions
): Promise<void>;
```

执行幂等写请求。

## Parameters

### app

`FastifyInstance`

Fastify 实例（读取依赖容器）。

### request

`FastifyRequest`

请求。

### reply

`FastifyReply`

响应。

### session

[`SessionContext`](../../../deps/interfaces/SessionContext.md)

已认证会话（幂等键作用域需要家庭与用户）。

### operation

`string`

端点标识（如 `POST /jobs/:id/cancel`）。

### execute

() => `Promise`\<[`IdempotentExecutionResult`](../interfaces/IdempotentExecutionResult.md)\>

首次执行体，返回状态码与响应体。

### options?

[`IdempotencyExecutionOptions`](../interfaces/IdempotencyExecutionOptions.md) = `{}`

敏感响应字段脱敏配置（默认不脱敏）。

## Returns

`Promise`\<`void`\>

## Throws

HttpError 幂等键复用冲突或未登录。
