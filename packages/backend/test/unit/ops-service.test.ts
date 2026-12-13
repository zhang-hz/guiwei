/**
 * 运维中心服务单测（`OpsService`）。
 *
 * 覆盖：状态快照缺失/非法/完整映射（备份/发布/证书/系统/操作记录）、主机路径清洗与告警上限、
 * 一键操作经宿主控制端口入队 + 审计、同动作排队 409、代理/队列不可用 503、审计失败不提交、
 * 状态查询（结果/排队/近期记录）与 UUID 白名单、失败重放（成功 409 / 动作不一致 422 / 不存在 404）。
 *
 * 说明：不连接数据库——审计写入经注入的假 UoW 捕获 SQL；宿主控制端口使用内存替身，
 * 不启动 systemd/代理，不写真实队列目录。
 *
 * 权威：`docs/architecture/operations/control-plane-design.md` §3.4、`data-and-api.md` §7.16。
 */
import { describe, expect, it } from 'vitest';

import type { FamilyScope } from '../../src/db/scope.js';
import type { UnitOfWork } from '../../src/db/uow.js';
import { OpsService } from '../../src/modules/admin/ops-service.js';
import { OpsHostConflictError } from '../../src/modules/admin/ops-host.js';
import { FakeOpsHost } from '../support/ops-host-fixture.js';

/** 固定时钟（测试确定性）。 */
const NOW = new Date('2026-11-14T00:00:00.000Z');

/** 家庭作用域夹具（owner）。 */
const SCOPE: FamilyScope = {
  familyId: '11111111-1111-4111-8111-111111111111',
  userId: '22222222-2222-4222-8222-222222222222',
  memberId: '33333333-3333-4333-8333-333333333333',
  role: 'owner',
};

/** 捕获的审计 SQL。 */
interface CapturedQuery {
  readonly sql: string;
  readonly params: readonly unknown[];
}

/** 假 UoW：捕获审计 SQL，可按需失败。 */
function createFakeUow(options: { readonly failAudit?: boolean } = {}): {
  readonly uow: UnitOfWork;
  readonly queries: CapturedQuery[];
} {
  const queries: CapturedQuery[] = [];
  const tx = {
    requestId: 'test-http-request',
    scope: SCOPE,
    uow: undefined,
    onCommit: () => undefined,
    query: async (sql: string, params?: readonly unknown[]) => {
      queries.push({ sql, params: params ?? [] });
      if (options.failAudit === true) throw new Error('audit insert failed');
      return { rows: [], rowCount: 1 };
    },
  };
  const uow: UnitOfWork = {
    run: async (_scope, _options, work) => work(tx as never),
    runSystem: async (_options, work) => work(tx as never),
    pool: undefined as never,
  };
  return { uow, queries };
}

/** 创建服务与内存宿主。 */
function createService(options: { readonly failAudit?: boolean; readonly unavailable?: boolean } = {}): {
  readonly service: OpsService;
  readonly host: FakeOpsHost;
  readonly queries: CapturedQuery[];
} {
  const { uow, queries } = createFakeUow(options);
  const host = new FakeOpsHost();
  if (options.unavailable === true) host.setUnavailable(true);
  const service = new OpsService({ host, uow, clock: () => NOW });
  return { service, host, queries };
}

/** 完整状态文件样例（契约 camelCase；与 host `ops status --write` 输出一致）。 */
function validStatus(): Record<string, unknown> {
  return {
    generatedAt: '2026-11-13T22:00:00Z',
    backup: {
      lastBackup: {
        at: '2026-11-13T19:30:00Z',
        status: 'ok',
        label: 'scheduled',
        remoteDir: 'oss://example-backup/example-prod/backups/20261113T193000Z-scheduled',
        dbSha256: 'a'.repeat(64),
        dbBytes: 24_117_248,
        mediaFiles: 46,
        mediaBytes: 73_400_320,
        ossObjects: 8,
        ossBytes: 97_000_000,
        verified: true,
      },
      lastVerify: {
        at: '2026-11-13T20:00:00Z',
        status: 'ok',
        objects: 8,
        actualObjects: 8,
        remoteDir: 'oss://example-backup/example-prod/backups/20261113T193000Z-scheduled',
      },
      lastDrill: {
        at: '2026-11-12T03:00:00Z',
        status: 'ok',
        rtoSeconds: 6,
        thawSeconds: 62,
        counts: { schema_migrations: 18, models: 29 },
      },
      retention: { days: 120 },
      rpoHours: 24,
    },
    releases: {
      current: '20261114T073535Z',
      previous: '20261113T120000Z',
      cdnBase: 'https://cdn.abcde.example.invalid/',
      updatedAt: '2026-11-14T07:36:00Z',
      retention: { releases: 5, days: 14 },
      items: [
        {
          version: '20261114T073535Z',
          createdAt: '2026-11-14T07:36:00Z',
          indexSha256: 'b'.repeat(64),
          fileCount: 42,
          bytes: 1_048_576,
          cdnBase: 'https://cdn.abcde.example.invalid/',
          current: true,
        },
      ],
    },
    certificate: {
      domain: 'cdn.abcde.example.invalid',
      status: 'ok',
      notAfter: '2027-02-12T00:00:00Z',
      daysLeft: 90,
      lastCheckedAt: '2026-11-14T06:00:00Z',
    },
    system: {
      diskUsedPercent: 42.5,
      diskAvailableBytes: 32_212_254_720,
      timers: [{ unit: 'example-prod-backup.timer', nextRun: '2026-11-15T03:30:00Z', active: true }],
      ci: { lastSha: 'abc1234', lastResult: 'success', at: '2026-11-14T07:40:00Z', tag: 'prod-abc1234' },
    },
    actions: { pending: 0, recent: [] },
    warnings: [],
  };
}

describe('OpsService.getStatus', () => {
  it('状态快照缺失：各区块 null + warnings，队列仍可读（pending=0），不抛错', async () => {
    const { service } = createService();
    const status = await service.getStatus();
    expect(status.generatedAt).toBe(NOW.toISOString());
    expect(status.backup).toBeNull();
    expect(status.releases).toBeNull();
    expect(status.certificate).toBeNull();
    expect(status.system).toBeNull();
    expect(status.actions).toEqual({ pending: 0, recent: [] });
    const joined = status.warnings.join('\n');
    expect(joined).toContain('状态文件缺失');
    expect(joined).not.toContain('status.json');
  });

  it('状态快照顶层非法：降级 null + warnings（不 500）', async () => {
    const { service, host } = createService();
    host.setStatus('not-an-object');
    const status = await service.getStatus();
    expect(status.backup).toBeNull();
    expect(status.actions).toEqual({ pending: 0, recent: [] });
    expect(status.warnings.join('\n')).toContain('格式无效');
  });

  it('完整状态：契约字段映射与文件告警透传（主机路径清洗）', async () => {
    const { service, host } = createService();
    const sample = validStatus();
    sample['warnings'] = ['磁盘 /srv/example-prod 使用率 42%', '外部检查：证书正常'];
    host.setStatus(sample);
    const status = await service.getStatus();
    expect(status.generatedAt).toBe('2026-11-13T22:00:00.000Z');
    expect(status.backup?.lastBackup).toMatchObject({
      status: 'ok',
      label: 'scheduled',
      dbBytes: 24_117_248,
      verified: true,
    });
    expect(status.backup?.lastBackup?.dbSha256).toHaveLength(64);
    expect(status.backup?.lastVerify).toMatchObject({ objects: 8, actualObjects: 8 });
    expect(status.backup?.lastDrill).toMatchObject({ rtoSeconds: 6, thawSeconds: 62 });
    expect(status.backup?.lastDrill?.counts).toEqual({ schema_migrations: 18, models: 29 });
    expect(status.backup?.retention).toEqual({ days: 120 });
    expect(status.backup?.rpoHours).toBe(24);
    expect(status.releases?.current).toBe('20261114T073535Z');
    expect(status.releases?.items[0]).toMatchObject({ current: true, fileCount: 42 });
    expect(status.certificate).toMatchObject({ status: 'ok', daysLeft: 90 });
    expect(status.system?.ci).toMatchObject({ lastResult: 'success', tag: 'prod-abc1234' });
    const joined = status.warnings.join('\n');
    expect(joined).toContain('[已过滤]');
    expect(joined).not.toContain('/srv/example-prod');
    expect(joined).toContain('外部检查：证书正常');
  });

  it('备份失败/证书临期/CI 失败生成可读告警；备份段缺失告警', async () => {
    const { service, host } = createService();
    const sample = validStatus();
    (sample['backup'] as Record<string, unknown>)['lastBackup'] = {
      at: '2026-11-13T19:30:00Z',
      status: 'failed',
      error: 'OSS 上传失败',
    };
    (sample['certificate'] as Record<string, unknown>)['daysLeft'] = 3;
    (sample['system'] as Record<string, unknown>)['ci'] = { lastSha: 'deadbeef', lastResult: 'failed', at: null, tag: null };
    host.setStatus(sample);
    const status = await service.getStatus();
    const joined = status.warnings.join('\n');
    expect(joined).toContain('备份失败');
    expect(joined).toContain('证书');
    expect(joined).toContain('CI 部署失败');
    expect(status.backup?.lastBackup?.error).toBe('OSS 上传失败');
  });

  it('CDN 证书未启用：保留 not-enabled 且不产生未知告警', async () => {
    const { service, host } = createService();
    const sample = validStatus();
    const certificate = sample['certificate'] as Record<string, unknown>;
    certificate['domain'] = 'ab.invalid';
    certificate['status'] = 'not-enabled';
    certificate['notAfter'] = null;
    certificate['daysLeft'] = null;
    certificate['message'] = 'dev 未启用 CDN；入口证书由宿主 Caddy 承载';
    certificate['mode'] = 'internal-ca';
    host.setStatus(sample);
    const status = await service.getStatus();
    expect(status.certificate).toMatchObject({
      status: 'not-enabled',
      mode: 'internal-ca',
      daysLeft: null,
    });
    const joined = status.warnings.join('\n');
    expect(joined).not.toContain('证书状态未知');
  });

  it('系统区块字段缺失：system 降级 null + warnings；排队请求计入 pending', async () => {
    const { service, host } = createService();
    const sample = validStatus();
    sample['system'] = { diskUsedPercent: 10 };
    host.setStatus(sample);
    host.requests.set('opreq_aaaaaaaa-1111-4111-8111-111111111111', {
      requestId: 'opreq_aaaaaaaa-1111-4111-8111-111111111111',
      operation: 'backup.start',
      requestedBy: `usr_${SCOPE.userId}`,
      requestedAt: NOW.toISOString(),
      parameters: {},
      expiresAt: new Date(NOW.getTime() + 600_000).toISOString(),
    });
    host.requests.set('opreq_bbbbbbbb-2222-4222-8222-222222222222', {
      requestId: 'opreq_bbbbbbbb-2222-4222-8222-222222222222',
      operation: 'backup.verify',
      requestedBy: `usr_${SCOPE.userId}`,
      requestedAt: NOW.toISOString(),
      parameters: {},
      expiresAt: new Date(NOW.getTime() + 600_000).toISOString(),
    });
    const status = await service.getStatus();
    expect(status.system).toBeNull();
    expect(status.warnings.join('\n')).toContain('系统状态');
    expect(status.actions?.pending).toBe(2);
  });

  it('代理不可用：全部区块 null + actions null + warnings（不伪造健康）', async () => {
    const { service } = createService({ unavailable: true });
    const status = await service.getStatus();
    expect(status.backup).toBeNull();
    expect(status.actions).toBeNull();
    expect(status.warnings.join('\n')).toContain('控制代理不可用');
  });

  it('兼容 snake_case 状态键（host 脚本历史格式）', async () => {
    const { service, host } = createService();
    host.setStatus({
      generated_at: '2026-11-13T22:00:00Z',
      backup: {
        last_backup: {
          at: '2026-11-13T19:30:00Z',
          status: 'pass',
          label: 'manual',
          db_sha256: 'c'.repeat(64),
          db_bytes: 1024,
          verified: true,
        },
        last_verify: { at: '2026-11-13T20:00:00Z', status: 'pass', objects: 3, actual_objects: 3 },
        last_drill: { at: null, status: 'ok', rto_seconds: 7, thaw_seconds: 50 },
        retention: { days: 120 },
        rpo_hours: 24,
      },
      warnings: [],
    });
    const status = await service.getStatus();
    expect(status.generatedAt).toBe('2026-11-13T22:00:00.000Z');
    expect(status.backup?.lastBackup).toMatchObject({ status: 'ok', label: 'manual', dbBytes: 1024 });
    expect(status.backup?.lastVerify).toMatchObject({ status: 'ok', objects: 3 });
    expect(status.backup?.lastDrill).toMatchObject({ rtoSeconds: 7, thawSeconds: 50 });
    expect(status.backup?.rpoHours).toBe(24);
  });
});

describe('OpsService.createAction', () => {
  it('写审计后经代理入队：内部 opreq_ id、operation 映射与 600 秒 TTL', async () => {
    const { service, host, queries } = createService();
    const action = await service.createAction(SCOPE, { action: 'backup' }, { requestId: 'http-req-1' });
    expect(action.status).toBe('queued');
    expect(action.requestedAt).toBe(NOW.toISOString());
    expect(action.exitCode).toBeNull();
    const internal = host.requests.get(`opreq_${action.requestId}`);
    expect(internal).toMatchObject({
      requestId: `opreq_${action.requestId}`,
      operation: 'backup.start',
      requestedBy: `usr_${SCOPE.userId}`,
      parameters: {},
      requestedAt: NOW.toISOString(),
      expiresAt: new Date(NOW.getTime() + 600_000).toISOString(),
    });

    const audit = queries.find((query) => query.sql.includes('INSERT INTO audit_logs'));
    expect(audit).toBeDefined();
    expect(audit?.params).toContain('admin.ops.action');
    expect(audit?.params).toContain(action.requestId);
    expect(audit?.params[1]).toBe(SCOPE.familyId);
    expect(audit?.params[2]).toBe(SCOPE.userId);
  });

  it('同 action 已有排队请求 → 409 CONFLICT（不重复入队、不写审计）', async () => {
    const { service, host, queries } = createService();
    host.requests.set(`opreq_${'cccccccc-3333-4333-8333-333333333333'}`, {
      requestId: `opreq_${'cccccccc-3333-4333-8333-333333333333'}`,
      operation: 'backup.verify',
      requestedBy: `usr_${SCOPE.userId}`,
      requestedAt: NOW.toISOString(),
      parameters: {},
      expiresAt: new Date(NOW.getTime() + 600_000).toISOString(),
    });
    await expect(service.createAction(SCOPE, { action: 'verify' }, { requestId: 'http-req-2' })).rejects.toMatchObject({
      code: 'CONFLICT',
      statusCode: 409,
    });
    expect(queries).toHaveLength(0);
  });

  it('代理不可用 → 503 NOT_READY（不写审计）', async () => {
    const { service, queries } = createService({ unavailable: true });
    await expect(
      service.createAction(SCOPE, { action: 'backup' }, { requestId: 'http-req-4' }),
    ).rejects.toMatchObject({ code: 'NOT_READY', statusCode: 503 });
    expect(queries).toHaveLength(0);
  });

  it('队列不可读（pending=null）→ 503 NOT_READY', async () => {
    const { service, host } = createService();
    host.pendingOverride = null;
    await expect(
      service.createAction(SCOPE, { action: 'gc' }, { requestId: 'http-req-6' }),
    ).rejects.toMatchObject({ code: 'NOT_READY', statusCode: 503 });
  });

  it('审计失败 → 不提交队列请求（不留下不可追溯动作）', async () => {
    const { service, host } = createService({ failAudit: true });
    await expect(
      service.createAction(SCOPE, { action: 'cert-renew' }, { requestId: 'http-req-5' }),
    ).rejects.toThrow('audit insert failed');
    expect(host.requests.size).toBe(0);
  });

  it('提交阶段代理冲突 → 409（审计意图已落库）', async () => {
    const { service, host } = createService();
    const original = host.submit.bind(host);
    host.submit = async () => {
      throw new OpsHostConflictError();
    };
    await expect(
      service.createAction(SCOPE, { action: 'backup' }, { requestId: 'http-req-7' }),
    ).rejects.toMatchObject({ code: 'CONFLICT', statusCode: 409 });
    host.submit = original;
  });
});

describe('OpsService.getAction', () => {
  it('非法 requestId（含路径穿越）→ 404，不访问任意路径', async () => {
    const { service } = createService();
    await expect(service.getAction('../../etc/passwd')).rejects.toMatchObject({ code: 'NOT_FOUND', statusCode: 404 });
    await expect(service.getAction('not-a-uuid')).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('结果对象（succeeded/failed）映射；未知 requestId → 404', async () => {
    const { service, host } = createService();
    const requestId = 'eeeeeeee-5555-4555-8555-555555555555';
    host.setResult(requestId, {
      schemaVersion: 1,
      requestId: `opreq_${requestId}`,
      operation: 'backup.start',
      action: 'backup',
      status: 'failed',
      requestedAt: '2026-11-14T00:00:00.000Z',
      startedAt: '2026-11-14T00:00:05.000Z',
      finishedAt: '2026-11-14T00:10:00.000Z',
      message: 'OSS 上传失败',
      exitCode: 2,
    });
    const action = await service.getAction(requestId);
    expect(action).toMatchObject({
      requestId,
      action: 'backup',
      status: 'failed',
      message: 'OSS 上传失败',
      exitCode: 2,
      startedAt: '2026-11-14T00:00:05.000Z',
    });
    await expect(service.getAction('ffffffff-6666-4666-8666-666666666666')).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
  });

  it('排队请求回退为 queued；近期记录回退（startedAt/exitCode 为 null）', async () => {
    const { service, host } = createService();
    const queuedId = 'aaaaaaaa-7777-4777-8777-777777777777';
    host.requests.set(`opreq_${queuedId}`, {
      requestId: `opreq_${queuedId}`,
      operation: 'backup.verify',
      requestedBy: `usr_${SCOPE.userId}`,
      requestedAt: '2026-11-14T00:00:00.000Z',
      parameters: {},
      expiresAt: '2026-11-14T00:10:00.000Z',
    });
    expect(await service.getAction(queuedId)).toMatchObject({ status: 'queued', action: 'verify' });

    const recentId = 'bbbbbbbb-8888-4888-8888-888888888888';
    host.setRecent(`opreq_${recentId}`, {
      requestId: `opreq_${recentId}`,
      operation: 'ops.gc',
      action: 'gc',
      status: 'succeeded',
      requestedAt: '2026-11-14T00:00:00.000Z',
      finishedAt: '2026-11-14T00:01:00.000Z',
      message: '清理完成',
    });
    expect(await service.getAction(recentId)).toMatchObject({
      status: 'succeeded',
      message: '清理完成',
      startedAt: null,
      exitCode: null,
    });
  });

  it('结果对象非法时返回 404（不伪造成功）；代理不可用 → 503', async () => {
    const { service, host } = createService();
    const requestId = 'cccccccc-9999-4999-8999-999999999999';
    host.setResult(requestId, { broken: true });
    await expect(service.getAction(requestId)).rejects.toMatchObject({ code: 'NOT_FOUND', statusCode: 404 });

    const recentId = 'dddddddd-9999-4999-8999-999999999999';
    host.setRecent(`opreq_${recentId}`, {
      requestId: `opreq_${recentId}`,
      operation: 'certificate.renew',
      action: 'cert-renew',
      status: 'failed',
      requestedAt: '2026-11-14T00:00:00.000Z',
      finishedAt: '2026-11-14T00:00:30.000Z',
      message: '证书续期失败',
    });
    expect(await service.getAction(recentId)).toMatchObject({ status: 'failed', action: 'cert-renew' });

    host.setUnavailable(true);
    await expect(service.getAction(recentId)).rejects.toMatchObject({ code: 'NOT_READY', statusCode: 503 });
  });
});

describe('OpsService.createAction 重放失败请求', () => {
  /** 写入一条失败结果。 */
  function failedResult(host: FakeOpsHost, requestId: string): void {
    host.setResult(requestId, {
      requestId: `opreq_${requestId}`,
      operation: 'backup.start',
      action: 'backup',
      status: 'failed',
      requestedAt: '2026-11-14T00:00:00.000Z',
      startedAt: '2026-11-14T00:00:01.000Z',
      finishedAt: '2026-11-14T00:01:00.000Z',
      message: 'OSS 上传失败',
      exitCode: 1,
    });
  }

  it('failed 原请求 → 新 requestId 入队，审计含 replayOf', async () => {
    const { service, host, queries } = createService();
    const originalId = 'dddddddd-1111-4111-8111-111111111111';
    failedResult(host, originalId);
    const action = await service.createAction(
      SCOPE,
      { action: 'backup', replayOf: originalId },
      { requestId: 'http-replay-1' },
    );
    expect(action.status).toBe('queued');
    expect(action.requestId).not.toBe(originalId);
    expect(host.requests.has(`opreq_${action.requestId}`)).toBe(true);
    const audit = queries.find((query) => query.sql.includes('INSERT INTO audit_logs'));
    expect(JSON.stringify(audit?.params)).toContain(originalId);
  });

  it('原请求非失败 → 409；动作不一致 → 422；原请求不存在 → 404；replayOf 非法 → 422', async () => {
    const { service, host } = createService();
    const successId = 'eeeeeeee-1111-4111-8111-111111111111';
    host.setResult(successId, {
      requestId: `opreq_${successId}`,
      operation: 'backup.verify',
      action: 'verify',
      status: 'succeeded',
      requestedAt: '2026-11-14T00:00:00.000Z',
      finishedAt: '2026-11-14T00:01:00.000Z',
      message: 'ok',
      exitCode: 0,
    });
    await expect(
      service.createAction(SCOPE, { action: 'verify', replayOf: successId }, { requestId: 'r1' }),
    ).rejects.toMatchObject({ code: 'CONFLICT', statusCode: 409 });

    const failedId = 'ffffffff-1111-4111-8111-111111111111';
    failedResult(host, failedId);
    await expect(
      service.createAction(SCOPE, { action: 'verify', replayOf: failedId }, { requestId: 'r2' }),
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED', statusCode: 422 });

    await expect(
      service.createAction(
        SCOPE,
        { action: 'backup', replayOf: 'aaaaaaaa-2222-4222-8222-222222222222' },
        { requestId: 'r3' },
      ),
    ).rejects.toMatchObject({ code: 'NOT_FOUND', statusCode: 404 });

    await expect(
      service.createAction(
        SCOPE,
        { action: 'backup', replayOf: '../../etc/passwd' },
        { requestId: 'r4' },
      ),
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED', statusCode: 422 });
  });
});
