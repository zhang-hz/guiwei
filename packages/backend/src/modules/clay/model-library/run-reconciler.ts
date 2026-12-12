/**
 * 模型库 Run 执行收敛：把「执行侧已终态但模型库 Run 仍活跃」的悬空记录收敛为失败/取消。
 *
 * 职责：Worker 启动恢复与周期性巡检时，扫描 `model_runs(status IN queued/running)` 并读取其
 * 执行引用对应的内容链生产 Run；执行侧已终态（done/failed/canceled）或缺失时回调模型库
 * `failRun`，使模型库 target/run 不永久停在中间态。
 *
 * 边界：只读执行侧 Run 并调用模型库失败回调；不重跑生成、不登记候选、不发布；不写模型库表。
 * 依赖方向：本模块 → 连接池与模型库失败回调端口；反向依赖禁止。
 *
 * 场景来源：
 * - Worker 崩溃/任务死信后，任务结算钩子可能已取消执行侧 Run 但未回调模型库；
 * - 等待用户态 Run 超过 TTL 被 `ops.cleanup` 取消，不再有 Worker 执行回调；
 * - 执行侧 Run 被运维清理后只剩模型库引用。
 *
 * 权威文档：`docs/architecture/implementation/model-library.md` §4.2、§12（失败语义）。
 */
import type { Pool } from 'pg';

import type { AppLogger } from '../../../observability/logger.js';

/** 收敛回调（由 Worker 组合根接到模型库命令服务）。 */
export interface ModelLibraryRunReconcilePort {
  /**
   * 回调模型库 Run 失败/取消终态（幂等：已终态 Run 不改）。
   *
   * @param input 模型库 Run id、终态、错误码与脱敏摘要。
   */
  failRun(input: {
    readonly modelRunId: string;
    readonly cancelled: boolean;
    readonly errorCode: string | null;
    readonly errorSummary: string | null;
  }): Promise<void>;
}

/** 收敛选项。 */
export interface ModelLibraryRunReconcilerOptions {
  /** 连接池（只读扫描）。 */
  readonly pool: Pool;
  /** 模型库失败回调端口。 */
  readonly port: ModelLibraryRunReconcilePort;
  /** 结构化日志（巡检摘要）。 */
  readonly logger?: AppLogger;
  /** 单次扫描上限（缺省 100）。 */
  readonly limit?: number;
}

/** 活跃模型库 Run 行（扫描结果）。 */
interface ActiveModelRunRow {
  readonly id: string;
  readonly status: string;
  readonly execution_ref: string | null;
}

/** 执行侧生产 Run 行（收敛判定所需字段）。 */
interface ExecutionRunRow {
  readonly status: string;
  readonly error: unknown;
}

/** UUID 文本形状（`execution_ref` 由端口写入生产 Run id）。 */
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;

/** 读取执行侧 Run 的错误码/摘要（结构未知时退化为固定码）。 */
function errorOf(value: unknown): { readonly code: string; readonly message: string } {
  if (typeof value === 'object' && value !== null && !Array.isArray(value)) {
    const record = value as Record<string, unknown>;
    const code = typeof record['code'] === 'string' ? record['code'] : 'MODEL_GENERATION_FAILED';
    const message = typeof record['message'] === 'string' ? record['message'] : '内容链执行失败';
    return { code: code.slice(0, 64), message: message.slice(0, 2_000) };
  }
  return { code: 'MODEL_GENERATION_FAILED', message: '内容链执行失败' };
}

/**
 * 执行一轮模型库 Run 收敛。
 *
 * @param options 连接池、失败回调与扫描上限。
 * @returns 扫描数与被收敛数（便于启动日志与巡检观测）。
 */
export async function reconcileModelLibraryRuns(
  options: ModelLibraryRunReconcilerOptions,
): Promise<{ readonly scanned: number; readonly reconciled: number }> {
  const limit = options.limit ?? 100;
  const active = await options.pool.query<ActiveModelRunRow>(
    `SELECT id, status, execution_ref
       FROM model_runs
      WHERE status IN ('queued', 'running')
      ORDER BY created_at ASC, id ASC
      LIMIT $1`,
    [limit],
  );
  let reconciled = 0;
  for (const modelRun of active.rows) {
    if (modelRun.execution_ref === null) {
      // 入队事务与执行引用同事务提交；缺失只可能是历史/手工数据，留给排障而不是误判失败。
      continue;
    }
    let execution: ExecutionRunRow | null = null;
    if (UUID_PATTERN.test(modelRun.execution_ref)) {
      const run = await options.pool.query<ExecutionRunRow>(
        `SELECT status, error FROM runs WHERE id = $1 AND kind = 'production'`,
        [modelRun.execution_ref],
      );
      execution = run.rows[0] ?? null;
    }
    if (execution === null) {
      await options.port.failRun({
        modelRunId: modelRun.id,
        cancelled: false,
        errorCode: 'MODEL_GENERATION_FAILED',
        errorSummary: '内容链执行 Run 不存在（已被清理或引用损坏）',
      });
      reconciled += 1;
      continue;
    }
    if (execution.status === 'failed') {
      const error = errorOf(execution.error);
      await options.port.failRun({
        modelRunId: modelRun.id,
        cancelled: false,
        errorCode: error.code,
        errorSummary: error.message,
      });
      reconciled += 1;
      continue;
    }
    if (execution.status === 'canceled') {
      await options.port.failRun({
        modelRunId: modelRun.id,
        cancelled: true,
        errorCode: null,
        errorSummary: '内容链执行已取消',
      });
      reconciled += 1;
      continue;
    }
    if (execution.status === 'done' && modelRun.status !== 'succeeded') {
      // 执行侧成功但候选未登记（登记事务失败/崩溃在两步之间）：不猜测内容，显式失败。
      await options.port.failRun({
        modelRunId: modelRun.id,
        cancelled: false,
        errorCode: 'MODEL_VALIDATION_FAILED',
        errorSummary: '内容链执行已结束但未登记候选 revision',
      });
      reconciled += 1;
    }
  }
  if (reconciled > 0) {
    options.logger?.warn({ scanned: active.rows.length, reconciled }, '模型库 Run 执行收敛完成');
  }
  return { scanned: active.rows.length, reconciled };
}
