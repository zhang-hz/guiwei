/**
 * 认证/家庭真实链路测试上下文（API 应用内版本，供根测试类型检查与应用内测试复用）。
 *
 * 为什么放在 `apps/api/test/support`：本文件需要 `fastify` 与 `@guiwei/backend` 的类型/实现，
 * 这些依赖只声明在 `apps/api`；放在测试根目录会让 `tsconfig.test.json` 无法从根解析依赖。
 * `tests/security/auth/auth-family.real.test.ts` 使用本模块组装「真实 PostgreSQL + 真实 HTTP 监听 +
 * 数据库会话解析」上下文，业务断言仍通过 HTTP（helpers/api-client）驱动。
 *
 * 与 `api-test-fixture.ts` 的差异：使用 `createDatabaseSessionResolverAdapter`（真实 Cookie 会话），
 * 因此可以验证登录/登出/吊销/过期；WebAuthn 成功链路需真实认证器，留给浏览器 E2E。
 *
 * 数据库：连接串来自仓库外 `secrets/db.env`（`DATABASE_URL_TEST`/`GUIWEI_TEST_DATABASE_URL`），
 * 只允许本机回环 `*test*` 库；不打印连接串。
 */

import { randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';

import type { FastifyInstance } from 'fastify';

import {
  AuthService,
  ContainerService,
  FamilyService,
  HomeService,
  InventoryService,
  ItemService,
  LotService,
  JobsService,
  RunsService,
  SceneService,
  TaxonomyService,
  SpaceService,
  createIndexService,
  createAdminServices,
  createFamilyInventorySettingsReader,
  createInventoryRiskReader,
  createItemExpiryReader,
  createItemLocationReader,
  type InventoryItemPort,
  createItemProjectionReader,
  applyMigrations,
  closePool,
  createLogger,
  createSimpleWebAuthnPort,
  createUnitOfWork,
  createLabelsTxPort,
  generateRecoveryCode,
  generateToken,
  hashSecret,
  loadConfig,
  normalizeRecoveryCode,
  sessionExpiresAt,
  type Config,
  type Pool,
  type AdminImportFilePort,
  type AdminServices,
  type SqlExecutor,
  type UnitOfWork,
} from '@guiwei/backend';

import { buildApiServer } from '../../src/app';
import { createApiDependencies, createDatabaseSessionResolverAdapter } from '../../src/deps';
import { createLabelServices } from '../../src/labels-services';
import { mediaServices } from '../../src/routes/media';
import { FakeOpsHost } from './ops-host-fixture';
import {
  createFamilyFixture,
  type FamilyFixture,
} from '../../../../packages/backend/test/support/database-fixture';
import {
  createTestPool,
  resetPublicSchema,
} from '../../../../packages/backend/test/support/test-database';
import { createApiClient, type ApiClient } from '../../../../tests/helpers/api-client';
import { addSecurityTestHeaders } from './request-security-fixture';
import type { FamilyRole } from '../../../../tests/fixtures/identity';

/** API 前缀（与 server 注册一致）。 */
export const API_PREFIX = '/api/v1';

/** 真实链路上下文。 */
export interface RealApiContext {
  readonly pool: Pool;
  readonly uow: UnitOfWork;
  readonly family: FamilyFixture;
  readonly auth: AuthService;
  readonly familyService: FamilyService;
  readonly app: FastifyInstance;
  /** 形如 `http://127.0.0.1:<port>/api/v1`。 */
  readonly apiBaseUrl: string;
  /** 测试配置的站点 origin；真实 HTTP 客户端据此补写请求来源头。 */
  readonly publicOrigin: string;
  close(): Promise<void>;
}

/** 真实链路上下文创建选项（仅测试/开发用途）。 */
export interface RealApiContextOptions {
  /** 覆盖家庭媒体配额（字节），用于安全触发 429 QUOTA_EXCEEDED；缺省用部署默认 20GB。 */
  readonly mediaQuotaBytes?: number;
}

/** 测试配置：不读取真实 AI 密钥；数据库由夹具连接池承担。 */
function createRealApiConfig(options: RealApiContextOptions = {}): Config {
  return loadConfig(
    {
      NODE_ENV: 'test',
      DATABASE_URL: 'postgresql://placeholder@127.0.0.1:5432/guiwei_test',
      PUBLIC_ORIGIN: 'https://guiwei.test',
      AI_ENABLED: 'false',
      MEDIA_ROOT: tmpdir(),
      ...(options.mediaQuotaBytes === undefined
        ? {}
        : { MEDIA_QUOTA_BYTES: String(options.mediaQuotaBytes) }),
    } as NodeJS.ProcessEnv,
    'api',
  );
}

/**
 * 创建真实链路上下文：重建测试库 schema、迁移、构造依赖、监听随机端口。
 *
 * @returns 上下文；调用方负责 `close()`。
 */
export async function createRealApiContext(
  options: RealApiContextOptions = {},
): Promise<RealApiContext> {
  const pool = createTestPool();
  await resetPublicSchema(pool);
  await applyMigrations(pool, { embeddingEnabled: false });

  const config = createRealApiConfig(options);
  const logger = createLogger({ level: 'silent', redactPaths: [], service: 'guiwei-api-real-link' });
  const uow = createUnitOfWork({
    pool,
    defaultStatementTimeoutMs: config.database.statementTimeoutMs,
    defaultTimeoutMs: config.database.transactionTimeoutMs,
  });
  const jobs = new JobsService({ pool, uow, logger });
  const runs = new RunsService({ pool, uow });
  const spaces = new SpaceService({ uow });
  const labelsTx = createLabelsTxPort();
  const containers = new ContainerService({ uow, labels: labelsTx });
  const scenes = new SceneService({ uow, spaces });
  // 媒体服务在依赖容器创建后懒装配；items 照片端口通过 holder 晚绑定，避免构造循环
  //（与 apps/api/src/server.ts 组合根一致）。
  let dependenciesRef: ReturnType<typeof createApiDependencies> | undefined;
  const photos = {
    attach: async (tx: SqlExecutor, itemId: string, fileIds: readonly string[]): Promise<void> => {
      const media = mediaServices(dependenciesRef!);
      for (const fileId of fileIds) {
        await media.media.attach(tx, fileId, 'item', itemId);
      }
    },
    detach: async (tx: SqlExecutor, itemId: string, fileIds: readonly string[]): Promise<void> => {
      const media = mediaServices(dependenciesRef!);
      for (const fileId of fileIds) {
        await media.media.release(tx, fileId, 'item', itemId);
      }
    },
    contentUrl: (fileId: string): string => mediaServices(dependenciesRef!).access.fileUrl(fileId),
    thumbUrl: (fileId: string): string => mediaServices(dependenciesRef!).access.fileUrl(fileId),
  };
  let inventoryReaderRef: InventoryService | undefined;
  const items = new ItemService({
    uow,
    placement: { resolve: (familyId, target) => containers.resolveItemPlacement({ familyId }, target) },
    searchIndex: {
      enqueue: async (tx, itemId, familyId, itemVersion) => {
        await jobs.enqueue(tx as never, { type: 'search.index.item', payload: { itemId, itemVersion }, familyId });
      },
    },
    photos,
    location: createItemLocationReader({ uow }),
    inventory: {
      read: (familyId, itemId, tx) => inventoryReaderRef!.readForItem(familyId, itemId, tx),
    },
    labels: labelsTx,
  });
  const realInventoryPort: InventoryItemPort = {
    lock: (tx, familyId, itemId) => items.lockInventoryItem(tx, familyId, itemId),
    syncQuantity: (tx, familyId, itemId, quantity, now) => items.syncInventoryQuantity(tx, familyId, itemId, quantity, now),
    describe: (scope, itemId) => items.describeItem(scope as never, itemId),
  };
  const inventory = new InventoryService({
    uow,
    items: realInventoryPort,
    settings: createFamilyInventorySettingsReader({ db: uow.pool }),
  });
  inventoryReaderRef = inventory;
  const lots = new LotService({ uow, items: realInventoryPort });
  const home = new HomeService({ uow, config, spaces, containers, items });
  const family = await createFamilyFixture(pool);
  const auth = new AuthService({ uow, config, webAuthn: createSimpleWebAuthnPort() });
  const familyService = new FamilyService({ uow, labels: labelsTx });

  const taxonomy = new TaxonomyService({ uow });
  const labels = createLabelServices({
    uow,
    publicOrigin: 'https://guiwei.test',
    fontDir: fileURLToPath(new URL('../../../../packages/backend/src/modules/labels/render/assets/', import.meta.url)),
  });
  const deps = createApiDependencies({
    config,
    pool,
    uow,
    logger,
    jobs,
    runs,
    auth,
    family: familyService,
    spaces,
    containers,
    scenes,
    items,
    taxonomy,
    home,
    inventory,
    lots,
    labels,
    sessionResolver: createDatabaseSessionResolverAdapter(config, pool, uow),
  });
  dependenciesRef = deps;

  // admin 域装配（与 apps/api/src/server.ts 组合根一致）：真实链路覆盖 /admin/* 与 /family/export。
  const adminMedia = mediaServices(deps);
  const importFile: AdminImportFilePort = {
    async readCsv(scope, fileId) {
      const handle = await adminMedia.access.openContent(scope, fileId);
      const chunks: Buffer[] = [];
      for await (const chunk of handle.stream) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as unknown as Uint8Array));
      }
      return { bytes: Buffer.concat(chunks), mime: handle.file.mime };
    },
  };
  const inventoryRisk = createInventoryRiskReader({
    db: uow.pool,
    items: createItemExpiryReader({ db: uow.pool }),
    settings: createFamilyInventorySettingsReader({ db: uow.pool }),
  });
  (deps as { admin?: AdminServices }).admin = createAdminServices({
    uow,
    pool,
    jobs,
    items,
    taxonomy,
    quota: adminMedia.quota,
    store: adminMedia.store,
    media: adminMedia.media,
    access: adminMedia.access,
    importFile,
    inventoryRisk,
    opsHost: new FakeOpsHost(),
  });

  const app = await buildApiServer(deps);
  await app.listen({ host: '127.0.0.1', port: 0 });
  const address = app.server.address() as AddressInfo;
  const apiBaseUrl = `http://127.0.0.1:${address.port}${API_PREFIX}`;

  return {
    pool,
    uow,
    family,
    auth,
    familyService,
    app,
    apiBaseUrl,
    publicOrigin: config.publicOrigin as string,
    async close() {
      await app.close();
      await closePool(pool);
    },
  };
}

/** 家庭服务会话形状（`AuthenticatedSession` 的最小结构）。 */
export interface ServiceSession {
  readonly sessionId: string;
  readonly userId: string;
  readonly familyId: string | null;
  readonly memberId: string | null;
  readonly role: FamilyRole | 'child' | null;
}

/** 夹具用户/成员/会话。 */
export interface FixtureIdentity {
  readonly userId: string;
  readonly memberId: string;
  readonly loginId: string;
  readonly role: FamilyRole;
  readonly sessionId: string;
  readonly token: string;
}

/**
 * 创建家庭成员（直接写数据库，角色可控），并签发一个真实会话。
 *
 * @param context 真实链路上下文。
 * @param role 角色（owner 由上下文默认家庭提供，不再创建第二个 owner）。
 * @param options 可选：自定义 loginId。
 * @returns 用户/成员/会话标识。
 */
export async function createMemberSession(
  context: RealApiContext,
  role: Exclude<FamilyRole, 'owner'>,
  options: { readonly loginId?: string } = {},
): Promise<FixtureIdentity> {
  const userId = randomUUID();
  const memberId = randomUUID();
  const loginId = options.loginId ?? `member-${userId.slice(0, 8)}`;
  await context.pool.query('INSERT INTO users (id, login_id, display_name) VALUES ($1, $2, $3)', [
    userId,
    loginId,
    `真实链路-${role}`,
  ]);
  await context.pool.query(
    'INSERT INTO family_members (id, family_id, user_id, role) VALUES ($1, $2, $3, $4)',
    [memberId, context.family.familyId, userId, role],
  );
  const session = await createSession(context, {
    userId,
    familyId: context.family.familyId,
    memberId,
    role,
  });
  return { userId, memberId, loginId, role, sessionId: session.sessionId, token: session.token };
}

/** 会话签发结果。 */
export interface IssuedSession {
  readonly sessionId: string;
  readonly token: string;
}

/**
 * 签发真实数据库会话（token 只存摘要，明文仅用于测试 Cookie）。
 *
 * @param context 真实链路上下文。
 * @param input 用户/家庭/成员/角色与可选过期时间。
 * @returns 会话 id 与明文 token。
 */
export async function createSession(
  context: RealApiContext,
  input: {
    readonly userId: string;
    readonly familyId: string | null;
    readonly memberId: string | null;
    readonly role: FamilyRole | 'child' | null;
    readonly expiresAt?: Date;
  },
): Promise<IssuedSession> {
  const sessionId = randomUUID();
  const token = generateToken(32);
  const expiresAt = input.expiresAt ?? sessionExpiresAt(new Date(), 1);
  await context.pool.query(
    `INSERT INTO sessions (id, user_id, token_hash, active_family_id, expires_at)
     VALUES ($1, $2, $3, $4, $5)`,
    [sessionId, input.userId, hashSecret(token), input.familyId, expiresAt],
  );
  return { sessionId, token };
}

/** owner 服务会话（用于直接调用 FamilyService 创建邀请等夹具数据）。 */
export function ownerServiceSession(context: RealApiContext): ServiceSession {
  return {
    sessionId: randomUUID(),
    userId: context.family.userId,
    familyId: context.family.familyId,
    memberId: context.family.memberId,
    role: 'owner',
  };
}

/**
 * 创建真实 HTTP 客户端，并固定携带指定会话 Cookie。
 *
 * @param context 真实链路上下文。
 * @param token 会话明文 token；缺省不携带 Cookie（匿名客户端）。
 * @returns api-client 实例。
 */
export function createClientForToken(context: RealApiContext, token?: string): ApiClient {
  const fetchImpl: typeof fetch = (input, init) => {
    const method = init?.method ?? 'GET';
    const merged = addSecurityTestHeaders({
      config: { publicOrigin: context.publicOrigin },
      method,
      url: new URL(String(input)).pathname,
      ...(init?.body === undefined || init.body === null ? {} : { payload: init.body }),
      headers: Object.fromEntries(new Headers(init?.headers).entries()),
    });
    const headers = new Headers();
    for (const [name, value] of Object.entries(merged)) {
      for (const item of typeof value === 'string' ? [value] : value) headers.append(name, item);
    }
    if (token !== undefined) headers.set('cookie', `__Host-guiwei_sid=${token}`);
    return fetch(input, { ...init, headers });
  };
  return createApiClient({ baseUrl: context.apiBaseUrl, fetchImpl });
}

/**
 * 创建邀请并返回明文 token 与 invitation id。
 *
 * @param context 真实链路上下文。
 * @param overrides 邀请参数覆盖。
 * @returns 邀请信息。
 */
export async function createInvitation(
  context: RealApiContext,
  overrides: { readonly role?: 'editor' | 'viewer'; readonly maxUses?: number; readonly ttlDays?: number } = {},
): Promise<{ invitationId: string; token: string }> {
  // 审计日志对 session_id 有外键，服务层夹具调用必须使用真实签发的会话行。
  const issued = await createSession(context, {
    userId: context.family.userId,
    familyId: context.family.familyId,
    memberId: context.family.memberId,
    role: 'owner',
  });
  const session = { ...ownerServiceSession(context), sessionId: issued.sessionId };
  const result = await context.familyService.createInvitation(
    session,
    {
      role: overrides.role ?? 'editor',
      maxUses: overrides.maxUses ?? 1,
      ttlDays: overrides.ttlDays ?? 7,
    },
    { requestId: `fixture-invite-${randomUUID()}` },
  );
  const token = String(result.token);
  const invitation = result.invitation as { id: string };
  return { invitationId: invitation.id, token };
}

/** 更新邀请状态（用于过期/用尽/撤销预览用例）。 */
export async function setInvitationState(
  context: RealApiContext,
  invitationId: string,
  state: {
    readonly expiresAt?: Date;
    readonly revokedAt?: Date;
    readonly usedCount?: number;
    readonly maxUses?: number;
  },
): Promise<void> {
  if (state.expiresAt !== undefined) {
    await context.pool.query('UPDATE invitations SET expires_at = $2 WHERE id = $1', [
      invitationId,
      state.expiresAt,
    ]);
  }
  if (state.revokedAt !== undefined) {
    await context.pool.query('UPDATE invitations SET revoked_at = $2 WHERE id = $1', [
      invitationId,
      state.revokedAt,
    ]);
  }
  if (state.usedCount !== undefined) {
    await context.pool.query('UPDATE invitations SET used_count = $2 WHERE id = $1', [
      invitationId,
      state.usedCount,
    ]);
  }
  if (state.maxUses !== undefined) {
    await context.pool.query('UPDATE invitations SET max_uses = $2 WHERE id = $1', [
      invitationId,
      state.maxUses,
    ]);
  }
}

/**
 * 为已有用户插入一个已知明文的恢复码。
 *
 * @param context 真实链路上下文。
 * @param userId 用户 id。
 * @param code 明文恢复码；缺省随机生成。
 * @returns 明文恢复码。
 */
export async function insertRecoveryCode(
  context: RealApiContext,
  userId: string,
  code: string = generateRecoveryCode(),
): Promise<string> {
  await context.pool.query(
    'INSERT INTO recovery_codes (id, user_id, code_hash, created_at) VALUES ($1, $2, $3, now())',
    [randomUUID(), userId, hashSecret(normalizeRecoveryCode(code))],
  );
  return code;
}

/** 修改会话过期时间（用于过期/续期用例）。 */
export async function setSessionExpiry(
  context: RealApiContext,
  sessionId: string,
  expiresAt: Date,
): Promise<void> {
  await context.pool.query('UPDATE sessions SET expires_at = $2 WHERE id = $1', [sessionId, expiresAt]);
}

/** 读取当前家庭版本（用于 If-Match 与版本断言）。 */
export async function readFamilyVersion(context: RealApiContext): Promise<number> {
  const result = await context.pool.query<{ version: number }>(
    'SELECT version FROM families WHERE id = $1',
    [context.family.familyId],
  );
  return Number(result.rows[0]?.version ?? 0);
}

/** 读取成员角色（用于角色变更断言）。 */
export async function readMemberRole(
  context: RealApiContext,
  memberId: string,
): Promise<string | null> {
  const result = await context.pool.query<{ role: string }>(
    'SELECT role FROM family_members WHERE id = $1',
    [memberId],
  );
  return result.rows[0]?.role ?? null;
}

/** 检索索引维护结果。 */
export type ReindexResult = 'upserted' | 'removed' | 'skipped';

/**
 * 测试辅助：按 items 投影重建单个物品检索索引（等价 worker `search.index.item` handler 的核心动作）。
 *
 * 真实链路中索引任务由 worker 异步消费；测试直接调用同一 `IndexService.reindexItem`
 * 以验证「入队 → 执行 → 查询可见」链路，不伪造业务数据。
 *
 * @param context 真实链路上下文。
 * @param itemId 物品 id（当前家庭）。
 * @returns 索引动作结果。
 */
export async function reindexItemForSearch(
  context: RealApiContext,
  itemId: string,
): Promise<ReindexResult> {
  const row = await context.pool.query<{ version: number }>(
    'SELECT version FROM items WHERE id = $1 AND family_id = $2',
    [itemId, context.family.familyId],
  );
  const expectedVersion = row.rows[0]?.version;
  const projections = createItemProjectionReader({
    db: context.uow.pool as never,
    location: createItemLocationReader({ uow: context.uow }),
  });
  const index = createIndexService({ items: projections });
  return context.uow.run(context.family.scope, { requestId: `qa-reindex-${itemId}` }, (tx) =>
    index.reindexItem(tx as never, context.family.familyId, itemId, expectedVersion),
  );
}

/** 批量重建检索索引（保持入参顺序）。 */
export async function reindexItemsForSearch(
  context: RealApiContext,
  itemIds: readonly string[],
): Promise<ReindexResult[]> {
  const results: ReindexResult[] = [];
  for (const itemId of itemIds) {
    results.push(await reindexItemForSearch(context, itemId));
  }
  return results;
}