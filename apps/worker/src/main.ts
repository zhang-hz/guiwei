#!/usr/bin/env node
/**
 * Worker 应用入口（单进程任务宿主组合根）。
 *
 * 职责：
 * 1. 加载并校验部署配置；创建连接池（上限 5）、UoW 与结构化日志；
 * 2. 装配任务/Run 服务与 handler 注册表，创建 WorkerRuntime；
 * 3. 启动恢复（running → queued、running 生产 Run → failed）后开始轮询；
 * 4. SIGTERM/SIGINT 优雅停机：停止领取 → 在途任务最多 60s → 超时释放回 queued → 关池。
 *
 * 边界：不监听端口、不接收外部流量；handler 由各业务模块提供（Clay 生成/渲染、媒体、导出、检索、通知、运维）。
 *
 * 权威文档：`docs/architecture/implementation/backend.md` §7.1、§7.6、§11.3。
 *
 * @packageDocumentation
 */

import {
  AdminOwnerLifecycleCleanup,
  closePool,
  createAdminExportService,
  createAiUsageSink,
  createFamilyInventorySettingsReader,
  createInboxCountPort,
  createInventoryRiskReader,
  createItemExpiryReader,
  createItemLocationReader,
  createItemProjectionReader,
  createLogger,
  createItemModelBindingPort,
  createMediaDerivativeService,
  createMediaModelAssetPort,
  createMediaServices,
  createNotifyInventoryPort,
  createNotifyServices,
  createPool,
  createUnitOfWork,
  FamilyDeletionCleanup,
  ItemService,
  ItemTrashCleanup,
  JobsService,
  loadConfig,
  RUN_SETTLEMENT_BATCH_LIMIT,
  RunsService,
  SpacesTrashCleanup,
  WorkerRuntime,
} from '@guiwei/backend';
import { clay } from '@guiwei/backend';

import { createWorkerHandlers } from './handlers/index.js';
import { createClayAuthoringClientQueueRenderPort } from './clay-authoring-client-queue.js';
import { createClayRenderLeaseSweeper } from './render-lease-sweeper.js';
import { createNotifySchedulers } from './handlers/notify.js';
import { createBuiltinSchedulers, primeBuiltinSchedulers } from './timers.js';

/** Worker 连接池上限：单并发任务宿主，保守取值（backend.md §6.3）。 */
const WORKER_POOL_SIZE = 5;

/**
 * 启动 Worker 服务。
 *
 * @returns 停机完成时返回；启动失败时抛出错误。
 */
async function main(): Promise<void> {
  const config = loadConfig(process.env, 'worker');
  const logger = createLogger({
    level: config.observability.logLevel,
    redactPaths: config.observability.redactPaths,
    service: 'guiwei-worker',
    base: { nodeEnv: config.nodeEnv },
  });

  const pool = createPool(config.database, {
    applicationName: 'guiwei-worker',
    maxConnections: WORKER_POOL_SIZE,
    onError: (error) => logger.error({ err: error }, '数据库连接池错误'),
  });
  const uow = createUnitOfWork({
    pool,
    defaultStatementTimeoutMs: config.database.statementTimeoutMs,
    defaultTimeoutMs: config.database.transactionTimeoutMs,
    onCommitError: (error, requestId) => logger.error({ err: error, requestId }, 'onCommit 回调失败'),
  });

  try {
    // Run 终态收敛先于任务结算装配：任务取消/死信与中断恢复必须在同一事务内驱动关联 Run
    // 进入终态并回收工作区（G-02/G-03），否则会留下永久中间态。
    const clayTerminalCleanup = clay.createClayTerminalCleanup();
    const runs = new RunsService({ pool, uow, terminalCleanup: clayTerminalCleanup });
    const clayRunConvergence = clay.createClayRunConvergence({ runs });
    const jobs = new JobsService({
      pool,
      uow,
      logger,
      terminalHooks: [clayRunConvergence],
    });
    const mediaServices = createMediaServices({
      uow,
      config: config.media,
      jobs,
      logger,
    });
    // 回收站到期清理：复用 `ops.cleanup` 调度（items-trash target），照片引用经 media 事务内解除。
    const itemTrashCleanup = new ItemTrashCleanup({
      uow,
      photos: {
        release: (tx, fileId, ownerType, ownerId) =>
          mediaServices.media.release(tx, fileId, ownerType, ownerId),
      },
    });
    // 管理台 owner 文件引用生命周期：导入上传过期/未消费释放、导出产物到期释放（G-05）。
    const adminOwnerLifecycle = new AdminOwnerLifecycleCleanup({ uow });
    // 回收站柜子/收纳盒到期清理：封面文件引用经 media 解除，被物品/子容器引用阻塞的行跳过不删。
    const spacesTrashCleanup = new SpacesTrashCleanup({
      uow,
      files: {
        release: (tx, fileId, ownerType, ownerId) =>
          mediaServices.media.release(tx, fileId, ownerType, ownerId),
      },
    });
    // 家庭注销冷静期到期执行：删除到期 pending_deletion 家庭与用户，媒体对象在事务提交后删除。
    // 执行开关 + 备份门：两项环境变量同时为真才物理删除（默认关闭，不误删家庭数据）。
    const familyDeletion = new FamilyDeletionCleanup({
      uow,
      enabled: config.retention.familyDeletionEnabled,
    });
    // 导出归档：内容寻址写入媒体存储并登记 export_archive 文件（admin 模块导出服务）。
    const exportService = createAdminExportService({
      uow,
      pool,
      jobs,
      store: mediaServices.store,
      media: mediaServices.media,
      access: mediaServices.access,
    });
    const modelEnvironment =
      config.nodeEnv === 'production' ? 'production' : config.nodeEnv === 'test' ? 'test' : 'development';
    const aiUsageSink = createAiUsageSink({ uow, logger });
    // Clay 生成/审查共用模型网关（旧 model.* 服务已硬切删除；AI 不可用时 Clay 任务显式失败，不静默降级）。
    const modelGateway = clay.createClayAuthorGateway(config.ai, modelEnvironment, { usageSink: aiUsageSink });
    // Clay 六阶段 Harness：编译/revision/评价/渲染端口在此装配；未接线的端口显式失败并保留
    // 可读 stage，不静默降级或伪造成功。
    const clayCompiler = clay.createClayCompilerPort();
    const clayRevisions = new clay.ClayRevisionService({ compiler: clayCompiler });
    const clayRuns = {
      getByJobId: (jobId: string) => runs.getByJobId(jobId),
      markRunning: (runId: string) => runs.markRunning(runId),
      saveCheckpoint: (
        tx: Parameters<typeof runs.saveCheckpoint>[0],
        runId: string,
        checkpoint: Readonly<Record<string, unknown>>,
      ) => runs.saveCheckpoint(tx, runId, checkpoint),
      appendStep: (
        tx: Parameters<typeof runs.appendStep>[0],
        runId: string,
        input: Parameters<typeof runs.appendStep>[2],
      ) => runs.appendStep(tx, runId, input),
      requestHumanGate: (
        tx: Parameters<typeof runs.requestHumanGate>[0],
        runId: string,
        input: Parameters<typeof runs.requestHumanGate>[2],
      ) => runs.requestHumanGate(tx, runId, input),
      fail: (runId: string, error: { readonly code: string; readonly message: string; readonly retryable: boolean }) =>
        runs.fail(runId, error),
      cancel: (runId: string) => runs.cancel(runId),
      getById: (runId: string) => runs.getById(runId),
      attachJob: (
        tx: Parameters<typeof runs.attachJob>[0],
        runId: string,
        jobId: string,
      ) => runs.attachJob(tx, runId, jobId),
      clearCheckpoint: (tx: Parameters<typeof runs.clearCheckpoint>[0], runId: string) =>
        runs.clearCheckpoint(tx, runId),
      getByIdForUpdate: (tx: Parameters<typeof runs.getByIdForUpdate>[0], runId: string) =>
        runs.getByIdForUpdate(tx, runId),
      cancelInTransaction: (
        tx: Parameters<typeof runs.cancelInTransaction>[0],
        runId: string,
        reason: string,
      ) => runs.cancelInTransaction(tx, runId, reason),
      resolveHumanGate: (
        tx: Parameters<typeof runs.resolveHumanGate>[0],
        runId: string,
        input: Parameters<typeof runs.resolveHumanGate>[2],
      ) => runs.resolveHumanGate(tx, runId, input),
    };
    /** 工作区持久化：检查点镜像与状态/版本栅栏（与 Run 检查点同事务）。 */
    const clayWorkspace = {
      read: (executor: Parameters<typeof clay.selectClayWorkspaceByRunId>[0], runId: string) =>
        clay.selectClayWorkspaceByRunId(executor, runId),
      mirror: (
        tx: Parameters<typeof clay.mirrorClayWorkspaceCheckpoint>[0],
        runId: string,
        checkpoint: Parameters<typeof clay.mirrorClayWorkspaceCheckpoint>[1]['checkpoint'],
        status?: Parameters<typeof clay.mirrorClayWorkspaceCheckpoint>[1]['status'],
      ) =>
        clay.mirrorClayWorkspaceCheckpoint(tx, {
          runId,
          checkpoint,
          ...(status === undefined ? {} : { status }),
        }),
      update: (
        tx: Parameters<typeof clay.updateClayWorkspace>[0],
        runId: string,
        patch: Parameters<typeof clay.updateClayWorkspace>[2],
      ) => clay.updateClayWorkspace(tx, runId, patch),
      clear: (tx: Parameters<typeof clay.deleteClayWorkspace>[0], runId: string) =>
        clay.deleteClayWorkspace(tx, runId),
    };
    const clayEvaluationFactory = (clayContext: {
      readonly runId: string;
      readonly familyId: string | null;
      readonly signal: AbortSignal;
    }) =>
      clay.createClayEvaluationPort({
        gateway: modelGateway,
        imageLoader:
          clayContext.familyId === null
            ? // 系统库 Run：五视图/参考图是系统资产（files.family_id IS NULL），不解析家庭作用域。
              clay.createSystemMediaEvaluationImageLoader({ media: mediaServices })
            : clay.createMediaEvaluationImageLoader({ media: mediaServices, pool, familyId: clayContext.familyId }),
        runId: clayContext.runId,
        familyId: clayContext.familyId,
        signal: clayContext.signal,
        logger,
        // 评价输出上限未配置时使用评价 Profile 常量；部署可经
        // AI_EVALUATION_MAX_OUTPUT_TOKENS 显式覆盖（1–32768）。
        ...(config.ai.evaluationMaxOutputTokens === undefined
          ? {}
          : { maxOutputTokens: config.ai.evaluationMaxOutputTokens }),
      });
    // Clay 渲染 HTTP 客户端/媒体派生（生成 authoring 与 clay.render 任务共用；无 RENDERER_URL 时缺省）。
    const clayRenderClient =
      process.env['RENDERER_URL'] === undefined || process.env['RENDERER_URL'].trim().length === 0
        ? undefined
        : new clay.ClayRenderClient();
    const clayDerivatives = createMediaDerivativeService(mediaServices.store);
    // 客户端优先渲染协调器（P3）：灰度/租约配置 + API 同源协调器依赖（媒体/资产写入实现与 render-job 共用）。
    const clayRenderLeaseConfig = clay.readClayRenderLeaseConfig(process.env);
    const clayRenderLease = {
      config: clayRenderLeaseConfig,
      revisions: clayRevisions,
      derivatives: clayDerivatives,
      store: clay.createClayRenderJobStore(),
      logger,
    };
    // 模型库生成回调：Worker 侧把内容链终态同步到模型库 Run（候选 revision 登记/失败/取消）并
    // 提供 IR 资产的媒体写入；模型库命令服务各自独立事务，不参与内容链事务。
    const modelLibraryMediaAssets = createMediaModelAssetPort();
    const modelLibraryServices = clay.createModelLibraryServices({
      uow,
      binding: createItemModelBindingPort() as unknown as clay.ModelBindingPort,
      assets: modelLibraryMediaAssets as unknown as clay.ModelAssetPort,
      logger,
    });
    /** 端口回调的系统执行者快照（模型库回调不读角色/家庭，仅用于命令上下文形状）。 */
    const modelLibrarySystemActor: clay.ModelLibraryActor = {
      userId: '00000000-0000-0000-0000-000000000000',
      memberId: '00000000-0000-0000-0000-000000000000',
      familyId: null,
      role: 'admin',
    };
    const clayModelLibrary: clay.ModelLibraryGenerationIntegration = {
      callbacks: {
        markRunRunning: async (modelRunId, requestId) => {
          await modelLibraryServices.models.markRunRunning(
            { requestId, actor: modelLibrarySystemActor },
            modelRunId,
          );
        },
        registerCandidate: async (requestId, candidate) => {
          const registered = await modelLibraryServices.models.registerCandidate(
            { requestId, actor: modelLibrarySystemActor },
            candidate,
          );
          return { created: registered.created };
        },
        failRun: async (requestId, input) => {
          await modelLibraryServices.models.failRun(
            { requestId, actor: modelLibrarySystemActor },
            {
              runId: input.modelRunId,
              cancelled: input.cancelled,
              errorCode: input.errorCode,
              errorSummary: input.errorSummary,
            },
          );
        },
        readRuntimeProfile: async () => {
          const state = await uow.runSystem({ requestId: 'worker:model-library:profile' }, (tx) =>
            clay.selectLibraryState(tx),
          );
          if (state === null) {
            throw new Error('模型库环境状态未初始化（library_state 缺失）');
          }
          return state.active_runtime_profile;
        },
      },
      assets: {
        // IR canonical JSON 以内容寻址文件承载；媒体文件 kind 词表尚无 IR 类，暂用 model_preview
        // 承载（模型库按摘要解析资产，kind 不参与校验），P5 媒体迁移可增补专用类型。
        stageIr: async (bytes) => {
          const staged = await clayDerivatives.stage(bytes, { width: 0, height: 0 });
          return {
            storageKey: staged.storageKey,
            sha256Hex: staged.sha256Hex,
            sizeBytes: staged.sizeBytes,
          };
        },
        persistIr: async (tx, staged, familyId) => {
          await clayDerivatives.persist(
            tx,
            { ...staged, width: 0, height: 0 },
            {
              familyId,
              kind: 'model_preview',
              mime: 'application/json',
              source: 'worker',
              meta: { role: 'ir', content: 'clay-scene-ir' },
            },
          );
        },
        stat: (tx, sha256Hex, familyId) => modelLibraryMediaAssets.stat(tx, sha256Hex, familyId),
      },
    };
    const clayGeneration = clay.createClayGenerationJobDeps({
      compiler: clayCompiler,
      revisions: clayRevisions,
      runs: clayRuns,
      workspace: clayWorkspace,
      evaluationFactory: clayEvaluationFactory,
      // 模型回合：Harness 网关 → 文本/工具调用（`author-model-port.ts`）。
      modelFactory: (clayContext) =>
        clay.createClayAuthorModelPort({
          gateway: modelGateway,
          runId: clayContext.runId,
          familyId: clayContext.familyId,
          signal: clayContext.signal,
          logger,
          // 作者模型名与输出上限未配置时使用作者 Profile 常量；作者模型路由由 Harness 的
          // AI_MODEL_AUTHOR 决定（未配置时复用 AI_MODEL_CHAT）。以下只做日志与显式覆盖。
          ...(config.ai.models.author === undefined ? {} : { model: config.ai.models.author }),
          ...(config.ai.authorMaxOutputTokens === undefined
            ? {}
            : { maxOutputTokens: config.ai.authorMaxOutputTokens }),
          // 作者全流程固定 max，不做工具轮降档；未配置时端口取作者 Profile 默认值（plan/tool 均 max）。
          // phase 只用于审计；部署可通过 AI_AUTHOR_PLAN_REASONING_EFFORT / AI_AUTHOR_TOOL_REASONING_EFFORT 显式覆盖。
          ...(config.ai.authorPlanReasoningEffort === undefined
            ? {}
            : { planReasoningEffort: config.ai.authorPlanReasoningEffort }),
          ...(config.ai.authorToolReasoningEffort === undefined
            ? {}
            : { toolReasoningEffort: config.ai.authorToolReasoningEffort }),
        }),
      // authoring 渲染 → 客户端队列优先（技术四视角）/ 超时回退服务端 renderer；
      // 服务端实现：renderer HTTP → media persist → fileIds（renderer-diff `authoring-render-port.ts`）。
      ...(clayRenderClient === undefined
        ? {}
        : {
            rendererFactory: (clayContext) => {
              const serverRenderer = clay.createAuthoringRenderPort({
                client: clayRenderClient,
                derivatives: clayDerivatives,
                uow,
                familyId: clayContext.familyId,
                modelId: clayContext.modelId ?? '',
                revision: clayContext.revisionHint ?? 1,
                runId: clayContext.runId,
                logger,
              });
              return createClayAuthoringClientQueueRenderPort({
                uow,
                lease: clayRenderLease,
                serverRenderer,
                familyId: clayContext.familyId,
                modelId: clayContext.modelId ?? '',
                revision: clayContext.revisionHint ?? 1,
                runId: clayContext.runId,
                logger,
              });
            },
          }),
      modelLibrary: clayModelLibrary,
    });
    const clayRender = {
      revisions: clayRevisions,
      derivatives: clayDerivatives,
      ...(clayRenderClient === undefined ? {} : { renderer: clayRenderClient }),
      clientQueue: { lease: clayRenderLease },
    };
    // 通知域：扫描任务的待归位计数经 items 只读端口；库存派生提醒端口待 inventory 就绪后注入。
    const notifyItems = new ItemService({
      uow,
      placement: {
        async resolve() {
          throw new Error('通知扫描为只读用途，不解析位置');
        },
      },
    });
    // 提醒扫描：库存风险只读读模型（与 home/admin 共用共享 stockState 口径；worker 无 ItemService 也可）。
    const inventoryRisk = createInventoryRiskReader({
      db: uow.pool,
      items: createItemExpiryReader({ db: uow.pool }),
      settings: createFamilyInventorySettingsReader({ db: uow.pool }),
    });
    const notifyServices = createNotifyServices({
      uow,
      inbox: createInboxCountPort(notifyItems),
      inventory: createNotifyInventoryPort(inventoryRisk),
    });
    const notifySchedulers = createNotifySchedulers({ jobs, uow });
    // 客户端渲染租约扫描：租约到期/客户端离线 → 重排或兜底（model_render 入队 clay.render）。
    const clayLeaseSweeper = createClayRenderLeaseSweeper({
      uow,
      jobs,
      revisions: clayRevisions,
      lease: clayRenderLease,
      logger,
      intervalMs: Number(process.env['CLAY_CLIENT_RENDER_SWEEP_MS'] ?? '5000'),
    });
    const builtinSchedulers = createBuiltinSchedulers({
      uow,
      jobs,
      logger,
      enabled: config.jobs.schedulersEnabled,
      mediaGcIntervalMs: config.jobs.mediaGcIntervalMs,
      opsCleanupIntervalMs: config.jobs.opsCleanupIntervalMs,
      searchReindexIntervalMs: config.jobs.searchReindexIntervalMs,
    });

    const runtime = new WorkerRuntime({
      jobs,
      runs,
      uow,
      handlers: createWorkerHandlers({
        media: { services: mediaServices },
        clay: { generation: clayGeneration },
        clayRuns: { generation: clayGeneration },
        clayRender,
        notify: { services: notifyServices },
        exportTasks: { exports: exportService },
        ops: {
          services: mediaServices,
          itemsTrash: itemTrashCleanup,
          spacesTrash: spacesTrashCleanup,
          runSettlement: clayRunConvergence,
          adminOwnerLifecycle,
          familyDeletion,
          retention: {
            jobsDays: config.retention.jobsDays,
            runsDays: config.retention.runsDays,
            idempotencyDays: config.retention.idempotencyDays,
          },
        },
        search: {
          items: createItemProjectionReader({
            db: uow.pool as never,
            location: createItemLocationReader({ uow }),
          }),
        },
      }),
      logger,
      pollIntervalMs: config.jobs.pollIntervalMs,
      shutdownGraceMs: config.jobs.shutdownGraceMs,
      jobTimeoutMs: config.jobs.timeoutMs,
      schedulers: notifySchedulers.concat(builtinSchedulers),
    });

    const recovery = await runtime.recover();
    // 启动恢复只把遗留 running Run 置 failed（同事务已清检查点/工作区）；这里再幂等清理历史版本
    // 遗留的终态 Run 中间内容，避免等待每日 ops.cleanup（G-02 安全网）。
    let settledResidue = 0;
    for (let batch = 0; batch < 20; batch += 1) {
      const settled = await uow.runSystem(
        { requestId: `worker:run-residue:${batch}` },
        (tx) => clayRunConvergence.settleTerminalResidue(tx, RUN_SETTLEMENT_BATCH_LIMIT),
      );
      settledResidue += settled.converged;
      if (!settled.hasMore) break;
    }
    logger.info({ ...recovery, settledResidue }, 'Worker 启动恢复完成');
    // 模型库 Run 收敛：把执行侧已终态（崩溃/死信/TTL 取消）但模型库仍活跃的悬空记录收敛为失败，
    // 避免 target 永久占用模型；启动即跑一轮，之后周期巡检（外部无 UI 依赖）。
    const reconcileModelRuns = async (): Promise<void> => {
      try {
        await clay.reconcileModelLibraryRuns({
          pool,
          port: {
            failRun: (input: {
              readonly modelRunId: string;
              readonly cancelled: boolean;
              readonly errorCode: string | null;
              readonly errorSummary: string | null;
            }) => clayModelLibrary.callbacks.failRun('worker:model-library:reconcile', input),
          },
          logger,
        });
      } catch (error) {
        logger.error({ err: error }, '模型库 Run 执行收敛失败（下一轮重试）');
      }
    };
    await reconcileModelRuns();
    const modelLibraryReconcileTimer = setInterval(
      () => void reconcileModelRuns(),
      Number(process.env['MODEL_LIBRARY_RECONCILE_INTERVAL_MS'] ?? '300000'),
    );
    modelLibraryReconcileTimer.unref();
    // 启动即触发一轮内置定时任务（同一时间片幂等，重启不会重复执行）。
    await primeBuiltinSchedulers(builtinSchedulers, logger);
    runtime.start();
    // 客户端渲染租约扫描（仅灰度开启时启动；关闭时零成本）。
    if (clayRenderLeaseConfig.enabled) {
      clayLeaseSweeper.start();
    }

    let shuttingDown = false;
    const shutdown = async (signal: string): Promise<void> => {
      if (shuttingDown) return;
      shuttingDown = true;
      logger.info({ signal }, '收到停机信号，开始优雅停机');
      try {
        const stats = await runtime.stop();
        clearInterval(modelLibraryReconcileTimer);
        await clayLeaseSweeper.stop();
        await closePool(pool);
        logger.info({ ...stats }, 'Worker 已停机');
        process.exitCode = 0;
      } catch (error) {
        logger.error({ err: error }, 'Worker 停机失败');
        process.exitCode = 1;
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
  process.stderr.write(
    `Worker 启动失败：${error instanceof Error ? error.message : String(error)}\n`,
  );
  process.exitCode = 1;
});
