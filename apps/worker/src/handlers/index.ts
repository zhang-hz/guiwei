import type { JobHandler } from '@guiwei/backend';
import type { JobType } from '@guiwei/shared';

import { createClayHandlerEntries, type ClayHandlerOptions } from './clay.js';
import {
  createClayRunCommandHandlerEntries,
  type ClayRunCommandHandlerOptions,
} from './clay-runs.js';
import { createClayRenderHandlerEntries, type ClayRenderHandlerOptions } from './clay-render.js';
import { createExportHandlerEntries, type ExportHandlerOptions } from './export.js';
import { createMediaHandlerEntries, type MediaHandlerOptions } from './media.js';
import { createNotifyHandlerEntries, type NotifyHandlerOptions } from './notify.js';
import { createOpsHandlerEntries, type OpsHandlerOptions } from './ops.js';
import { createSearchHandlerEntries, type SearchHandlerOptions } from './search.js';

/**
 * Worker handler 注册表。
 *
 * 职责：按任务类型注册 handler（每类型一个）；Worker 只分派已注册 handler，
 * 未注册类型显式进入死信（`JOB_HANDLER_MISSING`），不静默丢弃。
 *
 * 边界（backend.md §7.5）：handler 由各业务模块任务提供；业务 handler 只经模块 service 写数据，
 * 不跨模块直写表。模型域已硬切为 Clay：`clay.generate`/`clay.render` 走 Clay 模块（旧 `model.*` 已删除）。
 */

/**
 * 注册项集合入口。
 *
 * @param entries 任务类型 → handler 的注册项。
 * @returns 只读 handler 映射。
 * @throws 同一任务类型重复注册时抛出（配置错误应启动即失败）。
 */
export function createHandlerRegistry(
  entries: ReadonlyArray<readonly [JobType, JobHandler]>,
): ReadonlyMap<JobType, JobHandler> {
  const registry = new Map<JobType, JobHandler>();
  for (const [type, handler] of entries) {
    if (registry.has(type)) {
      throw new Error(`任务 handler 重复注册：${type}`);
    }
    registry.set(type, handler);
  }
  return registry;
}

/** Worker handler 装配选项。 */
export interface WorkerHandlerOptions {
  /** 媒体模块 handler（缩略图/GC）；缺省表示该模块尚未装配。 */
  readonly media?: MediaHandlerOptions;
  /** Clay 模型域 handler（`clay.generate`）；缺省表示未装配。 */
  readonly clay?: ClayHandlerOptions;
  /** Clay Run 命令 handler（`clay.continue`/`clay.review`）；缺省表示未装配。 */
  readonly clayRuns?: ClayRunCommandHandlerOptions;
  /** Clay 渲染 handler（`clay.render`）；缺省表示未装配（未配置 RENDERER_URL 时由 handler 显式死信）。 */
  readonly clayRender?: ClayRenderHandlerOptions;
  /** 检索模块 handler（search.index.item / reindex）；缺省表示该模块尚未装配。 */
  readonly search?: SearchHandlerOptions;
  /** 通知模块 handler（`notify.reminder.scan`）；缺省表示该模块尚未装配。 */
  readonly notify?: NotifyHandlerOptions;
  /** 导出 handler（`export.family`）；缺省表示未装配。 */
  readonly exportTasks?: ExportHandlerOptions;
  /** 运维清理 handler（`ops.cleanup`）；缺省表示未装配。 */
  readonly ops?: OpsHandlerOptions;
}

/**
 * 创建 Worker 启动时使用的 handler 注册表。
 *
 * @param options 已就绪模块的 handler 装配选项；缺省返回空注册表（仅用于无模块的最小宿主/测试）。
 * @returns 已注册 handler 映射。
 */
export function createWorkerHandlers(
  options: WorkerHandlerOptions = {},
): ReadonlyMap<JobType, JobHandler> {
  const entries: Array<readonly [JobType, JobHandler]> = [];
  if (options.media !== undefined) {
    entries.push(...createMediaHandlerEntries(options.media));
  }
  if (options.clay !== undefined) {
    entries.push(...createClayHandlerEntries(options.clay));
  }
  if (options.clayRuns !== undefined) {
    entries.push(...createClayRunCommandHandlerEntries(options.clayRuns));
  }
  if (options.clayRender !== undefined) {
    entries.push(...createClayRenderHandlerEntries(options.clayRender));
  }
  if (options.search !== undefined) {
    entries.push(...createSearchHandlerEntries(options.search));
  }
  if (options.notify !== undefined) {
    entries.push(...createNotifyHandlerEntries(options.notify));
  }
  if (options.exportTasks !== undefined) {
    entries.push(...createExportHandlerEntries(options.exportTasks));
  }
  if (options.ops !== undefined) {
    entries.push(...createOpsHandlerEntries(options.ops));
  }
  return createHandlerRegistry(entries);
}
