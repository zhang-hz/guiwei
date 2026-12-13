# Function: buildApiServer()

```ts
function buildApiServer(deps: ApiDependencies): Promise<FastifyInstance<RawServerDefault, IncomingMessage, ServerResponse<IncomingMessage>, FastifyBaseLogger, FastifyTypeProviderDefault>>;
```

API 应用工厂（插件装配与路由注册）。

职责：按固定顺序装配传输层能力：
1. 请求上下文（requestId + AsyncLocalStorage）与全局错误映射（Problem+JSON）；
2. 来源校验与路由注册框架（健康检查 + 任务路由；各模块在此扩展）；
3. 以部署配置初始化模型资产公开 URL（必须在注册路由前完成）；
4. 测试扩展路由（生产为空）。

约束：本工厂不读取 `process.env`、不创建连接池；全部依赖由组合根（`server.ts`）注入，
测试可构造可控依赖（静默日志、假会话、独占测试库）；Worker/CLI 不执行第 3 步。

权威文档：`docs/architecture/implementation/backend.md` §3.1、§3.4、§11.3。

## Parameters

### deps

[`ApiDependencies`](../../deps/interfaces/ApiDependencies.md)

API 依赖容器。

## Returns

`Promise`\<`FastifyInstance`\<`RawServerDefault`, `IncomingMessage`, `ServerResponse`\<`IncomingMessage`\>, `FastifyBaseLogger`, `FastifyTypeProviderDefault`\>\>

已就绪（`ready`）的 Fastify 实例；调用方负责 listen/close。
