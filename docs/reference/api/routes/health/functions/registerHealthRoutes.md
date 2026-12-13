# Function: registerHealthRoutes()

```ts
function registerHealthRoutes(app: FastifyInstance): void;
```

注册健康检查路由（不带 `/api/v1` 前缀，供基础设施探针使用）。

## Parameters

### app

`FastifyInstance`

Fastify 实例。

## Returns

`void`
