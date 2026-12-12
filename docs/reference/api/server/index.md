# server

API 应用入口（Fastify 传输层组合根）。

职责：
1. 加载并校验部署配置（缺失/非法立即失败）；
2. 创建连接池、UoW、日志、任务/Run 服务与会话解析器（认证模块就绪前为占位解析器）；
3. **监听端口前校验迁移版本**（backend.md §10、§11.3）：存在待执行迁移/漂移时拒绝启动；
4. 启动 Fastify 并注册 SIGTERM/SIGINT 优雅停机（停止新连接 → 关闭池）。

边界：本文件是唯一读取 `process.env` 的 API 入口；插件与路由只消费注入依赖。

启动方式（开发）：见 `docs/progress/p2-infra.md`；生产由 Compose 注入环境变量。

权威文档：`docs/architecture/implementation/backend.md` §3.1、§3.4、§11.3。
