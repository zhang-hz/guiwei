/**
 * authoring 渲染端口的客户端队列包装：五视图优先由前台客户端渲染，超时/不可用回退服务端。
 *
 * 职责：包一层既有 `ClayRenderPort`（服务端 renderer 直连）：
 * 1. 仅当请求 purpose=authoring_preview 且视图恰为五视图（hero+四技术视角）、灰度开启且存在
 *    在线 WebGL2 客户端时，创建 `author-check` 客户端渲染任务并等待（默认 30s）；
 * 2. 客户端在截止时间内完成 → 返回任务资产 fileId（已由 API 上传校验落媒体），并回传 complete
 *    回执中的 `rendererVersion`/`viewSetVersion` 与 `renderedBy=client`（图像身份要求版本非空；
 *    结果缺 rendererVersion 时回退服务端，避免 Run 成功却没有五视图预览）；
 * 3. 无在线客户端/超时/任务转兜底 → 先取消客户端任务（避免重复渲染），再调用服务端 renderer。
 *
 * 约束：等待用「每轮短事务 + sleep」轮询，不持有长事务；不写媒体（API complete 已写）。
 * 任务只携带 IR（不携带 Source）；revision 未落库时任务 revision=null，不得要求 revision 存在。
 *
 * 权威设计：`docs/progress/clay-client-model-system-design.md` §5.2 第 7 条。
 */
import { clay, type AppLogger, type UnitOfWork } from '@guiwei/backend';

/** 包装选项（每次生成上下文构造一次）。 */
export interface ClayAuthoringClientQueueOptions {
  /** 事务边界（系统作用域短事务：创建任务/轮询结果）。 */
  readonly uow: Pick<UnitOfWork, 'runSystem'>;
  /** 协调器依赖（与 API/worker 同源配置）。 */
  readonly lease: clay.ClayRenderLeaseDeps;
  /** 任务服务（缺省按 lease 构造；测试可注入）。 */
  readonly tasks?: clay.RenderTaskService;
  /** 服务端渲染端口（渲染服务 HTTP 直连；兜底实现）。 */
  readonly serverRenderer: clay.ClayRenderPort;
  /** 任务所属家庭（系统模型为 null 时不走客户端队列）。 */
  readonly familyId: string | null;
  /** 模型 id（authoring 有已落库 revision 时存在）。 */
  readonly modelId: string;
  /** 目标 revision（无 revision 时为空字符串/0 → 任务 revision=null）。 */
  readonly revision: number;
  /** 生产 Run id（任务创建关联/日志）。 */
  readonly runId: string;
  /** 最长等待（毫秒，缺省=租约配置的 authoring 截止时间 30s）。 */
  readonly deadlineMs?: number;
  /** 轮询间隔（毫秒，默认 100）。 */
  readonly pollMs?: number;
  /** sleep 注入（测试用；缺省 setTimeout）。 */
  readonly sleep?: (ms: number) => Promise<void>;
  readonly logger?: AppLogger;
}

/** authoring 固定五视图（与 `clay.render` 一致）。 */
const AUTHORING_VIEWS: ReadonlySet<string> = new Set(['hero', 'front', 'right', 'back', 'left']);

/** 判断请求是否可走客户端队列（五视图、authoring 用途）。 */
export function isAuthoringQueueableRequest(request: Parameters<clay.ClayRenderPort['render']>[0]): boolean {
  return (
    request.purpose === 'authoring_preview' &&
    request.views.length === AUTHORING_VIEWS.size &&
    request.views.every((view) => AUTHORING_VIEWS.has(view))
  );
}

/**
 * 创建客户端队列优先的 authoring 渲染端口。
 *
 * @param options 事务/租约/服务端渲染端口/生成上下文。
 * @returns 与 `ClayRenderPort` 等价的端口（队列优先、服务端兜底）。
 */
export function createClayAuthoringClientQueueRenderPort(
  options: ClayAuthoringClientQueueOptions,
): clay.ClayRenderPort {
  const deadlineMs = options.deadlineMs ?? options.lease.config.authoringDeadlineMs;
  const pollMs = options.pollMs ?? 100;
  const tasks = options.tasks ?? new clay.RenderTaskService({ lease: options.lease });
  const sleep =
    options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  return {
    async render(request) {
      const isCanceled = (): boolean => request.signal !== undefined && request.signal.aborted;
      const fallback = (reason: string, error?: unknown): ReturnType<clay.ClayRenderPort['render']> => {
        options.logger?.info(
          {
            runId: options.runId,
            reason,
            ...(error instanceof Error ? { err: error.message } : {}),
          },
          'authoring 未使用客户端渲染：服务端兜底',
        );
        return options.serverRenderer.render(request);
      };
      if (isCanceled()) {
        return fallback('run_canceled');
      }
      if (
        !isAuthoringQueueableRequest(request) ||
        options.familyId === null ||
        options.modelId.length === 0 ||
        !clay.isClientRenderEnabled(options.lease, options.familyId)
      ) {
        return fallback('not_queueable');
      }
      const familyId = options.familyId;
      const requestDeadlineMs = request.deadlineMs ?? deadlineMs;
      let taskId: string | null = null;
      try {
        const created = await options.uow.runSystem(
          { requestId: `clay.render.client.authoring:${options.runId}` },
          (tx) =>
            tasks.create(tx, {
              familyId,
              userId: null,
              modelId: options.modelId,
              // authoring 的候选 revision 尚未落库：任务以 IR 为身份，不引用 revision。
              revision: null,
              runId: options.runId,
              kind: 'author-check',
              ir: request.ir,
              views: [...request.views],
              deadlineMs: requestDeadlineMs,
            }),
        );
        taskId = created.taskId;
        options.logger?.debug(
          { runId: options.runId, taskId, replayed: created.replayed },
          'authoring 五视图任务已交给客户端队列',
        );
      } catch (error: unknown) {
        return fallback('create_failed', error);
      }
      if (taskId === null) return fallback('no_online_client');
      // 轮询用短事务 + 事务外 sleep，绝不在事务里等待客户端渲染。
      let result = await options.uow.runSystem(
        { requestId: `clay.render.client.authoring.poll:${options.runId}` },
        (tx) => tasks.read(tx, taskId as string),
      );
      const startedAt = Date.now();
      while (result.state === 'queued' || result.state === 'claimed') {
        if (isCanceled()) {
          await options.uow.runSystem(
            { requestId: `clay.render.client.authoring.cancel:${options.runId}` },
            (tx) => tasks.cancelForFallback(tx, { taskId: taskId as string, reason: 'run_canceled' }),
          );
          throw new Error('authoring 渲染已取消');
        }
        const elapsed = Date.now() - startedAt;
        if (elapsed >= requestDeadlineMs) break;
        await sleep(Math.min(pollMs, Math.max(20, requestDeadlineMs - elapsed)));
        result = await options.uow.runSystem(
          { requestId: `clay.render.client.authoring.poll:${options.runId}` },
          (tx) => tasks.read(tx, taskId as string),
        );
      }
      if (result.state === 'queued' || result.state === 'claimed') {
        // 截止：先取消客户端任务（避免重复渲染/提交），再回退服务端。
        await options.uow.runSystem(
          { requestId: `clay.render.client.authoring.cancel:${options.runId}` },
          (tx) => tasks.cancelForFallback(tx, { taskId: taskId as string, reason: 'authoring_client_timeout' }),
        );
        result = await options.uow.runSystem(
          { requestId: `clay.render.client.authoring.poll:${options.runId}` },
          (tx) => tasks.read(tx, taskId as string),
        );
      }
      const images = result.images ?? [];
      if (result.state === 'validated' && result.renderedBy === 'client' && images.length === AUTHORING_VIEWS.size) {
        const rendererVersion = result.rendererVersion;
        if (rendererVersion === undefined || rendererVersion.length === 0) {
          // 身份不完整时不能把客户端结果写进 Run 检查点：`previewOf` 要求 rendererVersion 非空，
          // 缺值会让 Run 成功却没有五视图预览；此时宁可服务端重渲一次，保证预览可用。
          options.logger?.warn(
            { runId: options.runId, taskId, images: images.length },
            'authoring 客户端结果缺少 rendererVersion：回退服务端渲染，避免图像身份不完整',
          );
          return fallback('missing_renderer_version');
        }
        options.logger?.info(
          { runId: options.runId, taskId, renderedBy: 'client', images: images.length, rendererVersion },
          'authoring 五视图由客户端完成',
        );
        return {
          images: images.map((image) => ({
            view: image.view as 'hero' | 'front' | 'right' | 'back' | 'left',
            fileId: image.fileId,
            width: image.width,
            height: image.height,
            sha256: image.sha256,
          })),
          ...(result.renderMs === undefined ? {} : { renderMs: result.renderMs }),
          renderedBy: 'client',
          versions: {
            rendererVersion,
            viewSetVersion: result.viewSetVersion ?? clay.CLAY_CLIENT_VIEW_SET_VERSION,
          },
        };
      }
      options.logger?.info(
        { runId: options.runId, taskId, state: result.state, renderedBy: result.renderedBy },
        'authoring 客户端渲染未按时完成：任务已取消并服务端兜底',
      );
      return fallback('client_timeout_or_failed');
    },
  };
}
