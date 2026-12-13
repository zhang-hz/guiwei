# Function: authenticate()

```ts
function authenticate(
   request: FastifyRequest, 
   deps: ApiDependencies, 
   level: AuthLevel
): Promise<
  | SessionContext
| undefined>;
```

解析并校验当前请求会话。

## Parameters

### request

`FastifyRequest`

Fastify 请求。

### deps

[`ApiDependencies`](../../../deps/interfaces/ApiDependencies.md)

API 依赖（会话解析器）。

### level

[`AuthLevel`](../type-aliases/AuthLevel.md)

端点权限标签。

## Returns

`Promise`\<
  \| [`SessionContext`](../../../deps/interfaces/SessionContext.md)
  \| `undefined`\>

公开端点返回 undefined；`optional` 在无有效会话时返回 undefined；其余返回已认证会话。

## Throws

HttpError 未登录 401；角色不足/无家庭 403。
