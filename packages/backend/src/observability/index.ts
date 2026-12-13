/**
 * 可观测性基础设施入口。
 *
 * 职责：导出请求上下文（AsyncLocalStorage）与结构化日志器；两者共同保证
 * 「所有请求/任务日志都能按 requestId 串联且不含敏感字段」。
 *
 * 依赖方向：不依赖任何业务模块；日志脱敏清单由 `config.ts` 的 `LOG_REDACT_PATHS` 注入。
 *
 * 权威文档：`docs/architecture/implementation/backend.md` §11.1、§13（BIM-1）。
 */

export * from './context.js';
export * from './logger.js';
