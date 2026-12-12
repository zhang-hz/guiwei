# Type Alias: ApiExtension

```ts
type ApiExtension = (app: FastifyInstance) => void;
```

测试/平台扩展：在生产构建中为空，仅测试注入（如 ETag/幂等/请求上下文探针路由）。

## Parameters

### app

`FastifyInstance`

## Returns

`void`
