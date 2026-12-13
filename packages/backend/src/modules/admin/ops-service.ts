/**
 * 管理台「运维中心」服务：只读状态聚合 + 有限一键操作队列 + 失败重放。
 *
 * 职责：
 * - `getStatus`：经宿主控制代理读取 `ops status --write` 的脱敏投影，映射为
 *   `AdminOpsStatus`；备份/发布/证书/系统/队列各区块独立降级——状态文件缺失、
 *   区块缺失或字段非法时该区块返回 `null` 并追加中文 `warnings`，**不返回 500、
 *   不伪造成功、不暴露主机路径/密钥/备份凭据**；
 * - `createAction`：把 owner 的白名单动作（backup/verify/gc/cert-renew）转换为
 *   `backup.start/backup.verify/ops.gc/certificate.renew`，写审计意图后经代理原子
 *   入队；同 action 已排队/运行中返回 409；代理不可用返回 503；
 * - `replayOf`：只允许重放已失败且动作一致的请求；新请求独立 id、独立审计；
 * - `getAction`：经代理按内部 `opreq_<uuid>` 查询结果/排队/近期摘要；确证不存在
 *   才返回 404，代理故障返回 503。
 *
 * 边界：
 * - 不执行备份/发布/恢复/证书等动作，也不拼接任意命令；动作参数由宿主 agent 的
 *   allowlist 决定，Web 只声明动作类型；
 * - 不直接读写宿主队列/状态文件（ADR-179：API 容器不挂载 root 控制目录）；
 * - 不写业务数据库（审计写 `audit_logs` 是唯一数据库副作用）；不读 `process.env`
 *   （路径与 UoW 由组合根注入）；
 * - requestId 只接受 UUID 正则，内部 id 由固定前缀拼接，杜绝路径穿越。
 *
 * 权威文档：`docs/architecture/operations/control-plane-design.md` §3.4（代理/队列协议）、
 * `docs/architecture/implementation/data-and-api.md` §7.16。
 *
 * 维护归属：管理与运维。
 */
import { randomUUID } from 'node:crypto';

import type { AdminOpsAction, AdminOpsActionRequest, AdminOpsStatus } from '@guiwei/shared';

import type { FamilyScope } from '../../db/scope.js';
import type { UnitOfWork } from '../../db/uow.js';
import { insertAdminAudit } from './admin-repository.js';
import { AdminDomainError, adminNotFound, adminStateConflict, adminValidationFailed } from './errors.js';
import {
  OPS_ACTION_OPERATIONS,
  OPS_OPERATION_ACTIONS,
  OPS_REQUEST_TTL_SECONDS,
  isOpsActionKind,
  isOpsHostConflictError,
  isOpsHostNotFoundError,
  isOpsHostUnavailableError,
  toInternalRequestId,
  toPublicRequestId,
  type OpsActionKind,
  type OpsHostPort,
  type OpsOperation,
} from './ops-host.js';

/** 操作生命周期状态枚举。 */
const OPS_ACTION_STATUSES = ['queued', 'running', 'succeeded', 'failed'] as const;

/** 操作生命周期状态字面量联合。 */
type OpsActionStatusValue = (typeof OPS_ACTION_STATUSES)[number];

/** 备份/校验/演练结果状态枚举。 */
const OPS_RESULT_STATUSES = ['ok', 'failed', 'unknown'] as const;

/** UUID 形态校验：只接受标准 36 位小写 UUID，作为防路径穿越的最后一道闸。 */
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;

/** 告警条数/长度上限（与契约 `warnings` ≤20 条、每条 ≤200 字符一致）。 */
const MAX_WARNINGS = 20;
const MAX_WARNING_LENGTH = 200;

/** 最近操作记录上限（与契约 `actions.recent` ≤10 一致）。 */
const MAX_RECENT_ACTIONS = 10;

/** 单条结果说明上限（与契约 `message` ≤500 一致）。 */
const MAX_MESSAGE_LENGTH = 500;

/** 运维中心服务选项。 */
export interface OpsServiceOptions {
  /** 宿主控制端口（生产为 Unix socket 代理；测试可注入内存实现）。 */
  readonly host: OpsHostPort;
  /** 事务边界（仅用于写一键操作审计）。 */
  readonly uow: UnitOfWork;
  /** 可注入时钟（测试确定性）；默认系统时钟。 */
  readonly clock?: () => Date;
}

/** 一键操作审计入参。 */
export interface OpsActionMeta {
  /** HTTP 请求链路 id（审计 `request_id` 与日志关联）。 */
  readonly requestId: string;
}

/** 运维中心服务。 */
export class OpsService {
  private readonly host: OpsHostPort;

  private readonly uow: UnitOfWork;

  private readonly clock: () => Date;

  /**
   * @param options 宿主控制端口、事务边界与时钟。
   */
  public constructor(options: OpsServiceOptions) {
    this.host = options.host;
    this.uow = options.uow;
    this.clock = options.clock ?? (() => new Date());
  }

  /**
   * 读取并映射运维中心聚合状态（各区块独立降级，不抛 500）。
   *
   * @returns 契约 `AdminOpsStatus`。
   */
  public async getStatus(): Promise<AdminOpsStatus> {
    const now = this.clock();
    const warnings: string[] = [];
    let snapshot;
    try {
      snapshot = await this.host.getStatus();
    } catch {
      snapshot = {
        available: false,
        reason: null,
        status: null,
        pending: null,
        pendingOperations: new Set<OpsOperation>(),
      };
      warnings.push('运维控制代理不可用：无法确认备份/发布/证书/系统状态，请检查控制代理单元与队列权限');
    }

    let source: Record<string, unknown> | null = null;
    if (snapshot.available) {
      if (isRecord(snapshot.status)) source = snapshot.status;
      else warnings.push('运维状态文件格式无效：顶层不是 JSON 对象');
    } else if (snapshot.reason === 'missing') {
      warnings.push(
        '运维状态文件缺失：无法确认备份/发布/证书/系统状态，请检查 ops status 定时任务与控制代理',
      );
    } else if (snapshot.reason === 'invalid') {
      warnings.push('运维状态文件不可读或格式无效：无法确认备份/发布/证书/系统状态');
    } else {
      warnings.push('运维状态不可用：无法确认备份/发布/证书/系统状态');
    }

    const generatedAt = source === null ? null : parseTimestamp(readField(source, 'generatedAt', 'generated_at'));
    if (source !== null && generatedAt === null) {
      warnings.push('状态生成时间缺失或非法，已按当前时间展示');
    }
    const generatedAtValue = generatedAt ?? now.toISOString();

    const backup = this.mapBackup(source === null ? undefined : readField(source, 'backup'), warnings);
    const releases = this.mapReleases(source === null ? undefined : readField(source, 'releases', 'site'), warnings);
    const certificate = this.mapCertificate(
      source === null ? undefined : readField(source, 'certificate', 'cert', 'cdn'),
      warnings,
    );
    const system = this.mapSystem(source === null ? undefined : readField(source, 'system'), warnings);

    const queueAvailable = snapshot.pending !== null;
    if (!queueAvailable) {
      warnings.push('运维操作队列不可读：无法确认排队中的一键操作');
    }
    const recent = source === null ? [] : this.mapRecentActions(readField(source, 'actions'), warnings);
    const running =
      source === null ? [] : this.mapRunningActions(readField(source, 'actions'), warnings);
    const actions: AdminOpsStatus['actions'] = queueAvailable
      ? { pending: snapshot.pending ?? 0, recent, ...(running.length === 0 ? {} : { running }) }
      : null;

    if (source !== null) {
      if (backup === null) warnings.push('备份与恢复状态缺失：无法确认最近备份/校验/演练');
      if (releases === null) warnings.push('发布版本状态缺失：无法确认当前版本与回滚点');
      if (certificate === null) warnings.push('证书状态缺失：无法确认 CDN 证书有效期');
      if (system === null) warnings.push('系统状态缺失：无法确认磁盘与定时器状态');
      this.collectHealthWarnings({ backup, certificate, system }, warnings);
      const fileWarnings = sanitizeWarnings(readField(source, 'warnings'));
      warnings.push(...fileWarnings);
    }

    return {
      generatedAt: generatedAtValue,
      backup,
      releases,
      certificate,
      system,
      actions,
      warnings: normalizeWarnings(warnings),
    };
  }

  /**
   * 提交一键运维操作（owner）：校验重放、写审计意图、经代理入队。
   *
   * @param scope 家庭作用域（审计的操作者/家庭）。
   * @param input 动作白名单请求（可带 `replayOf`）。
   * @param meta HTTP 请求链路 id。
   * @returns 已排队的操作状态（HTTP 202 响应体）。
   * @throws {AdminDomainError} 代理不可用 503 `NOT_READY`；同动作排队/运行中 409；重放非法 409/422。
   */
  public async createAction(
    scope: FamilyScope,
    input: AdminOpsActionRequest,
    meta: OpsActionMeta,
  ): Promise<AdminOpsAction> {
    const action = input.action;
    const operation = OPS_ACTION_OPERATIONS[action];
    if (input.replayOf !== undefined) {
      await this.assertReplayable(input.replayOf, action);
    }

    let snapshot;
    try {
      snapshot = await this.host.getStatus();
    } catch {
      throw this.notReady('运维控制代理不可用：无法提交通知，请稍后重试或改用 ops CLI');
    }
    if (snapshot.pending === null) {
      throw this.notReady('运维操作队列不可用：请检查 ops bootstrap 与控制代理');
    }
    if (snapshot.pendingOperations.has(operation)) {
      throw adminStateConflict('该动作已在排队或执行中，请稍后重试');
    }

    const publicRequestId = randomUUID();
    const internalRequestId = toInternalRequestId(publicRequestId);
    const requestedAt = this.clock();
    const expiresAt = new Date(requestedAt.getTime() + OPS_REQUEST_TTL_SECONDS * 1000);
    const requestedBy = `usr_${scope.userId}`;

    // 审计意图无法持久化时不得提交动作（异常会让下面的代理提交不执行）。
    await this.uow.run(scope, { requestId: meta.requestId }, async (tx) => {
      await insertAdminAudit(tx, {
        familyId: scope.familyId,
        actorUserId: scope.userId,
        action: 'admin.ops.action',
        entityType: 'ops',
        entityId: publicRequestId,
        requestId: meta.requestId,
        summary: {
          action,
          operation,
          opsRequestId: publicRequestId,
          requestedBy: scope.userId,
          ...(input.replayOf === undefined ? {} : { replayOf: input.replayOf }),
        },
      });
    });

    try {
      await this.host.submit({
        requestId: internalRequestId,
        operation,
        requestedBy,
        requestedAt: requestedAt.toISOString(),
        parameters: {},
        expiresAt: expiresAt.toISOString(),
      });
    } catch (error) {
      if (isOpsHostConflictError(error)) {
        throw adminStateConflict('该动作已在排队或执行中，请稍后重试');
      }
      if (isOpsHostUnavailableError(error)) {
        throw this.notReady('运维控制代理不可用：无法确认入队，请稍后重试或改用 ops CLI');
      }
      throw error;
    }

    return {
      requestId: publicRequestId,
      action,
      status: 'queued',
      requestedAt: requestedAt.toISOString(),
      startedAt: null,
      finishedAt: null,
      message: null,
      exitCode: null,
    };
  }

  /**
   * 查询一键操作状态：结果 → 排队请求 → 状态快照近期记录。
   *
   * @param requestId 操作请求 id（公开 UUID）。
   * @returns 契约 `AdminOpsAction`。
   * @throws {AdminDomainError} requestId 非法/记录不存在（404）；代理故障（503）。
   */
  public async getAction(requestId: string): Promise<AdminOpsAction> {
    if (!UUID_PATTERN.test(requestId)) {
      throw adminNotFound('运维操作记录');
    }
    let lookup;
    try {
      lookup = await this.host.get(toInternalRequestId(requestId));
    } catch (error) {
      if (isOpsHostNotFoundError(error)) throw adminNotFound('运维操作记录');
      throw this.notReady('运维控制代理不可用：无法确认操作状态');
    }
    if (isRecord(lookup.result)) {
      const mapped = this.mapActionResult(lookup.result, requestId);
      if (mapped !== null) return mapped;
    }
    if (isRecord(lookup.request)) {
      const action = opsActionOf(readField(lookup.request, 'action')) ??
        operationActionOf(readField(lookup.request, 'operation'));
      if (action !== null) {
        return {
          requestId,
          action,
          status: 'queued',
          requestedAt: parseTimestamp(readField(lookup.request, 'requestedAt', 'requested_at')) ?? this.clock().toISOString(),
          startedAt: null,
          finishedAt: null,
          message: null,
          exitCode: null,
        };
      }
    }
    if (isRecord(lookup.recent)) {
      const match = mapRecentActionEntry(lookup.recent);
      if (match !== null) {
        return {
          requestId,
          action: match.action,
          status: match.status,
          requestedAt: match.requestedAt,
          startedAt: null,
          finishedAt: match.finishedAt,
          message: match.message,
          exitCode: null,
        };
      }
    }
    throw adminNotFound('运维操作记录');
  }

  /**
   * 校验重放：原请求必须已失败且动作一致。
   *
   * @param replayOf 原请求公开 UUID。
   * @param action 新请求动作。
   * @throws {AdminDomainError} 原请求不存在 404、非失败 409、动作不一致 422。
   */
  private async assertReplayable(replayOf: string, action: OpsActionKind): Promise<void> {
    if (!UUID_PATTERN.test(replayOf)) {
      throw adminValidationFailed('replayOf 必须是原请求的 UUID');
    }
    const original = await this.getAction(replayOf);
    if (original.status !== 'failed') {
      throw adminStateConflict('只能重放已失败的操作；成功或进行中的操作不可重放');
    }
    if (original.action !== action) {
      throw adminValidationFailed('重放动作必须与原请求一致');
    }
  }

  /** 构造 503 领域错误。 */
  private notReady(detail: string): AdminDomainError {
    return new AdminDomainError('NOT_READY', detail, 503);
  }

  /** 映射备份/恢复区块；非对象返回 null 并告警。 */
  private mapBackup(value: unknown, warnings: string[]): AdminOpsStatus['backup'] {
    if (!isRecord(value)) {
      warnings.push('备份状态区块缺失或格式非法');
      return null;
    }
    const lastBackup = this.mapLastBackup(readField(value, 'lastBackup', 'last_backup'), warnings);
    const lastVerify = this.mapLastVerify(readField(value, 'lastVerify', 'last_verify'), warnings);
    const lastDrill = this.mapLastDrill(readField(value, 'lastDrill', 'last_drill', 'lastPitrDrill'), warnings);
    const retentionRaw = readField(value, 'retention', 'retention_policy');
    const retentionDays = isRecord(retentionRaw)
      ? nonNegativeInt(readField(retentionRaw, 'days'))
      : null;
    if (retentionDays === null) {
      warnings.push('备份保留策略缺失或非法');
    }
    const rpoHours = nonNegativeNumber(readField(value, 'rpoHours', 'rpo_hours', 'rpo'));
    const lastVerifyFailure = this.mapFailureNote(
      readField(value, 'lastVerifyFailure', 'last_verify_failure', 'verifyFailure'),
    );
    const lastFailure = this.mapFailureNote(
      readField(value, 'lastFailure', 'last_failure', 'backupFailure'),
    );
    const lastRestore = this.mapLastRestore(readField(value, 'lastRestore', 'last_restore'));
    const keep = isRecord(retentionRaw)
      ? nonNegativeInt(readField(retentionRaw, 'keep', 'count'))
      : null;
    const authorityRaw = readField(value, 'authority');
    const authority: 'oss' | 'local-archive-deviation' | undefined =
      authorityRaw === 'oss' || authorityRaw === 'local-archive-deviation'
        ? authorityRaw
        : undefined;
    const history = this.mapBackupHistory(readField(value, 'history', 'backups'));
    return {
      lastBackup,
      lastVerify,
      lastDrill,
      retention: {
        days: retentionDays ?? 0,
        ...(keep === null ? {} : { keep }),
      },
      rpoHours,
      lastVerifyFailure,
      lastFailure,
      lastRestore,
      ...(authority === undefined ? {} : { authority }),
      history,
    };
  }

  /** 映射最近备份。 */
  private mapLastBackup(value: unknown, warnings: string[]): NonNullable<AdminOpsStatus['backup']>['lastBackup'] {
    if (!isRecord(value)) {
      warnings.push('最近备份状态缺失');
      return null;
    }
    const shaValue = readField(value, 'dbSha256', 'db_sha256', 'sha256');
    const verifiedValue = readField(value, 'verified', 'oss_verified');
    const errorValue = readField(value, 'error', 'failure');
    return {
      at: parseTimestamp(readField(value, 'at', 'time', 'finishedAt', 'finished_at')),
      status: resultStatusOf(readField(value, 'status', 'result')),
      label: optionalString(readField(value, 'label', 'kind')),
      remoteDir: optionalString(readField(value, 'remoteDir', 'remote_dir', 'ossDir', 'oss_dir')),
      dbSha256: typeof shaValue === 'string' && /^[0-9a-f]{64}$/u.test(shaValue) ? shaValue : null,
      dbBytes: nonNegativeInt(readField(value, 'dbBytes', 'db_bytes', 'dbSizeBytes', 'db_size_bytes')),
      mediaFiles: nonNegativeInt(readField(value, 'mediaFiles', 'media_files')),
      mediaBytes: nonNegativeInt(readField(value, 'mediaBytes', 'media_bytes')),
      ossObjects: nonNegativeInt(readField(value, 'ossObjects', 'oss_objects')),
      ossBytes: nonNegativeInt(readField(value, 'ossBytes', 'oss_bytes')),
      verified: verifiedValue === true || verifiedValue === 1,
      ...(typeof errorValue === 'string' ? { error: sanitizeText(errorValue) } : {}),
    };
  }

  /** 映射最近备份校验。 */
  private mapLastVerify(value: unknown, warnings: string[]): NonNullable<AdminOpsStatus['backup']>['lastVerify'] {
    if (!isRecord(value)) {
      warnings.push('最近备份校验状态缺失');
      return null;
    }
    const messageValue = readField(value, 'message', 'detail');
    return {
      at: parseTimestamp(readField(value, 'at', 'time', 'finishedAt', 'finished_at')),
      status: resultStatusOf(readField(value, 'status', 'result')),
      objects: nonNegativeInt(readField(value, 'objects', 'expectedObjects', 'expected_objects', 'checked')),
      actualObjects: nonNegativeInt(readField(value, 'actualObjects', 'actual_objects', 'checkedObjects')),
      remoteDir: optionalString(readField(value, 'remoteDir', 'remote_dir', 'ossDir', 'oss_dir')),
      ...(typeof messageValue === 'string' ? { message: sanitizeText(messageValue) } : {}),
    };
  }

  /** 映射最近隔离库恢复演练。 */
  private mapLastDrill(value: unknown, warnings: string[]): NonNullable<AdminOpsStatus['backup']>['lastDrill'] {
    if (!isRecord(value)) {
      warnings.push('最近恢复演练状态缺失');
      return null;
    }
    const counts: Record<string, number> = {};
    const countsSource = readField(value, 'counts');
    if (isRecord(countsSource)) {
      for (const [key, count] of Object.entries(countsSource).slice(0, 100)) {
        const parsed = nonNegativeInt(count);
        if (parsed !== null) counts[key] = parsed;
      }
    }
    const messageValue = readField(value, 'message', 'detail');
    return {
      at: parseTimestamp(readField(value, 'at', 'time', 'finishedAt', 'finished_at')),
      status: resultStatusOf(readField(value, 'status', 'result')),
      rtoSeconds: nonNegativeInt(readField(value, 'rtoSeconds', 'rto_seconds', 'rto')),
      thawSeconds: nonNegativeInt(readField(value, 'thawSeconds', 'thaw_seconds')),
      counts,
      ...(typeof messageValue === 'string' ? { message: sanitizeText(messageValue) } : {}),
    };
  }

  /** 映射发布版本区块；非对象返回 null 并告警。 */
  private mapReleases(value: unknown, warnings: string[]): AdminOpsStatus['releases'] {
    if (!isRecord(value)) {
      warnings.push('发布版本状态区块缺失或格式非法');
      return null;
    }
    const retentionRaw = readField(value, 'retention', 'retention_policy');
    const retention = isRecord(retentionRaw)
      ? {
          releases: nonNegativeInt(readField(retentionRaw, 'releases', 'count')) ?? 0,
          days: nonNegativeInt(readField(retentionRaw, 'days')) ?? 0,
        }
      : { releases: 0, days: 0 };
    const itemsRaw = readField(value, 'items', 'versions');
    const items: NonNullable<AdminOpsStatus['releases']>['items'] = [];
    if (Array.isArray(itemsRaw)) {
      for (const item of itemsRaw.slice(0, 50)) {
        if (!isRecord(item)) continue;
        const version = optionalString(readField(item, 'version', 'name'));
        if (version === null) continue;
        const shaValue = readField(item, 'indexSha256', 'index_sha256', 'sha256');
        items.push({
          version,
          createdAt: parseTimestamp(readField(item, 'createdAt', 'created_at', 'at')),
          indexSha256: typeof shaValue === 'string' && /^[0-9a-f]{64}$/u.test(shaValue) ? shaValue : null,
          fileCount: nonNegativeInt(readField(item, 'fileCount', 'file_count', 'files')),
          bytes: nonNegativeInt(readField(item, 'bytes', 'totalBytes', 'total_bytes')),
          cdnBase: optionalString(readField(item, 'cdnBase', 'cdn_base')),
          current: readField(item, 'current') === true,
        });
      }
    }
    return {
      current: optionalString(readField(value, 'current', 'currentVersion', 'current_version')),
      previous: optionalString(readField(value, 'previous', 'previousVersion', 'previous_version')),
      cdnBase: optionalString(readField(value, 'cdnBase', 'cdn_base')),
      updatedAt: parseTimestamp(readField(value, 'updatedAt', 'updated_at', 'at')),
      retention,
      items,
    };
  }

  /** 映射证书区块；非对象返回 null 并告警。 */
  private mapCertificate(value: unknown, warnings: string[]): AdminOpsStatus['certificate'] {
    if (!isRecord(value)) {
      warnings.push('证书状态区块缺失或格式非法');
      return null;
    }
    const domain = optionalString(readField(value, 'domain', 'certDomain', 'cert_domain'));
    if (domain === null) {
      warnings.push('证书域名缺失：无法确认 CDN 证书状态');
      return null;
    }
    const statusRaw = readField(value, 'status');
    // not-enabled 是明确“未启用 CDN”，不是未知；保留原值供前端展示，也不触发未知告警。
    const status =
      statusRaw === 'ok' || statusRaw === 'warning' || statusRaw === 'failed' || statusRaw === 'not-enabled'
        ? statusRaw
        : 'unknown';
    const messageValue = readField(value, 'message', 'detail', 'reason');
    const modeRaw = readField(value, 'mode', 'issuerMode', 'issuer');
    const mode: 'acme' | 'internal-ca' | null =
      modeRaw === 'acme' || modeRaw === 'internal-ca' ? modeRaw : null;
    return {
      domain,
      status,
      notAfter: parseTimestamp(readField(value, 'notAfter', 'not_after', 'expiresAt', 'expires_at')),
      daysLeft: optionalInt(readField(value, 'daysLeft', 'days_left')),
      lastCheckedAt: parseTimestamp(readField(value, 'lastCheckedAt', 'last_checked_at', 'checkedAt')),
      message: typeof messageValue === 'string' ? sanitizeText(messageValue) : null,
      mode,
    };
  }

  /** 映射系统区块；非对象/关键字段非法返回 null 并告警。 */
  private mapSystem(value: unknown, warnings: string[]): AdminOpsStatus['system'] {
    if (!isRecord(value)) {
      warnings.push('系统状态区块缺失或格式非法');
      return null;
    }
    const percentRaw = readField(value, 'diskUsedPercent', 'disk_used_percent');
    const ratioRaw = readField(value, 'diskUsedRatio', 'disk_used_ratio');
    let diskUsedPercent: number | null = null;
    if (typeof percentRaw === 'number' && Number.isFinite(percentRaw) && percentRaw >= 0 && percentRaw <= 100) {
      diskUsedPercent = percentRaw;
    } else if (typeof ratioRaw === 'number' && Number.isFinite(ratioRaw) && ratioRaw >= 0 && ratioRaw <= 1) {
      diskUsedPercent = ratioRaw * 100;
    }
    const diskAvailableBytes = nonNegativeInt(
      readField(value, 'diskAvailableBytes', 'disk_available_bytes', 'availableBytes'),
    );
    if (diskUsedPercent === null || diskAvailableBytes === null) {
      warnings.push('系统状态字段缺失或非法（磁盘使用率/可用空间）');
      return null;
    }
    const timers: NonNullable<AdminOpsStatus['system']>['timers'] = [];
    const timersRaw = readField(value, 'timers');
    if (Array.isArray(timersRaw)) {
      for (const timer of timersRaw.slice(0, 50)) {
        if (!isRecord(timer)) continue;
        const unit = optionalString(readField(timer, 'unit', 'name'));
        if (unit === null) continue;
        const activeRaw = readField(timer, 'active');
        const stateRaw = readField(timer, 'state');
        timers.push({
          unit,
          nextRun: parseTimestamp(readField(timer, 'nextRun', 'next_run', 'next')),
          active: activeRaw === true || stateRaw === 'active',
        });
      }
    }
    const ciRaw = readField(value, 'ci', 'lastDeploy', 'last_deploy');
    let ci: NonNullable<AdminOpsStatus['system']>['ci'] = null;
    if (isRecord(ciRaw)) {
      const resultRaw = readField(ciRaw, 'lastResult', 'last_result', 'result');
      ci = {
        lastSha: optionalString(readField(ciRaw, 'lastSha', 'last_sha', 'sha')),
        lastResult:
          resultRaw === 'success' || resultRaw === 'failed' ? resultRaw : 'unknown',
        at: parseTimestamp(readField(ciRaw, 'at', 'time')),
        tag: optionalString(readField(ciRaw, 'tag', 'imageTag', 'image_tag')),
      };
    }
    return {
      diskUsedPercent,
      diskAvailableBytes,
      timers,
      ci,
      deploy: this.mapDeploy(readField(value, 'deploy')),
      deployHistory: this.mapDeployHistory(readField(value, 'deployHistory', 'deploy_history')),
      services: this.mapServices(readField(value, 'services', 'health')),
      maintenance: this.mapMaintenance(readField(value, 'maintenance')),
      doctor: this.mapDoctor(readField(value, 'doctor')),
      cdn: this.mapCdn(readField(value, 'cdn')),
    };
  }

  /** 映射失败摘要（时间/说明/远端目录；无有效字段返回 null）。 */
  private mapFailureNote(
    value: unknown,
  ): {
    readonly at: string | null;
    readonly message: string | null;
    readonly remoteDir: string | null;
  } | null {
    if (value === undefined || value === null) return null;
    if (!isRecord(value)) return null;
    const messageValue = readField(value, 'message', 'detail', 'error');
    return {
      at: parseTimestamp(readField(value, 'at', 'time', 'failedAt', 'failed_at')),
      message: typeof messageValue === 'string' ? sanitizeText(messageValue) : null,
      remoteDir: optionalString(readField(value, 'remoteDir', 'remote_dir', 'ossDir', 'oss_dir')),
    };
  }

  /** 映射最近恢复/演练记录。 */
  private mapLastRestore(value: unknown): NonNullable<AdminOpsStatus['backup']>['lastRestore'] {
    if (!isRecord(value)) return null;
    const messageValue = readField(value, 'message', 'detail');
    return {
      at: parseTimestamp(readField(value, 'at', 'time', 'finishedAt', 'finished_at')),
      status: resultStatusOf(readField(value, 'status', 'result')),
      backupId: optionalString(readField(value, 'backupId', 'backup_id', 'label')),
      rtoSeconds: nonNegativeInt(readField(value, 'rtoSeconds', 'rto_seconds', 'rto')),
      message: typeof messageValue === 'string' ? sanitizeText(messageValue) : null,
    };
  }

  /** 映射备份历史（最新在前，≤30 条）。 */
  private mapBackupHistory(value: unknown): NonNullable<AdminOpsStatus['backup']>['history'] {
    if (!Array.isArray(value)) return undefined;
    const history: NonNullable<NonNullable<AdminOpsStatus['backup']>['history']> = [];
    for (const entry of value.slice(0, 30)) {
      if (!isRecord(entry)) continue;
      const shaValue = readField(entry, 'dbSha256', 'db_sha256', 'sha256');
      void shaValue;
      const verifiedValue = readField(entry, 'verified', 'oss_verified');
      history.push({
        backupId: optionalString(readField(entry, 'backupId', 'backup_id', 'label')),
        at: parseTimestamp(readField(entry, 'at', 'time', 'finishedAt', 'finished_at')),
        status: resultStatusOf(readField(entry, 'status', 'result')),
        remoteDir: optionalString(readField(entry, 'remoteDir', 'remote_dir', 'ossDir', 'oss_dir')),
        dbBytes: nonNegativeInt(readField(entry, 'dbBytes', 'db_bytes', 'dbSizeBytes')),
        mediaFiles: nonNegativeInt(readField(entry, 'mediaFiles', 'media_files')),
        verified: verifiedValue === true || verifiedValue === 1,
      });
    }
    return history;
  }

  /** 映射最近部署结果。 */
  private mapDeploy(value: unknown): NonNullable<AdminOpsStatus['system']>['deploy'] {
    if (!isRecord(value)) return null;
    const resultRaw = readField(value, 'result', 'status', 'lastResult');
    const failureRaw = readField(value, 'failureReason', 'failure_reason', 'error', 'message');
    return {
      sha: optionalString(readField(value, 'sha', 'lastSha', 'commit')),
      tag: optionalString(readField(value, 'tag', 'release', 'version')),
      result: resultRaw === 'success' || resultRaw === 'failed' ? resultRaw : 'unknown',
      at: parseTimestamp(readField(value, 'at', 'time', 'finishedAt', 'finished_at')),
      failureReason: typeof failureRaw === 'string' ? sanitizeText(failureRaw) : null,
    };
  }

  /** 映射部署历史（最新在前，≤20 条）。 */
  private mapDeployHistory(value: unknown): NonNullable<AdminOpsStatus['system']>['deployHistory'] {
    if (!Array.isArray(value)) return undefined;
    const history: NonNullable<NonNullable<AdminOpsStatus['system']>['deployHistory']> = [];
    for (const entry of value.slice(0, 20)) {
      if (!isRecord(entry)) continue;
      const resultRaw = readField(entry, 'result', 'status');
      const failureRaw = readField(entry, 'failureReason', 'failure_reason', 'error', 'message');
      history.push({
        tag: optionalString(readField(entry, 'tag', 'release', 'version')),
        sha: optionalString(readField(entry, 'sha', 'commit')),
        result: resultRaw === 'success' || resultRaw === 'failed' ? resultRaw : 'unknown',
        at: parseTimestamp(readField(entry, 'at', 'time', 'finishedAt', 'finished_at')),
        failureReason: typeof failureRaw === 'string' ? sanitizeText(failureRaw) : null,
      });
    }
    return history;
  }

  /** 映射服务健康（`ops doctor`/healthcheck 投影；未知状态保留 unknown）。 */
  private mapServices(value: unknown): NonNullable<AdminOpsStatus['system']>['services'] {
    if (!Array.isArray(value)) return undefined;
    const services: NonNullable<NonNullable<AdminOpsStatus['system']>['services']> = [];
    for (const entry of value.slice(0, 20)) {
      if (!isRecord(entry)) continue;
      const name = optionalString(readField(entry, 'name', 'service', 'unit'));
      if (name === null) continue;
      const statusRaw = readField(entry, 'status', 'state');
      const messageValue = readField(entry, 'message', 'detail', 'error');
      services.push({
        name,
        status: statusRaw === 'ok' || statusRaw === 'failed' ? statusRaw : 'unknown',
        message: typeof messageValue === 'string' ? sanitizeText(messageValue) : null,
        checkedAt: parseTimestamp(readField(entry, 'checkedAt', 'checked_at', 'at')),
      });
    }
    return services;
  }

  /** 映射维护态。 */
  private mapMaintenance(value: unknown): NonNullable<AdminOpsStatus['system']>['maintenance'] {
    if (!isRecord(value)) return null;
    const activeRaw = readField(value, 'active', 'paused', 'enabled');
    const reasonValue = readField(value, 'reason', 'message');
    return {
      active: activeRaw === true || activeRaw === 'active' || activeRaw === 'paused',
      since: parseTimestamp(readField(value, 'since', 'startedAt', 'started_at', 'at')),
      reason: typeof reasonValue === 'string' ? sanitizeText(reasonValue) : null,
    };
  }

  /** 映射诊断结果。 */
  private mapDoctor(value: unknown): NonNullable<AdminOpsStatus['system']>['doctor'] {
    if (!isRecord(value)) return null;
    const statusRaw = readField(value, 'status', 'result');
    const messageValue = readField(value, 'message', 'detail');
    const failing = nonNegativeInt(readField(value, 'failingChecks', 'failing_checks', 'failed'));
    return {
      status:
        statusRaw === 'ok' || statusRaw === 'warning' || statusRaw === 'failed' ? statusRaw : 'unknown',
      checkedAt: parseTimestamp(readField(value, 'checkedAt', 'checked_at', 'at')),
      failingChecks: failing ?? 0,
      message: typeof messageValue === 'string' ? sanitizeText(messageValue) : null,
    };
  }

  /** 映射 CDN 生效/缓存状态。 */
  private mapCdn(value: unknown): NonNullable<AdminOpsStatus['system']>['cdn'] {
    if (!isRecord(value)) return null;
    const statusRaw = readField(value, 'status', 'verify');
    const messageValue = readField(value, 'message', 'detail');
    return {
      enabled: readField(value, 'enabled') === true,
      status: statusRaw === 'ok' || statusRaw === 'failed' ? statusRaw : 'unknown',
      checkedAt: parseTimestamp(readField(value, 'checkedAt', 'checked_at', 'at')),
      message: typeof messageValue === 'string' ? sanitizeText(messageValue) : null,
    };
  }

  /** 映射排队/运行中的一键操作明细。 */
  private mapRunningActions(
    value: unknown,
    warnings: string[] = [],
  ): NonNullable<NonNullable<AdminOpsStatus['actions']>['running']> {
    if (value === undefined) return [];
    if (!isRecord(value)) {
      warnings.push('操作队列明细区块格式非法');
      return [];
    }
    const raw = readField(value, 'running', 'inFlight');
    if (!Array.isArray(raw)) return [];
    const running: NonNullable<NonNullable<AdminOpsStatus['actions']>['running']> = [];
    for (const entry of raw.slice(0, 20)) {
      if (!isRecord(entry)) continue;
      const action = opsActionOf(readField(entry, 'action')) ?? operationActionOf(readField(entry, 'operation'));
      const requestId = optionalString(readField(entry, 'requestId', 'request_id', 'id'));
      if (action === null || requestId === null) continue;
      const status = actionStatusOf(readField(entry, 'status'));
      running.push({
        requestId,
        action,
        status: status === 'running' || status === 'queued' ? status : 'queued',
        requestedAt:
          parseTimestamp(readField(entry, 'requestedAt', 'requested_at')) ?? this.clock().toISOString(),
        startedAt: parseTimestamp(readField(entry, 'startedAt', 'started_at')),
        requestedBy: optionalString(readField(entry, 'requestedBy', 'requested_by', 'actorName')),
      });
    }
    return running;
  }

  /** 映射状态文件中的最近操作记录（无效条目跳过）。 */
  private mapRecentActions(
    value: unknown,
    warnings: string[] = [],
  ): NonNullable<AdminOpsStatus['actions']>['recent'] {
    if (value === undefined) return [];
    if (!isRecord(value)) {
      warnings.push('操作记录区块格式非法');
      return [];
    }
    const recentRaw = readField(value, 'recent', 'items');
    if (!Array.isArray(recentRaw)) return [];
    const recent: NonNullable<AdminOpsStatus['actions']>['recent'] = [];
    for (const entry of recentRaw.slice(0, MAX_RECENT_ACTIONS)) {
      const mapped = mapRecentActionEntry(entry);
      if (mapped !== null) recent.push(mapped);
    }
    return recent;
  }

  /** 映射结果文件为操作状态；关键字段非法返回 null（由调用方回退）。 */
  private mapActionResult(value: Record<string, unknown>, requestId: string): AdminOpsAction | null {
    const action = opsActionOf(value['action']) ?? operationActionOf(value['operation']);
    if (action === null) return null;
    const status = actionStatusOf(value['status']);
    if (status === null) return null;
    const message = optionalString(readField(value, 'message', 'detail'));
    return {
      requestId,
      action,
      status,
      requestedAt: parseTimestamp(readField(value, 'requestedAt', 'requested_at')) ?? this.clock().toISOString(),
      startedAt: parseTimestamp(readField(value, 'startedAt', 'started_at')),
      finishedAt: parseTimestamp(readField(value, 'finishedAt', 'finished_at')),
      message: message === null ? null : sanitizeText(message),
      exitCode: optionalInt(readField(value, 'exitCode', 'exit_code', 'code')),
    };
  }

  /** 追加健康告警（备份失败/校验失败/演练失败/证书临期/CI 失败）。 */
  private collectHealthWarnings(
    snapshot: {
      backup: AdminOpsStatus['backup'];
      certificate: AdminOpsStatus['certificate'];
      system: AdminOpsStatus['system'];
    },
    warnings: string[],
  ): void {
    const { backup, certificate, system } = snapshot;
    if (backup !== null) {
      if (backup.lastBackup === null) {
        warnings.push('最近备份状态缺失：无法确认备份是否成功');
      } else if (backup.lastBackup.status === 'failed') {
        warnings.push('最近一次备份失败：请检查 ops backup 与 OSS 可用性');
      }
      if (backup.lastVerify !== null && backup.lastVerify.status === 'failed') {
        warnings.push('最近一次备份校验失败：备份完整性不可信');
      }
      if (backup.lastVerifyFailure !== null && backup.lastVerifyFailure !== undefined) {
        warnings.push('存在历史备份校验失败记录：在成功校验前不得把「可恢复」当作结论');
      }
      if (backup.lastFailure !== null && backup.lastFailure !== undefined) {
        warnings.push('存在历史备份失败记录：请核对最近成功备份与失败原因');
      }
      if (backup.lastDrill !== null && backup.lastDrill.status === 'failed') {
        warnings.push('最近一次恢复演练失败：可恢复性不可信');
      }
      if (backup.lastBackup !== null && backup.lastBackup.at !== null && backup.rpoHours !== null) {
        const ageHours = (this.clock().getTime() - Date.parse(backup.lastBackup.at)) / 3_600_000;
        if (Number.isFinite(ageHours) && ageHours > backup.rpoHours) {
          warnings.push(`最近备份已超过 RPO（${String(Math.floor(ageHours))} 小时 > ${String(backup.rpoHours)} 小时）`);
        }
      }
    }
    if (certificate !== null && certificate.daysLeft !== null && certificate.daysLeft <= 14) {
      warnings.push(`CDN 证书（${certificate.domain}）剩余 ${String(certificate.daysLeft)} 天，请尽快续期`);
    }
    if (certificate !== null && certificate.status === 'unknown') {
      warnings.push('证书状态未知：不能据此判断证书正常');
    }
    if (system !== null && system.ci !== null && system.ci.lastResult === 'failed') {
      warnings.push('最近一次 CI 部署失败：请检查部署日志与回滚状态');
    }
    if (system !== null && system.deploy !== null && system.deploy !== undefined) {
      if (system.deploy.result === 'failed') {
        warnings.push(
          system.deploy.failureReason === null
            ? '最近一次部署失败：请检查部署日志与回滚点'
            : `最近一次部署失败：${system.deploy.failureReason}`,
        );
      }
    }
    if (system !== null && system.maintenance !== null && system.maintenance !== undefined) {
      if (system.maintenance.active) {
        warnings.push('系统处于维护态：API/worker 可能暂停，写操作不可用');
      }
    }
    if (system !== null && system.services !== null && system.services !== undefined) {
      const bad = system.services.filter((item) => item.status !== 'ok');
      if (bad.length > 0) {
        warnings.push(
          `服务健康检查未全部通过：${bad.map((item) => `${item.name}=${item.status}`).join('、')}`,
        );
      }
    }
    if (system !== null && system.doctor !== null && system.doctor !== undefined) {
      if (system.doctor.status === 'failed' || system.doctor.status === 'warning') {
        warnings.push(
          system.doctor.message === null
            ? `诊断结果 ${system.doctor.status}：请运行 ops doctor 查看详情`
            : `诊断结果 ${system.doctor.status}：${system.doctor.message}`,
        );
      }
    }
    if (system !== null && system.cdn !== null && system.cdn !== undefined) {
      if (system.cdn.status === 'failed') {
        warnings.push('CDN 生效校验失败：静态资源可能未按预期缓存/回源');
      }
    }
  }
}

/** 创建运维中心服务。 */
export function createOpsService(options: OpsServiceOptions): OpsService {
  return new OpsService(options);
}

/** 判断普通对象。 */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** 读取首个非 undefined 字段（兼容 host snake_case 与契约 camelCase）。 */
function readField(value: Record<string, unknown>, ...keys: string[]): unknown {
  for (const key of keys) {
    if (value[key] !== undefined) return value[key];
  }
  return undefined;
}

/** 解析 ISO 时间；非法/缺失返回 null。 */
function parseTimestamp(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const time = Date.parse(value);
  if (!Number.isFinite(time)) return null;
  return new Date(time).toISOString();
}

/** 非负整数；缺失/非法返回 null。 */
function nonNegativeInt(value: unknown): number | null {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : null;
}

/** 非负有限数；缺失/非法返回 null。 */
function nonNegativeNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null;
}

/** 整数（允许负数，用于证书剩余天数）；缺失/非法返回 null。 */
function optionalInt(value: unknown): number | null {
  return typeof value === 'number' && Number.isInteger(value) ? value : null;
}

/** 非空字符串；缺失/空串返回 null。 */
function optionalString(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null;
}

/** 动作类型校验（allowlist）。 */
function opsActionOf(value: unknown): OpsActionKind | null {
  return isOpsActionKind(value) ? value : null;
}

/** operation → 公开动作；非白名单返回 null。 */
function operationActionOf(value: unknown): OpsActionKind | null {
  return typeof value === 'string' && value in OPS_OPERATION_ACTIONS
    ? OPS_OPERATION_ACTIONS[value as OpsOperation]
    : null;
}

/** 操作生命周期状态校验。 */
function actionStatusOf(value: unknown): OpsActionStatusValue | null {
  return typeof value === 'string' && (OPS_ACTION_STATUSES as readonly string[]).includes(value)
    ? (value as OpsActionStatusValue)
    : null;
}

/** 结果状态归一化：pass/success → ok，fail/error → failed，其余 unknown。 */
function resultStatusOf(value: unknown): (typeof OPS_RESULT_STATUSES)[number] {
  if (value === 'ok' || value === 'pass' || value === 'success' || value === 'succeeded') return 'ok';
  if (value === 'failed' || value === 'fail' || value === 'error') return 'failed';
  return 'unknown';
}

/** 映射单条最近操作记录；关键字段非法返回 null。 */
function mapRecentActionEntry(
  entry: unknown,
): NonNullable<AdminOpsStatus['actions']>['recent'][number] | null {
  if (!isRecord(entry)) return null;
  const rawRequestId = readField(entry, 'requestId', 'request_id', 'id');
  if (typeof rawRequestId !== 'string') return null;
  const requestId = toPublicRequestId(rawRequestId);
  if (!UUID_PATTERN.test(requestId)) return null;
  const action = opsActionOf(readField(entry, 'action')) ?? operationActionOf(readField(entry, 'operation'));
  const status = actionStatusOf(readField(entry, 'status'));
  const requestedAt = parseTimestamp(readField(entry, 'requestedAt', 'requested_at'));
  if (action === null || status === null || requestedAt === null) return null;
  const messageValue = readField(entry, 'message', 'detail');
  return {
    requestId,
    action,
    status,
    requestedAt,
    finishedAt: parseTimestamp(readField(entry, 'finishedAt', 'finished_at')),
    message: typeof messageValue === 'string' ? sanitizeText(messageValue) : null,
  };
}

/**
 * 过滤状态文件告警中的主机绝对路径（如 `/srv/example-prod/...`、`C:\...`），并限制长度。
 *
 * @param value 状态文件 warnings 字段（数组或缺失）。
 * @returns 清洗后的告警文本列表。
 */
function sanitizeWarnings(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const warnings: string[] = [];
  for (const entry of value.slice(0, MAX_WARNINGS)) {
    if (typeof entry !== 'string' || entry.length === 0) continue;
    warnings.push(sanitizeText(entry));
  }
  return warnings;
}

/** 清洗单条文本：过滤主机绝对路径/凭据式路径并限制长度。 */
function sanitizeText(text: string): string {
  const masked = text
    .replace(/(?:[A-Za-z]:\\[^\s，。；、]+)/gu, '[已过滤]')
    .replace(/(?:\/(?:[A-Za-z0-9._-]+\/)+[A-Za-z0-9._-]+)/gu, '[已过滤]');
  return masked.slice(0, MAX_MESSAGE_LENGTH);
}

/** 规范化告警（清洗、去重、限长、限条数；≤20 条 × ≤200 字）。 */
function normalizeWarnings(warnings: readonly string[]): string[] {
  const unique: string[] = [];
  for (const warning of warnings) {
    const trimmed = warning.slice(0, MAX_WARNING_LENGTH);
    if (trimmed.length === 0 || unique.includes(trimmed)) continue;
    unique.push(trimmed);
    if (unique.length >= MAX_WARNINGS) break;
  }
  return unique;
}
