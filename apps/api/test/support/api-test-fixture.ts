import { tmpdir } from 'node:os';
import type { AddressInfo } from 'node:net';

import { fileURLToPath } from 'node:url';

import type { FastifyInstance } from 'fastify';

import {
  applyMigrations,
  closePool,
  AuthService,
  createLogger,
  createSimpleWebAuthnPort,
  ContainerService,
  FamilyService,
  HomeService,
  InventoryService,
  ItemService,
  LotService,
  createAdminServices,
  createHomeNotifySummaryPort,
  createInboxCountPort,
  createNotifyServices,
  TaxonomyService,
  SceneService,
  createFamilyInventorySettingsReader,
  createHomeInventoryPort,
  createInventoryRiskReader,
  createItemExpiryReader,
  createItemLocationReader,
  createNotifyInventoryPort,
  type AdminServices,
  type InventoryItemPort,
  SpaceService,
  createUnitOfWork,
  createLabelsTxPort,
  type WebAuthnPort,
  JobsService,
  loadConfig,
  RunsService,
  type Config,
  type JobsService as JobsServiceType,
  type Pool,
  type RunsService as RunsServiceType,
  type UnitOfWork,
} from '@guiwei/backend';
import { createFamilyFixture, type FamilyFixture } from '../../../../packages/backend/test/support/database-fixture';
import { createTestPool, resetPublicSchema } from '../../../../packages/backend/test/support/test-database';
import { buildApiServer } from '../../src/app';
import { createLabelServices } from '../../src/labels-services';
import {
  createApiDependencies,
  type ApiDependencies,
  type ApiExtension,
  type SessionContext,
} from '../../src/deps';
import { mediaServices } from '../../src/routes/media.js';
import { installSecurityTestDefaults } from './request-security-fixture.js';
import { FakeOpsHost } from './ops-host-fixture.js';

/**
 * API 集成测试夹具。
 *
 * 职责：在独占测试 schema 上执行全量迁移，构造真实数据库依赖与可控会话解析器，组装 API 应用；
 * `listen` 返回本机回环地址（SSE 测试需要真实 HTTP 流）。
 *
 * 隔离：连接池上限 4、串行执行；schema 由 `packages/backend/test/support/test-database.ts`
 * 安全校验（仅本机回环 `guiwei_test`）。
 */

/** 测试上下文。 */
export interface ApiTestContext {
  /** 连接池。 */
  readonly pool: Pool;
  /** 事务边界。 */
  readonly uow: UnitOfWork;
  /** 任务服务。 */
  readonly jobs: JobsServiceType;
  /** Run 服务。 */
  readonly runs: RunsServiceType;
  /** 测试家庭夹具（owner）。 */
  readonly family: FamilyFixture;
  /** 认证服务（P3a 测试直接调用）。 */
  readonly auth: AuthService;
  /** 家庭服务（P3a 测试直接调用）。 */
  readonly familyService: FamilyService;
  /** 物品域服务（P3c 测试直接调用）。 */
  readonly items: ItemService;
  /** 当前会话（可为 null 模拟未登录）。 */
  readonly session: SessionContext | null;
  /**
   * 替换后续请求的静态会话（同一次测试内模拟作用域变化）。
   *
   * 典型用途：`POST /family` 首次请求时用户无家庭，成功后重试时会话已带新家庭。
   */
  setSession(session: SessionContext | null): void;
  /** 已构建的 Fastify 应用。 */
  readonly app: FastifyInstance;
  /** 运维控制端口替身（断言提交的队列请求）。 */
  readonly opsHost: FakeOpsHost;
  /** 本机回环基础地址（仅 listen 后可用）。 */
  readonly baseUrl: string | undefined;
  /** 启动监听（随机端口）并返回基础地址。 */
  listen(): Promise<string>;
  /** 关闭应用与连接池。 */
  close(): Promise<void>;
}

/**
 * 创建测试配置（不读取仓库外真实凭据；数据库连接由夹具注入的连接池承担）。
 *
 * @param overrides 覆盖默认测试环境变量（如启用 AI 的 Provider 配置）。
 * @returns 通过 EnvSchema 校验的配置对象。
 */
export function createTestConfig(overrides: Readonly<Record<string, string>> = {}): Config {
  return loadConfig(
    {
      NODE_ENV: 'test',
      DATABASE_URL: 'postgresql://placeholder@127.0.0.1:5432/guiwei_test',
      PUBLIC_ORIGIN: 'https://guiwei.test',
      AI_ENABLED: 'false',
      MEDIA_ROOT: tmpdir(),
      ...overrides,
    } as NodeJS.ProcessEnv,
    'api',
  );
}

/** 夹具选项。 */
export interface ApiTestFixtureOptions {
  /** 自定义配置；缺省为 AI 关闭的测试配置。 */
  readonly config?: Config;
  /** 自定义会话；`null` 模拟未登录（默认 owner 会话）。 */
  readonly session?: SessionContext | null;
  /**
   * 无家庭会话：注册完成但尚未创建家庭的 bootstrap 用户（`scope` 为空）。
   * 与 `session` 互斥；用于 `/auth/register/finish` 后续的 `POST /family`、邀请接受等用例。
   */
  readonly sessionMode?: 'no-family';
  /** 会话角色（默认 owner）；用于端点权限矩阵，自动创建对应角色成员。 */
  readonly sessionRole?: 'admin' | 'editor' | 'viewer' | 'child';
  /** 测试扩展路由（如探针/辅助端点）。 */
  readonly extensions?: readonly ApiExtension[];
  /** 自定义运维控制端口；缺省为内存替身。 */
  readonly opsHost?: FakeOpsHost;
  /** 自定义 WebAuthn 端口；缺省为真实 `@simplewebauthn/server`（扫码批准用例注入确定性假实现）。 */
  readonly webAuthn?: WebAuthnPort;
}

/**
 * 创建 API 测试上下文。
 *
 * @param options 会话/扩展选项。
 * @returns 测试上下文。
 */
export async function createApiTestContext(
  options: ApiTestFixtureOptions = {},
): Promise<ApiTestContext> {
  const pool = createTestPool();
  await resetPublicSchema(pool);
  await applyMigrations(pool, { embeddingEnabled: false });

  const config = options.config ?? createTestConfig();
  const logger = createLogger({ level: 'silent', redactPaths: [], service: 'guiwei-api-test' });
  const uow = createUnitOfWork({
    pool,
    defaultStatementTimeoutMs: config.database.statementTimeoutMs,
    defaultTimeoutMs: config.database.transactionTimeoutMs,
  });
  const jobs = new JobsService({ pool, uow, logger });
  const runs = new RunsService({ pool, uow });

  const labelsTx = createLabelsTxPort();
  const family = await createFamilyFixture(pool);
  const auth = new AuthService({
    uow,
    config,
    webAuthn: options.webAuthn ?? createSimpleWebAuthnPort(),
  });
  const familyService = new FamilyService({ uow, labels: labelsTx });
  const spaces = new SpaceService({ uow });
  const containers = new ContainerService({ uow, labels: labelsTx });
  const scenes = new SceneService({ uow, spaces });
  let depsRef: ApiDependencies | undefined;
  let inventoryReaderRef: InventoryService | undefined;
  const items = new ItemService({
    uow,
    placement: { resolve: (familyId, target) => containers.resolveItemPlacement({ familyId }, target) },
    searchIndex: {
      enqueue: async (tx, itemId, familyId, itemVersion) => {
        await jobs.enqueue(tx as never, { type: 'search.index.item', payload: { itemId, itemVersion }, familyId });
      },
    },
    location: createItemLocationReader({ uow }),
    inventory: {
      read: (familyId, itemId, tx) => inventoryReaderRef!.readForItem(familyId, itemId, tx),
    },
    labels: labelsTx,
    photos: {
      attach: async (tx, itemId, fileIds) => {
        const media = mediaServices(depsRef!);
        for (const fileId of fileIds) await media.media.attach(tx, fileId, 'item', itemId);
      },
      detach: async (tx, itemId, fileIds) => {
        const media = mediaServices(depsRef!);
        for (const fileId of fileIds) await media.media.release(tx, fileId, 'item', itemId);
      },
      contentUrl: (fileId) => mediaServices(depsRef!).access.fileUrl(fileId),
      thumbUrl: (fileId) => mediaServices(depsRef!).access.fileUrl(fileId),
    },
  });
  const fixtureInventoryPort: InventoryItemPort = {
    lock: (tx, familyId, itemId) => items.lockInventoryItem(tx, familyId, itemId),
    syncQuantity: (tx, familyId, itemId, quantity, now) => items.syncInventoryQuantity(tx, familyId, itemId, quantity, now),
    describe: (scope, itemId) => items.describeItem(scope as never, itemId),
  };
  const inventory = new InventoryService({
    uow,
    items: fixtureInventoryPort,
    settings: createFamilyInventorySettingsReader({ db: uow.pool }),
  });
  inventoryReaderRef = inventory;
  const lots = new LotService({ uow, items: fixtureInventoryPort });
  const taxonomy = new TaxonomyService({ uow });
  // 库存风险只读读模型：home/notify/admin 共用（与生产组合根同一装配方式）。
  const inventoryRisk = createInventoryRiskReader({
    db: uow.pool,
    items: createItemExpiryReader({ db: uow.pool }),
    settings: createFamilyInventorySettingsReader({ db: uow.pool }),
  });
  let defaultSession: SessionContext = {
    sessionId: crypto.randomUUID(),
    userId: family.scope.userId,
    scope: family.scope,
  };
  if (options.sessionMode === 'no-family') {
    // 半注册用户：只有 users 行（无 family_members），会话 active_family_id 为 NULL。
    const bootstrapUserId = crypto.randomUUID();
    await pool.query('INSERT INTO users (id, login_id, display_name) VALUES ($1, $2, $3)', [
      bootstrapUserId,
      `bootstrap-${bootstrapUserId.slice(0, 8)}`,
      '半注册用户',
    ]);
    defaultSession = { sessionId: crypto.randomUUID(), userId: bootstrapUserId };
  }
  if (options.sessionRole !== undefined) {
    const roleUserId = crypto.randomUUID();
    const roleMemberId = crypto.randomUUID();
    await pool.query('INSERT INTO users (id, login_id, display_name) VALUES ($1, $2, $3)', [
      roleUserId,
      `role-${roleUserId.slice(0, 8)}`,
      `角色成员-${options.sessionRole}`,
    ]);
    await pool.query(
      'INSERT INTO family_members (id, family_id, user_id, role) VALUES ($1, $2, $3, $4)',
      [roleMemberId, family.familyId, roleUserId, options.sessionRole],
    );    defaultSession = {
      sessionId: crypto.randomUUID(),
      userId: roleUserId,
      scope: {
        familyId: family.familyId,
        userId: roleUserId,
        memberId: roleMemberId,
        role: options.sessionRole,
      },
    };
  }
  let currentSession: SessionContext | null =
    options.session === undefined ? defaultSession : options.session;
  if (currentSession !== null) {
    // 静态会话也需要真实 sessions 行：审计写入对 session_id 有外键（生产由认证模块签发）。
    await pool.query(
      `INSERT INTO sessions (id, user_id, token_hash, active_family_id, expires_at)
       VALUES ($1, $2, $3, $4, now() + interval '1 day')
       ON CONFLICT (id) DO NOTHING`,
      [
        currentSession.sessionId,
        currentSession.userId,
        Buffer.from(`test-token-${currentSession.sessionId}`),
        currentSession.scope?.familyId ?? null,
      ],
    );
  }

  const notify = createNotifyServices({
    uow,
    inbox: createInboxCountPort(items),
    inventory: createNotifyInventoryPort(inventoryRisk),
  });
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
    inventory,
    lots,
    labels,
    notify,
    home: new HomeService({
      uow,
      config,
      spaces,
      containers,
      items,
      notifySummary: createHomeNotifySummaryPort(notify.notifications, uow),
      inventory: createHomeInventoryPort(inventoryRisk),
    }),
    sessionResolver: { resolve: async () => currentSession },
    ...(options.extensions === undefined ? {} : { extensions: options.extensions }),
  });
  depsRef = deps;

  // 管理/运维域：复用同一媒体服务实例；测试可用真实 admin 服务验证统计/导出/导入。
  const adminMedia = mediaServices(deps);
  const opsHost = options.opsHost ?? new FakeOpsHost();
  const adminServices = createAdminServices({
    uow,
    pool,
    jobs,
    items,
    taxonomy,
    quota: adminMedia.quota,
    store: adminMedia.store,
    media: adminMedia.media,
    access: adminMedia.access,
    importFile: {
      async readCsv(scope, fileId) {
        const handle = await adminMedia.access.openContent(scope, fileId);
        const chunks: Buffer[] = [];
        for await (const chunk of handle.stream) {
          chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as unknown as Uint8Array));
        }
        return { bytes: Buffer.concat(chunks), mime: handle.file.mime };
      },
    },
    inventoryRisk,
    opsHost,
  });
  (deps as { admin?: AdminServices }).admin = adminServices;

  const app = await buildApiServer(deps);
  // 生产写请求由浏览器携带 Origin/Fetch Metadata；夹具在发送边界补默认合法来源，
  // 负向用例通过 omitSecurityDefaults(...) 显式删除。
  installSecurityTestDefaults(app, config);
  let baseUrl: string | undefined;

  return {
    pool,
    uow,
    jobs,
    runs,
    family,
    auth,
    familyService,
    items,
    get session() {
      return currentSession;
    },
    setSession(next) {
      currentSession = next;
    },
    opsHost,
    app,
    get baseUrl() {
      return baseUrl;
    },
    async listen() {
      await app.listen({ host: '127.0.0.1', port: 0 });
      const address = app.server.address() as AddressInfo;
      baseUrl = `http://127.0.0.1:${address.port}`;
      return baseUrl;
    },
    async close() {
      await app.close();
      await closePool(pool);
    },
  };
}
