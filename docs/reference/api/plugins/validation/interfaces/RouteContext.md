# Interface: RouteContext

路由 handler 上下文。

## Properties

### app

```ts
readonly app: FastifyInstance;
```

Fastify 实例（SSE 等需要应用级能力的 handler 使用）。

***

### deps

```ts
readonly deps: ApiDependencies;
```

API 依赖容器。

***

### input

```ts
readonly input: ValidatedInput;
```

已校验入参。

***

### reply

```ts
readonly reply: FastifyReply;
```

Fastify 响应；需要自定义头/状态码时直接操作。

***

### request

```ts
readonly request: FastifyRequest;
```

Fastify 请求。

***

### session

```ts
readonly session: 
  | SessionContext
  | undefined;
```

已认证会话；公开端点 undefined。
