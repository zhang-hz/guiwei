/**
 * 稳定错误码注册表（公共常量、辅助函数与类型；无 Zod 依赖）。
 *
 * 职责：输出错误码/警告码/AI 失败分类的常量、HTTP 状态、文案 key 与场景摘要，
 * 供浏览器首屏、Worker、脚本与契约测试零依赖消费；不引入 zod，避免首屏包体膨胀。
 *
 * 权威文档：`docs/architecture/implementation/data-and-api.md` §8（错误码注册表）、
 * §6.2（Problem+JSON）；AI 失败分类见 `docs/architecture/implementation/model-and-ai.md` §11.1。
 *
 * 约束：错误码是稳定标识，不得改名或复用；未登记码不得出现在任何响应中。
 * 需要 Zod 枚举（Problem/OpenAPI 校验）时从 `errors-zod.ts` 或包入口取。
 *
 * @packageDocumentation
 */
export * from './error-codes.js';
