/**
 * 提醒扫描服务：按家庭时区生成站内提醒通知（`notify.reminder.scan` 的核心实现）。
 *
 * 职责：
 * - `listDueFamilies`：找出存在启用提醒规则且到扫描时间的家庭（任务宿主逐家庭开家庭作用域事务）；
 * - `scanFamily`：读取家庭设置与提醒规则开关，计算本地日窗口与 dismiss 免打扰窗口，
 *   对待归位/低库存/临期/过期条件生成幂等通知（去重键 `kind:family:<本地日>`），并推进
 *   `reminders.last_run_at/next_run_at`；
 * - 低库存/临期/过期依赖注入的库存计数端口；端口未注入时**只产生 inbox 提醒**
 *   并在结果中计入跳过，不伪造库存数据。
 *
 * 权威文档：`docs/architecture/implementation/data-and-api.md` §7.13（去重键与免打扰窗口、阈值单一来源）、
 * §4.7（notifications/reminders DDL）；`docs/architecture/backend/jobs-and-events.md` §定时器；
 * ADR-110（站内提醒）、ADR-147（不用 SSE 推送业务数据失效）。
 *
 * 约束：扫描幂等（唯一索引 + 本地日窗口）；单家庭内串行；不修改其他模块数据；
 * 提醒的阈值/窗口只读家庭设置，不在 `reminders.rule` 重复存储。
 *
 * 维护归属：通知与提醒。
 */
import type { SqlExecutor } from '../../db/query.js';
import { listDueReminderFamilyIds, listReminderRows, markRemindersScanned, selectFamilySettings } from './repository.js';
import { hasRecentDismissed } from './repository.js';
import type { NotificationService } from './notification-service.js';
import type { ReminderService } from './reminder-service.js';
import type { NotifyInboxPort, NotifyInventoryPort, ScanFamilyResult } from './types.js';

/** 扫描窗口默认跳过天数（家庭设置缺省时的兜底；与 shared 默认 7 一致）。 */
const DEFAULT_DISMISS_QUIET_DAYS = 7;

/** 扫描推进的下次运行间隔（自然日节律；窗口索引仍按家庭本地日计算）。 */
const SCAN_INTERVAL_MS = 24 * 60 * 60 * 1_000;

/** 单次扫描家庭上限（保护 Worker 单并发与长事务预算）。 */
export const MAX_FAMILIES_PER_SCAN = 50;

/** 扫描服务构造选项。 */
export interface ReminderScanServiceOptions {
  /** 通知服务（写入通知）。 */
  readonly notifications: NotificationService;
  /** 提醒规则服务（扫描前补齐家庭默认规则；省略时只扫描已存在规则）。 */
  readonly reminders?: ReminderService;
  /** 待归位物品计数端口（items 模块实现）。 */
  readonly inbox: NotifyInboxPort;
  /** 库存派生计数端口（inventory 模块实现；未就绪时省略）。 */
  readonly inventory?: NotifyInventoryPort;
  /** 时钟注入（测试确定性）；默认系统时钟。 */
  readonly clock?: () => Date;
}

/** 本地日窗口键（`YYYY-MM-DD`，家庭时区）。 */
function localDateKey(now: Date, timezone: string): string {
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: timezone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(now);
  } catch {
    return now.toISOString().slice(0, 10);
  }
}

/** 单个候选提醒的生成描述。 */
interface ReminderCandidate {
  readonly kind: 'low_stock' | 'expiring' | 'expired' | 'inbox';
  readonly count: number;
  readonly title: string;
  readonly body: string;
}

/** 提醒扫描服务。 */
export class ReminderScanService {
  private readonly notifications: NotificationService;
  private readonly reminders: ReminderService | undefined;
  private readonly inbox: NotifyInboxPort;
  private readonly inventory: NotifyInventoryPort | undefined;
  private readonly clock: () => Date;

  /**
   * @param options 通知服务、计数端口与时钟。
   */
  public constructor(options: ReminderScanServiceOptions) {
    this.notifications = options.notifications;
    this.reminders = options.reminders;
    this.inbox = options.inbox;
    this.inventory = options.inventory;
    this.clock = options.clock ?? (() => new Date());
  }

  /**
   * 列出到期待扫描的家庭。
   *
   * @param executor 系统事务/池执行器。
   * @param now 当前时刻。
   * @param limit 家庭数量上限（默认 {@link MAX_FAMILIES_PER_SCAN}）。
   * @returns 家庭 id 列表。
   */
  public async listDueFamilies(
    executor: SqlExecutor,
    now: Date = this.clock(),
    limit: number = MAX_FAMILIES_PER_SCAN,
  ): Promise<string[]> {
    return listDueReminderFamilyIds(executor, now, limit);
  }

  /**
   * 扫描单个家庭（在家庭作用域事务内调用；幂等）。
   *
   * @param executor 家庭作用域事务执行器。
   * @param familyId 家庭 id。
   * @param now 当前时刻（测试注入）。
   * @returns 扫描结果（新建/跳过数量）。
   */
  public async scanFamily(
    executor: SqlExecutor,
    familyId: string,
    now: Date = this.clock(),
  ): Promise<ScanFamilyResult> {
    const family = await selectFamilySettings(executor, familyId);
    if (family === null) {
      return { familyId, created: 0, skipped: 0 };
    }
    const { settings, timezone } = family;
    await this.reminders?.ensureDefaults(executor, familyId, now, settings);
    const reminderRows = await listReminderRows(executor, familyId);
    const enabledTypes = new Set(reminderRows.filter((row) => row.enabled).map((row) => row.type));
    const windowKey = localDateKey(now, timezone);
    const dismissQuietDays = settings.notifications.dismissQuietDays ?? DEFAULT_DISMISS_QUIET_DAYS;
    const quietSince = new Date(now.getTime() - dismissQuietDays * SCAN_INTERVAL_MS);

    const candidates: ReminderCandidate[] = [];
    if (settings.notifications.inbox && enabledTypes.has('inbox')) {
      const count = await this.inbox.countInbox(familyId);
      if (count > 0) {
        candidates.push({
          kind: 'inbox',
          count,
          title: '有待归位的物品',
          body: `共有 ${count} 件物品待归位，去整理一下。`,
        });
      }
    }

    let skipped = 0;
    if (this.inventory !== undefined) {
      const counts = await this.inventory.counts(familyId);
      if (settings.notifications.lowStock && enabledTypes.has('low_stock') && counts.lowStock > 0) {
        candidates.push({
          kind: 'low_stock',
          count: counts.lowStock,
          title: '有物品库存偏低',
          body: `共有 ${counts.lowStock} 件物品库存低于提醒阈值。`,
        });
      }
      if (settings.notifications.expiring && enabledTypes.has('expiring') && counts.expiring > 0) {
        candidates.push({
          kind: 'expiring',
          count: counts.expiring,
          title: '有物品即将过期',
          body: `共有 ${counts.expiring} 件物品/批次临近有效期（含已过期）。`,
        });
      }
      if (settings.notifications.expiring && enabledTypes.has('expired') && counts.expired > 0) {
        candidates.push({
          kind: 'expired',
          count: counts.expired,
          title: '有物品已过期',
          body: `共有 ${counts.expired} 件物品/批次已过有效期，请检查。`,
        });
      }
    } else {
      // 库存读模型未注入：显式计入跳过，不伪造低库存/临期数据。
      skipped += ['low_stock', 'expiring', 'expired'].filter((kind) => enabledTypes.has(kind as never)).length;
    }
    let created = 0;
    for (const candidate of candidates) {
      if (dismissQuietDays > 0 && (await hasRecentDismissed(executor, { familyId, kind: candidate.kind, since: quietSince }))) {
        skipped += 1;
        continue;
      }
      const row = await this.notifications.create(executor, {
        familyId,
        memberId: null,
        kind: candidate.kind,
        title: candidate.title,
        body: candidate.body,
        targetType: candidate.kind === 'inbox' ? 'items' : null,
        targetId: null,
        dedupeKey: `${candidate.kind}:family:${windowKey}`,
        createdAt: now,
      });
      if (row === null) {
        skipped += 1;
      } else {
        created += 1;
      }
    }

    await markRemindersScanned(executor, familyId, now, new Date(now.getTime() + SCAN_INTERVAL_MS));
    return { familyId, created, skipped };
  }
}

/** 创建提醒扫描服务。 */
export function createReminderScanService(options: ReminderScanServiceOptions): ReminderScanService {
  return new ReminderScanService(options);
}
