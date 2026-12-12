# Function: registerApiRoutes()

```ts
function registerApiRoutes(app: FastifyInstance, options?: {
  exposeHealth: boolean;
}): void;
```

路由注册入口：每个业务模块一个文件，按模块边界装配到同一 Fastify 实例。

职责：集中注册顺序（健康检查 → 任务 → 认证与家庭），避免 app.ts 随模块增长而膨胀；
新模块（spaces/items/inventory 等）在此追加一行注册，路由文件内部再按端点分组。

边界：不在此处写端点实现；公开路由与成员路由的权限标签由各路由定义自带。

## Parameters

### app

`FastifyInstance`

### options?

#### exposeHealth

`boolean`

## Returns

`void`
