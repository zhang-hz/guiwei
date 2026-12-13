# Function: streamJobEventsResponse()

```ts
function streamJobEventsResponse(
   app: FastifyInstance, 
   request: FastifyRequest, 
   reply: FastifyReply, 
   jobId: string, 
   familyId: string
): Promise<void>;
```

把任务事件流写入 SSE 响应。

## Parameters

### app

`FastifyInstance`

Fastify 实例（读取依赖与连接登记器）。

### request

`FastifyRequest`

请求（用于监听客户端断开）。

### reply

`FastifyReply`

响应（内部执行 hijack）。

### jobId

`string`

任务 ID。

### familyId

`string`

当前家庭（服务端按此过滤事件可见性）。

## Returns

`Promise`\<`void`\>

## Throws

HttpError SSE 并发连接超限时返回 503 `NOT_READY`。
