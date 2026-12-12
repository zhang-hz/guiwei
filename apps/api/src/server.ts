#!/usr/bin/env node
/**
 * API 应用入口（Fastify 传输层组合根）。
 *
 * 职责：
 * 1. 加载并校验部署配置（缺失/非法立即失败）；
 * 2. 创建连接池、UoW、日志、任务/Run 服务与会话解析器（认证模块就绪前为占位解析器）；
 * 3. **监听端口前校验迁移版本**（backend.md §10、§11.3）：存在待执行迁移/漂移时拒绝启动；
 * 4. 启动 Fastify 并注册 SIGTERM/SIGINT 优雅停机（停止新连接 → 关闭池）。
 *
 * 边界：本文件是唯一读取 `process.env` 的 API 入口；插件与路由只消费注入依赖。
 *
 * 启动方式（开发）：见 `docs/progress/p2-infra.md`；生产由 Compose 注入环境变量。
 *
 * 权威文档：`docs/architecture/implementation/backend.md` §3.1、§3.4、§11.3。
 *
 * @packageDocumentation
 */

import {
  clay,
  closePool,
  createAdminServices,
  createHomeInventoryPort,
  createHomeNotifySummaryPort,
  createInboxCountPort,
  createInventoryRiskReader,
  createItemExpiryReader,
  createLogger,
  createNotifyServices,
  createPool,
  createUnitOfWork,
  getMigrationStatus,
  AuthService,
  createLabelsTxPort,
  createSimpleWebAuthnPort,
  FamilyService,
  JobsService,
  loadConfig,
  RunsService,
  type AdminImportFilePort,
  type AdminServices,
} from '@guiwei/backend';

import { ContainerService, HomeService, InventoryService, ItemService, LotService, SceneService, SpaceService, TaxonomyService, createFamilyInventorySettingsReader, createItemLocationReader, type InventoryItemPort, type SqlExecutor } from '@guiwei/backend';
import { buildApiServer } from './app.js';
import { createApiDependencies, createDatabaseSessionResolverAdapter } from './deps.js';
import { createLabelServices } from './labels-services.js';
import { mediaServices } from './routes/media.js';

/** 优雅停机上限（毫秒）：超过则强制退出，避免编排长期等待。 */
const SHUTDOWN_TIMEOUT_MS = 30_000;

/**
 * 启动 API 服务。
 *
 * @returns 启动完成时返回；失败时抛出错误（由入口捕获并设置非零退出码）。
 */
async function main(): Promise<void> {
  const config = loadConfig(process.env, 'api');
  const logger = createLogger({
    level: config.observability.logLevel,
    redactPaths: config.observability.redactPaths,
    service: 'guiwei-api',
    base: { nodeEnv: config.nodeEnv },
  });

  const pool = createPool(config.database, {
    applicationName: 'guiwei-api',
    onError: (error) => logger.error({ err: error }, '数据库连接池错误'),
  });
  const uow = createUnitOfWork({
    pool,
    defaultStatementTimeoutMs: config.database.statementTimeoutMs,
    defaultTimeoutMs: config.database.transactionTimeoutMs,
    onCommitError: (error, requestId) => logger.error({ err: error, requestId }, 'onCommit 回调失败'),
    onDeadlockRetry: (info) =>
      logger.warn({ requestId: info.requestId, attempt: info.attempt }, '事务死锁/序列化失败重试'),
  });

  try {
    const migrationStatus = await getMigrationStatus(pool, {
      embeddingEnabled: config.search.embeddingEnabled,
    });
    if (!migrationStatus.ok) {
      throw new Error(
        `数据库迁移未就绪，拒绝启动：${[
          ...migrationStatus.issues,
          ...migrationStatus.pending.map((migration) => `待执行 ${migration.fileName}`),
        ].join('；')}`,
      );
    }

    // Run 终态收敛：Run 进入终态时删除 Clay 工作区；任务排队期取消也必须驱动关联 Run 终态
    // （G-03：只改 job 会留下永久 queued Run）。装配顺序保证 jobs 与 runs 互相可见。
    const runsService = new RunsService({
      pool,
      uow,
      terminalCleanup: {
        async onRunTerminal(tx, run) {
          if (run.kind === 'production') {
            await clay.deleteClayWorkspace(tx, run.id);
          }
        },
      },
    });
    const clayRunConvergence = clay.createClayRunConvergence({ runs: runsService });
    const jobsService = new JobsService({
      pool,
      uow,
      logger,
      terminalHooks: [clayRunConvergence],
    });
    const spacesService = new SpaceService({ uow });
    // 标签域创建端口：物品/收纳盒/家庭在各自事务内发码（labels 模块唯一发码内核）。
    const labelsTx = createLabelsTxPort();
    const containerService = new ContainerService({ uow, labels: labelsTx });
    const sceneService = new SceneService({ uow, spaces: spacesService });
    // 媒体服务在依赖容器创建后懒装配；items 照片端口通过 holder 晚绑定，避免构造循环。
    let dependenciesRef: ReturnType<typeof createApiDependencies> | undefined;
    const photos = {
      attach: async (
        tx: SqlExecutor,
        itemId: string,
        fileIds: readonly string[],
      ): Promise<void> => {
        const media = mediaServices(dependenciesRef!);
        for (const fileId of fileIds) {
          await media.media.attach(tx, fileId, 'item', itemId);
        }
      },
      detach: async (
        tx: SqlExecutor,
        itemId: string,
        fileIds: readonly string[],
      ): Promise<void> => {
        const media = mediaServices(dependenciesRef!);
        for (const fileId of fileIds) {
          await media.media.release(tx, fileId, 'item', itemId);
        }
      },
      contentUrl: (fileId: string): string => mediaServices(dependenciesRef!).access.fileUrl(fileId),
      thumbUrl: (fileId: string): string => mediaServices(dependenciesRef!).access.fileUrl(fileId),
    };
    // 库存风险只读读模型：home/notify/admin/物品列表 low|expiring 筛选共用同一口径
    // （共享 stockState + 家庭阈值/时区）；在 ItemService 之前构造以注入筛选端口。
    const inventoryRisk = createInventoryRiskReader({
      db: uow.pool,
      items: createItemExpiryReader({ db: uow.pool }),
      settings: createFamilyInventorySettingsReader({ db: uow.pool }),
    });
    let inventoryReaderRef: InventoryService | undefined;
    const itemService = new ItemService({
      uow,
      placement: { resolve: (familyId, target) => containerService.resolveItemPlacement({ familyId }, target) },
      searchIndex: {
        enqueue: async (tx, itemId, familyId, itemVersion) => {
          await jobsService.enqueue(tx as never, { type: 'search.index.item', payload: { itemId, itemVersion }, familyId });
        },
      },
      photos,
      location: createItemLocationReader({ uow }),
      inventory: {
        read: (familyId, itemId, tx) => inventoryReaderRef!.readForItem(familyId, itemId, tx),
      },
      risk: {
        listItemIds: async (familyId, kind) =>
          (await inventoryRisk.listRiskItemIds(familyId, kind, { limit: 5000 })).itemIds,
      },
      labels: labelsTx,
    });
    const taxonomyService = new TaxonomyService({ uow });
    // 通知域：待归位计数经 items 只读端口；库存派生提醒端口待 inventory（task-28）就绪后注入。
    const notifyServices = createNotifyServices({
      uow,
      inbox: createInboxCountPort(itemService),
    });
    const inventoryItemPort: InventoryItemPort = {
      lock: (tx, familyId, itemId) => itemService.lockInventoryItem(tx, familyId, itemId),
      syncQuantity: (tx, familyId, itemId, quantity, now) => itemService.syncInventoryQuantity(tx, familyId, itemId, quantity, now),
      describe: (scope, itemId) => itemService.describeItem(scope as never, itemId),
    };
    const inventoryService = new InventoryService({
      uow,
      items: inventoryItemPort,
      settings: createFamilyInventorySettingsReader({ db: uow.pool }),
    });
    inventoryReaderRef = inventoryService;
    const lotService = new LotService({ uow, items: inventoryItemPort });

    const homeService = new HomeService({
      uow,
      config,
      spaces: spacesService,
      containers: containerService,
      items: itemService,
      notifySummary: createHomeNotifySummaryPort(notifyServices.notifications, uow),
      inventory: createHomeInventoryPort(inventoryRisk),
    });

    // ---------- 标签域服务（码/模板/渲染/记录） ----------
    // publicOrigin 是二维码载荷与写请求来源校验的权威配置；api 进程启动配置已强制必填且格式校验，
    // 这里不再提供兜底值（缺失即启动失败，避免发码/渲染时才抛 RangeError 变成 500）。
    if (config.publicOrigin === undefined) {
      throw new Error('api 启动缺少 PUBLIC_ORIGIN（配置校验应已拒绝启动）');
    }
    const labelServices = createLabelServices({
      uow,
      publicOrigin: config.publicOrigin,
    });

    const dependencies = createApiDependencies({
      config,
      pool,
      uow,
      logger,
      jobs: jobsService,
      runs: runsService,
      auth: new AuthService({ uow, config, webAuthn: createSimpleWebAuthnPort() }),
      family: new FamilyService({ uow, labels: labelsTx }),
      spaces: spacesService,
      containers: containerService,
      scenes: sceneService,
      items: itemService,
      taxonomy: taxonomyService,
      notify: notifyServices,
      home: homeService,
      inventory: inventoryService,
      lots: lotService,
      labels: labelServices,
      sessionResolver: createDatabaseSessionResolverAdapter(config, pool, uow),
    });
    dependenciesRef = dependencies;

    // 管理/运维域：复用同一媒体服务实例；导入文件读取与导出归档登记经 admin service 注入端口。
    const adminMedia = mediaServices(dependencies);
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
    const adminServices = createAdminServices({
      uow,
      pool,
      jobs: jobsService,
      items: itemService,
      taxonomy: taxonomyService,
      quota: adminMedia.quota,
      store: adminMedia.store,
      media: adminMedia.media,
      access: adminMedia.access,
      importFile,
      inventoryRisk,
      opsControlSocket: config.ops.controlSocket,
    });
    (dependencies as { admin?: AdminServices }).admin = adminServices;

    const app = await buildApiServer(dependencies);
    await app.listen({ host: config.api.host, port: config.api.port });
    logger.info(
      { host: config.api.host, port: config.api.port, nodeEnv: config.nodeEnv },
      'API 已启动',
    );

    let shuttingDown = false;
    const shutdown = async (signal: string): Promise<void> => {
      if (shuttingDown) return;
      shuttingDown = true;
      logger.info({ signal }, '收到停机信号，开始优雅停机');
      const forceTimer = setTimeout(() => {
        logger.error({ signal }, '优雅停机超时，强制退出');
        process.exit(1);
      }, SHUTDOWN_TIMEOUT_MS);
      forceTimer.unref();
      try {
        await app.close();
        await closePool(pool);
        logger.info('API 已停机');
        process.exitCode = 0;
      } catch (error) {
        logger.error({ err: error }, '停机失败');
        process.exitCode = 1;
      } finally {
        clearTimeout(forceTimer);
      }
    };

    process.on('SIGTERM', () => void shutdown('SIGTERM'));
    process.on('SIGINT', () => void shutdown('SIGINT'));
  } catch (error) {
    await closePool(pool).catch(() => undefined);
    throw error;
  }
}

main().catch((error: unknown) => {
  // 配置/启动失败时 logger 可能尚未建立；只输出脱敏消息，不打印堆栈与连接串。
  process.stderr.write(
    `API 启动失败：${error instanceof Error ? error.message : String(error)}\n`,
  );
  process.exitCode = 1;
});
