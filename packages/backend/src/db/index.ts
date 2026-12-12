/**
 * 数据库基础设施入口。
 *
 * 职责：导出连接池、UoW、事务句柄、家庭作用域、advisory lock、错误分类与健康检查；
 * API/Worker/CLI 的组合根只从这里装配数据库能力，业务模块只依赖 `UnitOfWork` 与 `Tx` 接口。
 *
 * 依赖方向：本目录不依赖任何业务模块；`config.ts` 只提供只读配置类型。
 *
 * 权威文档：`docs/architecture/implementation/backend.md` §5、§6、§11.3。
 */

export * from './advisory-lock.js';
export * from './errors.js';
export * from './health.js';
export * from './pool.js';
export * from './query.js';
export * from './scope.js';
export * from './uow.js';
