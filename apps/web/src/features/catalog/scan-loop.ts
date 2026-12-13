/**
 * 实时扫码循环：节流、防重入、去重与成功回调。
 *
 * 循环只负责调度「取一帧 → 解码 → 得到规范化条码」，不接触相机或 DOM，因此可以在
 * 纯 Node 环境用假定时器验证：扫描间隔、上一帧未完成时跳过、识别成功立即停止、
 * 同一码在去重窗口内不重复回调、单帧失败不终止循环。
 *
 * 识别成功后循环立即停止（微信式：成功即定格并进入结果卡），由页面在「重新扫描」时
 * 新建循环；`dedupeWindowMs` 用于避免同一码在停止前被排队帧重复上报。
 */

/** 扫码循环依赖。 */
export interface ScanLoopOptions {
  /** 扫描一帧；返回规范化条码，未识别/非商品码返回 null。 */
  scanOnce: () => Promise<string | null>;
  /** 首次识别到条码时回调（调用前循环已停止）。 */
  onDetected: (barcode: string) => void;
  /** 扫描间隔（毫秒），默认 220ms；过小会占满主线程。 */
  intervalMs?: number;
  /** 同一码的去重窗口（毫秒），默认 1500ms。 */
  dedupeWindowMs?: number;
  /** 时钟（测试注入）。 */
  now?: () => number;
}

/** 扫码循环控制器。 */
export interface ScanLoop {
  /** 启动循环（重复调用无副作用）。 */
  start(): void;
  /** 停止循环；在途扫描完成后不再回调。 */
  stop(): void;
  /** 是否正在运行。 */
  readonly running: boolean;
}

/** 上一次接受的条码与时间。 */
interface AcceptedBarcode {
  code: string;
  at: number;
}

/** 默认扫描间隔：约 4.5 帧/秒，兼顾识别速度与解码 CPU。 */
export const DEFAULT_SCAN_INTERVAL_MS = 220;
/** 默认去重窗口。 */
export const DEFAULT_SCAN_DEDUPE_MS = 1500;

/**
 * 判断新识别结果是否应被接受。
 *
 * @param last 上一次接受的条码（无则接受）。
 * @param code 本次识别结果。
 * @param now 当前时间（毫秒）。
 * @param windowMs 同一码的去重窗口。
 */
export function shouldAcceptBarcode(
  last: AcceptedBarcode | null,
  code: string,
  now: number,
  windowMs: number,
): boolean {
  if (!last) return true;
  if (last.code !== code) return true;
  return now - last.at >= windowMs;
}

/** 创建扫码循环。 */
export function createScanLoop(options: ScanLoopOptions): ScanLoop {
  const intervalMs = Math.max(50, options.intervalMs ?? DEFAULT_SCAN_INTERVAL_MS);
  const dedupeWindowMs = Math.max(0, options.dedupeWindowMs ?? DEFAULT_SCAN_DEDUPE_MS);
  const now = options.now ?? Date.now;
  let timer: ReturnType<typeof setInterval> | null = null;
  let running = false;
  let busy = false;
  let lastAccepted: AcceptedBarcode | null = null;

  const stop = () => {
    running = false;
    if (timer !== null) {
      clearInterval(timer);
      timer = null;
    }
  };

  const tick = () => {
    // 上一帧解码未完成时跳过本轮，避免解码任务堆积、主线程抖动。
    if (!running || busy) return;
    busy = true;
    void options
      .scanOnce()
      .then((code) => {
        if (!running || !code) return;
        const at = now();
        if (!shouldAcceptBarcode(lastAccepted, code, at, dedupeWindowMs)) return;
        lastAccepted = { code, at };
        // 成功即停止：回调期间页面会切到解析/结果态，不应继续消耗相机帧。
        stop();
        options.onDetected(code);
      })
      .catch(() => {
        // 单帧解码失败（模糊/没有码）属于常态，下一轮继续。
      })
      .finally(() => {
        busy = false;
      });
  };

  return {
    start() {
      if (running) return;
      running = true;
      timer = setInterval(tick, intervalMs);
    },
    stop,
    get running() {
      return running;
    },
  };
}

/** 去重器：同一内容在窗口内只接受一次（用于扫码页的非商品码提示）。 */
export interface BarcodeDedupe {
  /** 接受则返回 true 并记录时间；窗口内重复返回 false。 */
  accept(barcode: string): boolean;
  /** 清空记录。 */
  reset(): void;
}

/**
 * 创建按内容去重的接受器。
 *
 * @param windowMs 去重窗口（毫秒），默认 2000ms。
 * @param now 时钟（测试注入）。
 */
export function createBarcodeDedupe(
  windowMs = 2000,
  now: () => number = Date.now,
): BarcodeDedupe {
  let last: AcceptedBarcode | null = null;
  return {
    accept(barcode: string): boolean {
      const at = now();
      if (!shouldAcceptBarcode(last, barcode, at, windowMs)) return false;
      last = { code: barcode, at };
      return true;
    },
    reset() {
      last = null;
    },
  };
}
