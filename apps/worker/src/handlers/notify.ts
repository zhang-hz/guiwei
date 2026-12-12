/**
 * 通知模块 Worker handler 与定时器：`notify.reminder.scan`。
 *
 * 职责：
 * - handler：系统作用域任务列出到期家庭 → 经 `withSystemFamilyTransaction` 逐家庭开家庭作用域
 *   事务执行扫描（生成 inbox/库存提醒）；家庭作用域使用该家庭 owner 快照，
 *   上报 `scanning/persisting` 阶段进度；任务幂等键由定时器给出（`type + 时间片`）；
 * - scheduler：到点只做幂等入队（backend.md §7.6），不做业务处理；触发周期默认每日一次。
 *
 * 权威文档：`docs/architecture/implementation/backend.md` §7.5–§7.6（handler/定时器契约）；
 * `docs/architecture/implementation/data-and-api.md` §7.13（提醒扫描与去重窗口）。
 *
 * 约束：handler 只经 notify service 写数据；不跨模块直写表；扫描任务进度经既有
 * `GET /jobs/:id/events` 观察（ADR-147：不新增业务数据 SSE）。
 *
 * 维护归属：通知与提醒。
 */
import type {
  JobHandler,
  JobHandlerContext,
  JobHandlerResult,
  JobsService,
  NotifyServices,
  SystemTx,
  UnitOfWork,
  WorkerSchedulerDefinition,
} from '@guiwei/backend';

/** 通知 handler 构造选项。 */
export interface NotifyHandlerOptions {
  /** 通知域服务集合（组合根装配）。 */
  readonly services: NotifyServices;
  /** 时钟注入（测试确定性）；默认系统时钟。 */
  readonly now?: () => Date;
}

/** 扫描定时器周期：每日一次（自然日窗口）。 */
export const REMINDER_SCAN_INTERVAL_MS = 24 * 60 * 60 * 1_000;

/**
 * 创建 `notify.reminder.scan` handler。
 *
 * @param options 通知域服务与时钟。
 * @returns Worker 任务 handler。
 */
export function createNotifyScanHandler(options: NotifyHandlerOptions): JobHandler {
  return async (context: JobHandlerContext): Promise<JobHandlerResult> => {
    const now = options.now?.() ?? new Date();
    await context.progress({ stage: 'scanning', progress: 10, message: '扫描到期提醒' });
    const families = await context.withTransaction(async (tx) =>
      options.services.scan.listDueFamilies(tx, now),
    );
    let created = 0;
    let skipped = 0;
    for (const [index, familyId] of families.entries()) {
      // 扫描任务是系统任务（family_id=NULL），逐家庭 fan-out 必须使用系统家庭作用域入口；
      // 家庭任务不得借此入口写其它家庭（Worker 上下文拒绝）。
      const result = await context.withSystemFamilyTransaction(familyId, async (tx) =>
        options.services.scan.scanFamily(tx, familyId, now),
      );
      created += result.created;
      skipped += result.skipped;
      const progress = Math.min(90, 10 + Math.round(((index + 1) / families.length) * 80));
      await context.progress({
        stage: 'persisting',
        progress,
        message: `已扫描 ${index + 1}/${families.length} 个家庭`,
      });
    }
    await context.progress({ stage: 'persisting', progress: 95, message: '提醒扫描完成' });
    return { result: { families: families.length, created, skipped } };
  };
}

/** 定时器构造选项。 */
export interface NotifySchedulerOptions {
  /** 任务服务（入队扫描任务）。 */
  readonly jobs: JobsService;
  /** 事务边界（定时器以系统短事务入队）。 */
  readonly uow: UnitOfWork;
  /** 触发周期覆盖（测试/运维；默认 {@link REMINDER_SCAN_INTERVAL_MS}）。 */
  readonly intervalMs?: number;
}

/**
 * 创建提醒扫描定时器（到点幂等入队 `notify.reminder.scan`）。
 *
 * @param options 任务服务、事务边界与周期。
 * @returns 定时器定义列表。
 */
export function createNotifySchedulers(
  options: NotifySchedulerOptions,
): readonly WorkerSchedulerDefinition[] {
  const intervalMs = options.intervalMs ?? REMINDER_SCAN_INTERVAL_MS;
  return [
    {
      id: 'notify.reminder.scan',
      intervalMs,
      async enqueue(context): Promise<void> {
        await options.uow.runSystem({ requestId: `scheduler:${context.slotKey}` }, async (tx) => {
          await options.jobs.enqueue(tx as SystemTx, {
            type: 'notify.reminder.scan',
            payload: { slotKey: context.slotKey },
            idempotencyKey: context.idempotencyKey,
            maxAttempts: 2,
          });
        });
      },
    },
  ];
}

/**
 * 创建通知 handler 注册项。
 *
 * @param options 通知域服务与时钟。
 * @returns Worker handler 注册项列表。
 */
export function createNotifyHandlerEntries(
  options: NotifyHandlerOptions,
): ReadonlyArray<readonly ['notify.reminder.scan', JobHandler]> {
  return [['notify.reminder.scan', createNotifyScanHandler(options)]];
}
