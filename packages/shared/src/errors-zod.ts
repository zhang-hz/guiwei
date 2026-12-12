/**
 * 稳定错误码的 Zod 枚举（服务端校验与 OpenAPI 生成专用）。
 *
 * 职责：把 `error-codes.ts` 的常量转为 Zod 枚举，供 Problem schema、SSE error 事件、
 * OpenAPI 组件与契约测试使用；浏览器首屏请改用 `@guiwei/shared/errors`（无 zod）。
 *
 * 权威文档：`docs/architecture/implementation/data-and-api.md` §8（错误码注册表）。
 *
 * 约束：枚举取值必须与 `error-codes.ts` 同源，禁止在此手写第二套码表。
 */
import { z } from 'zod';

import { AI_FAILURE_CODES, ERROR_CODES, WARNING_CODES } from './error-codes.js';

/** 稳定错误码的 Zod 枚举（与 `ERROR_CODES` 同源）。 */
export const ErrorCode = z.enum(ERROR_CODES);
/** {@link ErrorCode} 的 TypeScript 类型（由 Zod 枚举推导）。 */
export type ErrorCode = z.infer<typeof ErrorCode>;

/** 警告码的 Zod 枚举（与 `WARNING_CODES` 同源）。 */
export const WarningCode = z.enum(WARNING_CODES);
/** {@link WarningCode} 的 TypeScript 类型（由 Zod 枚举推导）。 */
export type WarningCode = z.infer<typeof WarningCode>;

/** AI 执行失败分类码的 Zod 枚举（与 `AI_FAILURE_CODES` 同源）。 */
export const AiFailureCodeSchema = z.enum(AI_FAILURE_CODES);
/** {@link AiFailureCodeSchema} 的 TypeScript 类型（由 Zod 枚举推导）。 */
export type AiFailureCode = z.infer<typeof AiFailureCodeSchema>;
