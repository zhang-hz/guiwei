/**
 * 服务端实现包入口（api 与 worker 共用）。
 *
 * 职责：数据库连接与 Unit of Work、配置注册表、迁移运行器、种子框架、离线运维审计，
 * 以及按域落地的业务模块（authFamily/spaces/items/catalog/clay/search/ai/admin）
 * 与任务（jobs）、AI 运行（runs）基础设施。
 *
 * 权威文档：`docs/architecture/implementation/backend.md` §3–§11；
 * 领域规则与不变量见 `docs/architecture/backend/`。
 *
 * 依赖方向：只依赖 `@guiwei/shared` 的契约类型，不得定义第二套 DTO 或错误码；
 * 模块之间只通过对方 service 接口协作，禁止跨模块 SQL/JOIN 或直接导入对方 repository。
 *
 * 维护归属：基础设施与核心域（backend-core）；媒体/模型/检索/AI/商品目录/管理台聚合（backend-platform）。
 *
 * @packageDocumentation
 */

export * from './config.js';
export * from './db/index.js';
export * from './jobs/index.js';
export * from './migrations/runner.js';
export * from './modules/authFamily/index.js';
export * from './modules/admin/index.js';
export * from './modules/ai/index.js';
export * from './modules/spaces/index.js';
export * from './modules/items/index.js';
export * from './modules/home/index.js';
export * from './modules/inventory/index.js';
export * from './modules/media/index.js';
export * from './modules/labels/index.js';
export * as clay from './modules/clay/index.js';
export * from './modules/notify/index.js';
export * from './modules/search/index.js';
export * from './modules/catalog/index.js';
export * from './observability/index.js';
export * from './ops/audit-retention.js';
export * from './ops/audit.js';
export * from './ops/cleanup-targets.js';
export * from './ops/history-retention.js';
export * from './ops/lifecycle-retention.js';
export * from './ops/notifications-retention.js';
export * from './ops/render-retention.js';
export * from './ops/model-library-retention.js';
export * from './runs/index.js';
export * from './seed/index.js';
export * from './seed/system-data.js';
