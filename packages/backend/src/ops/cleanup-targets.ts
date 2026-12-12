/**
 * `ops.cleanup` 清理目标唯一事实源。
 *
 * 职责：定义已实现且必须被每日定时器编排的清理目标集合；定时器 payload、Worker handler 的
 * 目标校验、测试与文档全部从本常量派生，禁止各自维护第二份清单。
 *
 * 约束：
 * - 新增/删除清理目标必须同时修改本常量与 handler 实现，并让“编排完整性”测试通过；
 * - 定时器 payload 必须包含全部目标（历史回归：只编排 5/9，`lifecycle-expired`/`auth-pair`/
 *   `auth-throttle`/`items-trash` 永不执行，过期会话与回收站物品无界堆积）；
 * - `admin-import`/`export-retention` 闭合管理台 owner 文件引用生命周期，`items-trash`/
 *   `spaces-trash` 执行回收站到期物理删除，`family-deletion` 执行注销冷静期到期家庭删除；
 *   `notifications-retention`/`audit-retention`/`history-retention`/`render-retention` 执行
 *   通知、审计、历史记录（移动/流水/借还/AI 用量/purged 文件行）与客户端渲染终态对象的保留期清理；
 *   `model-library` 清理模型库工作台终态操作数据（终态 run 90 天、target/batch 30 天，清 run 先
 *   置空 revision 的 `registered_by_run_id`，清 target 先删其 run，清 batch 只置空 target.batch_id）；
 *   新增目标只能追加在既有目标之后（执行顺序即危险度顺序）。
 * - handler 对未知目标或缺装配端口**显式失败**（不静默 skipped），保证编排失守可观测。
 *
 * 权威文档：`docs/architecture/backend/jobs-and-events.md` §6；
 * `docs/progress/garbage-data-red-team-087.md` §4.2 G-01。
 *
 * 维护归属：平台域后端（backend-platform）。
 */

/** 已实现且必须每日编排的清理目标（顺序即执行顺序）。 */
export const OPS_CLEANUP_TARGETS = [
  'media-expired',
  'media-references',
  'jobs-retention',
  'runs-retention',
  'idempotency-retention',
  'auth-throttle',
  'auth-pair',
  'lifecycle-expired',
  'admin-import',
  'export-retention',
  'items-trash',
  'spaces-trash',
  'family-deletion',
  'notifications-retention',
  'audit-retention',
  'history-retention',
  'render-retention',
  'model-library',
] as const;

/** 清理目标类型。 */
export type OpsCleanupTarget = (typeof OPS_CLEANUP_TARGETS)[number];

/** 目标集合（只读；校验用）。 */
export const OPS_CLEANUP_TARGET_SET: ReadonlySet<string> = new Set(OPS_CLEANUP_TARGETS);

/**
 * 判断字符串是否为已实现的清理目标。
 *
 * @param value 待判定值。
 * @returns 是已登记目标时返回 true（类型收窄）。
 */
export function isOpsCleanupTarget(value: string): value is OpsCleanupTarget {
  return OPS_CLEANUP_TARGET_SET.has(value);
}

/**
 * 校验调度 payload 中声明的目标集合。
 *
 * @remarks 定时器必须传入全部目标；手工重放允许子集，但未知目标一律拒绝（fail-closed），
 * 避免拼错目标名被静默跳过。
 *
 * @param payload `ops.cleanup` 任务 payload。
 * @returns 去重后的目标列表（保持声明顺序）；payload 未声明 targets 时返回全部目标。
 * @throws {Error} 声明了未知目标时抛出（由 handler 转为不可重试任务失败）。
 */
export function resolveOpsCleanupTargets(payload: unknown): readonly OpsCleanupTarget[] {
  const declared =
    typeof payload === 'object' && payload !== null && Array.isArray((payload as { targets?: unknown }).targets)
      ? ((payload as { targets: unknown[] }).targets.filter(
          (value): value is string => typeof value === 'string',
        ) as string[])
      : [];
  if (declared.length === 0) {
    return [...OPS_CLEANUP_TARGETS];
  }
  const unknown = declared.filter((target) => !isOpsCleanupTarget(target));
  if (unknown.length > 0) {
    throw new Error(`ops.cleanup 声明了未实现的清理目标：${unknown.join(',')}`);
  }
  return OPS_CLEANUP_TARGETS.filter((target) => declared.includes(target));
}
