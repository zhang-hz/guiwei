/**
 * AI 运行（Run）基础设施入口。
 *
 * 职责：导出 Run 服务、状态机与人工闸门类型；生产 Run 由任务入队时创建，运行时 Run 由
 * AI 能力接口创建摘要行；run_steps 只通过本模块追加。
 *
 * 权威文档：`docs/architecture/implementation/backend.md` §8.2–§8.3。
 */

export * from './errors.js';
export * from './repository.js';
export * from './retention.js';
export * from './service.js';
export * from './types.js';
