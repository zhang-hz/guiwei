/**
 * AI 内核共享契约入口：工具/命名空间注册表、Profile/Skill 注册表与部署配置解析。
 *
 * 职责：`packages/shared/src/ai/**` 的统一导出面；Harness、API、Worker、前端与管理台
 * 只从这里消费 AI 静态契约，禁止在各自包内复制工具名、命名空间、失败码或配置键。
 *
 * 权威文档：`docs/architecture/implementation/model-and-ai.md` §3.3/§3.4/§11.1、
 * `docs/architecture/backend/ai-harness.md` §6/§10/§13；配置键见 `backend.md` §9。
 *
 * @packageDocumentation
 */
export * from './tools.js';
export * from './profiles.js';
export * from './env.js';
