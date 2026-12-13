/**
 * 可注入时钟。
 *
 * 用途：所有与时间相关的断言（临期、过期、会话有效期、提醒窗口）必须使用注入时钟，
 * 不允许通过 `sleep` 等待真实时间推进，否则测试既慢又不稳定。
 *
 * 边界：夹具只提供时间源，不实现业务时间语义（时区、日历规则由领域函数负责）。
 * 固定时钟用于确定性断言；手动时钟用于「推进时间后重算派生值」的用例。
 */

/** 时间源契约：业务代码只依赖该接口，测试提供固定或手动实现。 */
export interface Clock {
  now(): Date;
}

/** 手动时钟：在固定起点上显式推进或跳转，便于测试时间窗口逻辑。 */
export interface ManualClock extends Clock {
  /** 推进指定毫秒数，返回新的当前时间。 */
  advance(milliseconds: number): Date;
  /** 跳到指定 ISO 时间。 */
  set(isoTimestamp: string): Date;
}

function parseTimestamp(isoTimestamp: string): number {
  const timestamp = Date.parse(isoTimestamp);
  if (Number.isNaN(timestamp)) {
    throw new Error(`无法解析的 ISO 时间：${isoTimestamp}`);
  }
  return timestamp;
}

/** 创建固定起点的可手动推进时钟；默认起点为固定的确定性时间。 */
export function createManualClock(startIso = '2026-01-01T00:00:00.000Z'): ManualClock {
  let current = parseTimestamp(startIso);
  return {
    now() {
      return new Date(current);
    },
    advance(milliseconds: number) {
      if (!Number.isFinite(milliseconds)) throw new Error('advance 需要有限毫秒数');
      current += milliseconds;
      return new Date(current);
    },
    set(isoTimestamp: string) {
      current = parseTimestamp(isoTimestamp);
      return new Date(current);
    },
  };
}

/** 系统时钟：生产代码的默认实现，测试中只应在与时间无关的场景使用。 */
export const systemClock: Clock = {
  now: () => new Date(),
};
