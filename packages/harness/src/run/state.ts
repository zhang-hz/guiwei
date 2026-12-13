/**
 * Run 状态机辅助：复用共享迁移表，区分运行时与生产 Run 的合法迁移。
 *
 * 职责：在 Harness 内统一校验 Run 状态迁移；运行时 Run 只允许 `running → done|failed|canceled`，
 * 生产 Run 走共享 `RUN_TRANSITIONS`（含 `queued → canceled` 与 `waiting_human` 往返）。
 *
 * 权威文档：`docs/architecture/implementation/model-and-ai.md` §3.5「Run 生命周期」；
 * 共享迁移表定义见 `packages/shared/src/state-machines.ts`（`RUN_TRANSITIONS`）。
 *
 * 约束：未登记迁移一律非法；Harness 不得在状态机之外私加例外。
 *
 * 维护归属：AI Harness 与网关（backend-platform）。
 */
import type { RunKind, RunStatus } from '@guiwei/shared';
import { canTransition, RUN_TRANSITIONS } from '@guiwei/shared';

/** Run 终态集合。 */
const TERMINAL_STATUSES: ReadonlySet<RunStatus> = new Set<RunStatus>(['done', 'failed', 'canceled']);

/** 运行时 Run 允许的迁移：只有 `running` 起点，终态不可逆。 */
const RUNTIME_TRANSITIONS: Readonly<Record<RunStatus, readonly RunStatus[]>> = {
  queued: [],
  running: ['done', 'failed', 'canceled'],
  waiting_human: [],
  done: [],
  failed: [],
  canceled: [],
};

/**
 * 判断 Run 状态是否为终态。
 *
 * @param status Run 状态。
 * @returns 终态返回 `true`。
 */
export function isTerminalRunStatus(status: RunStatus): boolean {
  return TERMINAL_STATUSES.has(status);
}

/**
 * 判断一次 Run 状态迁移是否合法。
 *
 * @param kind Run 类型。
 * @param from 起始状态。
 * @param to 目标状态。
 * @returns 迁移合法返回 `true`；同状态自迁移按非法处理。
 */
export function canTransitionRun(kind: RunKind, from: RunStatus, to: RunStatus): boolean {
  return canTransition(kind === 'runtime' ? RUNTIME_TRANSITIONS : RUN_TRANSITIONS, from, to);
}

/**
 * 校验 Run 状态迁移；非法时抛错（属于 Harness/Host 协作缺陷，不进入对外响应）。
 *
 * @param kind Run 类型。
 * @param from 起始状态。
 * @param to 目标状态。
 * @throws {@link Error} 迁移非法时抛出；消息只含状态名。
 */
export function assertRunTransition(kind: RunKind, from: RunStatus, to: RunStatus): void {
  if (!canTransitionRun(kind, from, to)) {
    throw new Error(`非法 Run 状态迁移：${kind} ${from} → ${to}`);
  }
}
