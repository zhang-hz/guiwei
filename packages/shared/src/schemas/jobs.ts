/**
 * 异步任务 DTO（data-and-api §7.14）。
 *
 * 职责：任务查询、SSE 进度端点与取消；任务状态机见 `state-machines.ts` 的 JOB_TRANSITIONS。
 *
 * 权威文档：`docs/architecture/implementation/data-and-api.md` §7.14、§6.9（SSE）、§3.2（jobs 状态机）；
 * ADR-104（PG 任务表）、ADR-146（queued 唯一排队状态）、ADR-147（SSE 只承载任务进度）。
 *
 * 约束：`stage` 只用于展示；`queued` 是唯一排队态；终态任务取消返回 409 `JOB_NOT_CANCELABLE`；
 * 人工闸门以 `job.waitingHuman` 判断，`runStatus` 区分等待/继续。
 */
import { z } from 'zod';

import '../zod-config.js';

import { JobStatus, JobType, RunStatus, RunWaitReason } from '../enums.js';
import { Timestamp } from './common.js';

/** 任务错误体（不含堆栈与供应商原文）。 */
export const JobError = z.object({
  /** 稳定错误码。 */
  code: z.string(),
  /** 可读原因。 */
  message: z.string(),
  /** 失败阶段（可空）。 */
  stage: z.string().nullable(),
});
/** {@link JobError} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type JobError = z.infer<typeof JobError>;

/** 异步任务 DTO（含 Run 引用与人工闸门状态）。 */
export const Job = z.object({
  /** 任务 id。 */
  id: z.string(),
  /** 任务类型。 */
  type: JobType,
  /** 任务状态。 */
  status: JobStatus,
  /** 展示阶段（不参与状态判定，可空）。 */
  stage: z.string().nullable(),
  /** 进度百分比 0–100。 */
  progress: z.number().int().min(0).max(100),
  /** 展示文案（可空）。 */
  message: z.string().nullable(),
  /** 关联 Run id（runtime Run 无 job；可空）。 */
  runId: z.string().nullable(),
  /** 是否处于人工闸门等待（前端据此显示闸门操作）。 */
  waitingHuman: z.boolean(),
  /** Run 状态（可空；闸门态下区分等待/继续）。 */
  runStatus: RunStatus.nullable(),
  /** 人工闸门等待原因（可空）。 */
  waitingReason: RunWaitReason.nullable(),
  /** 任务结果摘要（结构由任务类型决定，可空）。 */
  result: z.record(z.string(), z.unknown()).nullable(),
  /** 失败信息（可空）。 */
  error: JobError.nullable(),
  /** 已尝试次数。 */
  attempts: z.number().int(),
  /** 最大尝试次数。 */
  maxAttempts: z.number().int(),
  /** 取消请求时间（UTC，可空；Worker 在检查点消费）。 */
  cancelRequestedAt: Timestamp.nullable(),
  /** 创建时间（UTC）。 */
  createdAt: Timestamp,
  /** 更新时间（UTC）。 */
  updatedAt: Timestamp,
  /** 结束时间（UTC，可空）。 */
  finishedAt: Timestamp.nullable(),
});
/** {@link Job} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type Job = z.infer<typeof Job>;

/** 单个任务响应。 */
export const JobResponse = z.object({
  /** 任务。 */
  job: Job,
});
/** {@link JobResponse} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type JobResponse = z.infer<typeof JobResponse>;

/** 任务 id 路径参数。 */
export const JobIdParams = z.strictObject({
  /** 任务 id。 */
  id: z.string(),
});
/** {@link JobIdParams} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type JobIdParams = z.infer<typeof JobIdParams>;
