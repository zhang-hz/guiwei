/**
 * 标签渲染执行器：并发上限、排队上限、超时与取消（进程内、无线程池）。
 *
 * 职责：为渲染器提供受控的 CPU 密集任务入口：并发数有上限（默认 2）、排队长度有上限
 * （默认 64，超出快速失败而不是无限堆积）、单任务超时报 `LABEL_RENDER_FAILED`、AbortSignal
 * 取消立即结束等待；批量循环可在页间调用 {@link yieldEventLoop} 让出事件循环。
 *
 * 边界：不负责渲染本身、不做线程池；canvas/PDF 阶段是同步 CPU 工作，超时/取消只能结束
 * 「等待」，无法中断已进入的同步绘制（渲染器在阶段间检查取消，避免继续后续重活）。
 * 依赖方向：`../render-port.js`（错误类型）；渲染器依赖本模块，本模块不反向依赖渲染。
 *
 * 关键不变量：
 * - active ≤ maxConcurrency；pending ≤ queueLimit；排队超限/超时/取消都拒绝而不静默丢弃；
 * - 排队任务取消时立即从队列移除，不再启动；已启动任务超时后结果被丢弃但计数最终收敛；
 * - 每个任务从入队开始计时（含排队等待），保证请求级时间预算；
 * - 统计字段单调递增，供性能/自测断言（completed/failed/timedOut/cancelled/queueRejected）。
 */
import { LabelRenderError } from '../render-port.js';

/** 取消错误（客户端断开/请求取消；API 层通常直接丢弃，不返回 Problem 响应）。 */
export class LabelRenderCanceledError extends Error {
  /** 固定为 `AbortError`（与 Web 平台取消语义一致）。 */
  override readonly name = 'AbortError';

  /**
   * @param message 可读原因，不包含敏感信息。
   */
  constructor(message = '渲染已取消') {
    super(message);
  }
}

/** 执行器配置。 */
export interface LabelRenderSchedulerOptions {
  /** 同时执行的任务上限（默认 2；同步 CPU 阶段串行时主要限制为不排队风暴）。 */
  readonly maxConcurrency?: number;
  /** 排队上限（默认 64）；超过立即失败，避免请求堆积拖垮进程。 */
  readonly queueLimit?: number;
  /** 单任务默认超时（毫秒，默认 5000；从入队开始计时）。 */
  readonly timeoutMs?: number;
}

/** 执行统计。 */
export interface LabelRenderSchedulerStats {
  /** 正在执行的任务数。 */
  readonly active: number;
  /** 排队中的任务数。 */
  readonly queued: number;
  /** 成功完成数。 */
  readonly completed: number;
  /** 失败数（不含超时/取消）。 */
  readonly failed: number;
  /** 超时数。 */
  readonly timedOut: number;
  /** 取消数。 */
  readonly cancelled: number;
  /** 排队超限拒绝数。 */
  readonly queueRejected: number;
}

/** 默认并发上限（同步 canvas 绘制在进程内串行，限制并发避免排队风暴）。 */
export const DEFAULT_MAX_CONCURRENCY = 2;

/** 默认排队上限。 */
export const DEFAULT_QUEUE_LIMIT = 64;

/** 默认单任务超时（ms）。 */
export const DEFAULT_TASK_TIMEOUT_MS = 5000;

/** 单任务选项。 */
export interface LabelRenderTaskOptions {
  /** 请求取消信号（客户端断开）。 */
  readonly signal?: AbortSignal;
  /** 覆盖默认超时（毫秒，从入队开始计时）。 */
  readonly timeoutMs?: number;
}

/** 排队条目。 */
interface PendingTask {
  /** 启动任务。 */
  readonly start: () => void;
}

/** 标签渲染调度器。 */
export class LabelRenderScheduler {
  /** 并发上限。 */
  private readonly maxConcurrency: number;
  /** 排队上限。 */
  private readonly queueLimit: number;
  /** 默认超时。 */
  private readonly defaultTimeoutMs: number;
  /** 排队队列。 */
  private readonly pending: PendingTask[] = [];
  /** 当前执行数。 */
  private active = 0;
  /** 统计。 */
  private completed = 0;
  /** 统计。 */
  private failed = 0;
  /** 统计。 */
  private timedOut = 0;
  /** 统计。 */
  private cancelled = 0;
  /** 统计。 */
  private queueRejected = 0;

  /**
   * @param options 并发/排队/超时配置。
   */
  constructor(options: LabelRenderSchedulerOptions = {}) {
    this.maxConcurrency = Math.max(1, options.maxConcurrency ?? DEFAULT_MAX_CONCURRENCY);
    this.queueLimit = Math.max(0, options.queueLimit ?? DEFAULT_QUEUE_LIMIT);
    this.defaultTimeoutMs = Math.max(1, options.timeoutMs ?? DEFAULT_TASK_TIMEOUT_MS);
  }

  /**
   * 提交一个渲染任务（受并发/排队/超时/取消约束）。
   *
   * @param task 渲染任务（同步或异步；返回结果）。
   * @param options 取消信号与超时覆盖。
   * @returns 任务结果。
   * @throws LabelRenderError('render') 排队超限或超时。
   * @throws LabelRenderCanceledError 入口信号已取消或排队中被取消。
   */
  run<T>(task: () => T | Promise<T>, options: LabelRenderTaskOptions = {}): Promise<T> {
    const timeoutMs = Math.max(1, options.timeoutMs ?? this.defaultTimeoutMs);
    const signal = options.signal;
    if (signal?.aborted) {
      this.cancelled += 1;
      return Promise.reject(new LabelRenderCanceledError());
    }
    if (this.pending.length >= this.queueLimit && this.active >= this.maxConcurrency) {
      this.queueRejected += 1;
      return Promise.reject(new LabelRenderError('render', '渲染任务繁忙，请稍后重试'));
    }

    return new Promise<T>((resolve, reject) => {
      let settled = false;
      let timer: NodeJS.Timeout | undefined;
      let abortListener: (() => void) | undefined;

      /** 结束（只生效一次；清理定时器与取消监听）。 */
      const finish = (outcome: { ok: true; value: T } | { ok: false; error: unknown }): void => {
        if (settled) return;
        settled = true;
        if (timer !== undefined) clearTimeout(timer);
        if (abortListener !== undefined && signal !== undefined) signal.removeEventListener('abort', abortListener);
        if (outcome.ok) {
          resolve(outcome.value);
        } else {
          reject(outcome.error);
        }
      };

      /** 取消：排队中立即拒绝；执行中结束等待（任务本身在阶段间检查 signal）。 */
      const onAbort = (): void => {
        if (settled) return;
        this.cancelled += 1;
        const index = this.pending.indexOf(entry);
        if (index >= 0) this.pending.splice(index, 1);
        finish({ ok: false, error: new LabelRenderCanceledError() });
        this.drain();
      };

      timer = setTimeout(() => {
        if (settled) return;
        this.timedOut += 1;
        const index = this.pending.indexOf(entry);
        if (index >= 0) this.pending.splice(index, 1);
        finish({
          ok: false,
          error: new LabelRenderError('render', `渲染超时（>${timeoutMs}ms）`),
        });
        this.drain();
      }, timeoutMs);

      if (signal !== undefined) {
        abortListener = onAbort;
        signal.addEventListener('abort', abortListener, { once: true });
      }

      const entry: PendingTask = {
        start: () => {
          if (settled) {
            this.drain();
            return;
          }
          this.active += 1;
          Promise.resolve()
            .then(() => task())
            .then(
              (value) => {
                this.completed += 1;
                finish({ ok: true, value });
              },
              (error: unknown) => {
                this.failed += 1;
                finish({ ok: false, error });
              },
            )
            .finally(() => {
              this.active -= 1;
              this.drain();
            });
        },
      };
      if (this.active < this.maxConcurrency) {
        entry.start();
      } else {
        this.pending.push(entry);
      }
    });
  }

  /** 启动下一个排队任务（内部）。 */
  private drain(): void {
    while (this.active < this.maxConcurrency && this.pending.length > 0) {
      const next = this.pending.shift();
      next?.start();
    }
  }

  /** 读取统计。 */
  stats(): LabelRenderSchedulerStats {
    return {
      active: this.active,
      queued: this.pending.length,
      completed: this.completed,
      failed: this.failed,
      timedOut: this.timedOut,
      cancelled: this.cancelled,
      queueRejected: this.queueRejected,
    };
  }
}

/**
 * 让出一次事件循环（批量渲染每 10 页调用，保证 `/readyz` 等轻量请求不被长批次饿死）。
 *
 * @returns 在下一轮事件循环（check 阶段）resolve。
 */
export function yieldEventLoop(): Promise<void> {
  return new Promise<void>((resolve) => {
    setImmediate(resolve);
  });
}
