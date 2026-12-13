/**
 * 客户端优先渲染 daemon：前台浏览器注册/心跳/领取/渲染/上传/取消确认的最小闭环。
 *
 * 职责：
 * 1. 登录后（由壳层保证）读取服务端版本清单并注册；版本不一致只刷新一次页面；
 * 2. 心跳维持在线租约（空闲 10s、渲染中 3s）并续租在途任务；领取任务（单客户端串行）→
 *    Worker/主线程 three 渲染 → 上传二进制帧 → 完成；
 * 3. 页面隐藏/退出时释放任务与客户端（服务端仍以租约超时兜底，不依赖主动退出）；
 * 4. 服务端兜底/取消后，心跳名单与提交回执返回 canceled；客户端确认取消并停止渲染；
 * 5. 任何本地渲染/上传失败：释放任务并记录状态，任务由服务端兜底。
 *
 * 边界：本模块不修改路由/页面；由 app shell 在会话 ready 后调用 `startClientRenderDaemon()`。
 * 不上传源码、只上传渲染产物与协议 metadata。
 *
 * 权威设计：docs/progress/clay-client-model-system-design.md §5。
 */
import {
  ClayRenderClaimResponse,
  ClayRenderClientRegisterResponse,
  ClayRenderCompleteResponse,
  ClayRenderHeartbeatResponse,
  ClayRenderVersionManifestResponse,
  type ClayRenderClaimTask,
  type ClayRenderClientVersionReport,
} from '@guiwei/shared/schemas/clay-render-client';

import { createThreeClayClientRenderer, isWebglAvailable } from './clay-client-renderer';
import {
  CLAY_WEB_CLIENT_RENDERER_VERSION,
  ClientRenderVersionMismatchError,
  assertClaimTaskUsable,
  clientVersionReport,
  collectVersionMismatches,
  describeClientPlatform,
  encodeUploadFrame,
  type ClayClientRenderer,
} from './client-protocol';
import { createWorkerClayRenderer, supportsRenderWorker } from './worker-renderer';

/** 空闲心跳间隔（毫秒）。 */
export const CLIENT_RENDER_IDLE_HEARTBEAT_MS = 10_000;
/** 渲染中心跳间隔（毫秒；2–5s 满足租约续期与取消响应）。 */
export const CLIENT_RENDER_BUSY_HEARTBEAT_MS = 3_000;

/** daemon 选项（生产零参；测试注入 fetch/渲染器/计时器）。 */
export interface ClientRenderDaemonOptions {
  /** API 基路径（默认 `/api/v1`）。 */
  readonly apiBase?: string;
  /** fetch 实现（测试注入）。 */
  readonly fetchImpl?: typeof fetch;
  /** 渲染器（缺省 Worker 优先，不支持时主线程渲染）。 */
  readonly renderer?: ClayClientRenderer;
  /** WebGL2 可用性探测（缺省用共享渲染器模块实现）。 */
  readonly webglAvailable?: () => boolean;
  /** 前台可见性探测（缺省读 document.visibilityState；测试注入）。 */
  readonly pageVisible?: () => boolean;
  /** 客户端稳定键（缺省 localStorage/随机生成）。 */
  readonly clientKey?: string;
  /** 领取轮询间隔（毫秒；默认 1500）。 */
  readonly claimIntervalMs?: number;
  /** 状态回调（React 层可订阅展示）。 */
  readonly onStatus?: (status: DaemonStatus) => void;
  /** 定时器注入（测试用假实现；0 表示不自动轮询）。 */
  readonly setIntervalImpl?: typeof globalThis.setInterval;
  readonly clearIntervalImpl?: typeof globalThis.clearInterval;
  /** 当前时间注入（测试固定时钟）。 */
  readonly now?: () => number;
  /** 版本不一致时刷新页面（缺省 `location.reload`，测试注入）。 */
  readonly reload?: () => void;
}

/** daemon 状态机。 */
export type DaemonState =
  | 'stopped'
  | 'unsupported'
  | 'disabled'
  | 'idle'
  | 'claiming'
  | 'rendering'
  | 'uploading'
  | 'error';

/** 对外状态快照。 */
export interface DaemonStatus {
  readonly state: DaemonState;
  readonly clientId: string | null;
  readonly lastError: string | null;
  readonly completed: number;
  readonly failed: number;
  readonly canceled: number;
}

/** 纯决策函数（测试友好）：下一步动作。 */
export function decideDaemonAction(input: {
  readonly webgl: boolean;
  readonly visible: boolean;
  readonly enabled: boolean;
  readonly registered: boolean;
  readonly busy: boolean;
}): 'unsupported' | 'hidden' | 'disable' | 'register' | 'idle' | 'claim' {
  if (!input.webgl) return 'unsupported';
  if (!input.enabled) return 'disable';
  if (!input.registered) return 'register';
  if (!input.visible) return 'hidden';
  if (input.busy) return 'idle';
  return 'claim';
}

/** 生成/读取客户端稳定键（localStorage 持久；隐私模式回退内存随机）。 */
export function resolveClientKey(): string {
  const storageKey = 'guiwei.clay.render.clientKey';
  try {
    const existing = globalThis.localStorage?.getItem(storageKey);
    if (existing !== undefined && existing !== null && existing.length >= 8) return existing;
    const created = `web-${globalThis.crypto.randomUUID()}`;
    globalThis.localStorage?.setItem(storageKey, created);
    return created;
  } catch {
    return `web-${globalThis.crypto.randomUUID()}`;
  }
}

/** 当前页面是否前台可见。 */
function pageVisible(): boolean {
  if (typeof document === 'undefined') return false;
  return document.visibilityState === 'visible';
}

/** daemon 句柄。 */
export interface ClientRenderDaemon {
  /** 启动（幂等）。 */
  start(): Promise<void>;
  /** 停止（释放客户端/任务；幂等）。 */
  stop(): Promise<void>;
  /** 当前状态。 */
  status(): DaemonStatus;
  /** 执行一次领取/渲染/上传（测试/手动触发；自动轮询也调用）。 */
  tick(): Promise<void>;
  /** 立即心跳一次（测试/页面可见性切换；自动节流仍生效）。 */
  heartbeat(): Promise<void>;
}

/** 读取错误响应中的稳定码/needReload（容错；不抛）。 */
function readErrorPayload(payload: unknown): { code: string | null; needReload: boolean } {
  if (typeof payload !== 'object' || payload === null) return { code: null, needReload: false };
  const record = payload as Record<string, unknown>;
  const errors = Array.isArray(record['errors']) ? record['errors'] : [];
  for (const entry of errors) {
    if (typeof entry !== 'object' || entry === null) continue;
    const error = entry as Record<string, unknown>;
    if (typeof error['message'] === 'string' && error['message'].includes('CLAY_RENDER_VERSION_MISMATCH')) {
      return { code: 'CLAY_RENDER_VERSION_MISMATCH', needReload: true };
    }
    if (error['needReload'] === true) {
      return { code: typeof error['message'] === 'string' ? error['message'] : null, needReload: true };
    }
  }
  if (typeof record['code'] === 'string') {
    return { code: record['code'], needReload: record['needReload'] === true };
  }
  return { code: null, needReload: false };
}

/** 创建客户端渲染 daemon。 */
export function createClientRenderDaemon(options: ClientRenderDaemonOptions = {}): ClientRenderDaemon {
  const apiBase = options.apiBase ?? '/api/v1';
  const fetchImpl = options.fetchImpl ?? globalThis.fetch.bind(globalThis);
  const clientKey = options.clientKey ?? resolveClientKey();
  const setIntervalImpl = options.setIntervalImpl ?? globalThis.setInterval;
  const clearIntervalImpl = options.clearIntervalImpl ?? globalThis.clearInterval;
  const isPageVisible = options.pageVisible ?? pageVisible;
  const now = options.now ?? (() => Date.now());
  const reload = options.reload ?? (() => globalThis.location?.reload());
  let renderer = options.renderer ?? null;
  let usingWorker = false;
  let state: DaemonState = 'stopped';
  let clientId: string | null = null;
  let enabled = false;
  let busy = false;
  let completed = 0;
  let failed = 0;
  let canceled = 0;
  let lastError: string | null = null;
  let heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  let claimTimer: ReturnType<typeof setInterval> | null = null;
  let lastHeartbeatAt = 0;
  let started = false;
  let wanted = false;
  let retryTimer: ReturnType<typeof setTimeout> | null = null;
  let visibilityListener: (() => void) | null = null;
  let currentTaskId: string | null = null;
  const canceledTasks = new Set<string>();

  const status = (): DaemonStatus => ({ state, clientId, lastError, completed, failed, canceled });
  const publish = (next: DaemonState): void => {
    state = next;
    options.onStatus?.(status());
  };
  const fail = (error: unknown): void => {
    failed += 1;
    lastError = error instanceof Error ? error.message.slice(0, 300) : String(error).slice(0, 300);
    publish('error');
  };
  const json = async <T>(response: Response, schema: { safeParse(value: unknown): { success: boolean; data?: T } }): Promise<T> => {
    const payload: unknown = await response.json();
    const parsed = schema.safeParse(payload);
    if (!parsed.success || parsed.data === undefined) throw new Error(`响应 schema 校验失败（HTTP ${response.status}）`);
    return parsed.data;
  };
  const headers = (extra: Record<string, string> = {}): Record<string, string> => ({
    'content-type': 'application/json',
    ...extra,
  });

  /** 版本不一致：整个浏览器会话只刷新一次，避免旧静态资源导致刷新死循环。 */
  const reloadOnce = (reason: string): void => {
    const key = 'guiwei.clay.render.reloadOnce';
    try {
      if (globalThis.sessionStorage?.getItem(key) === '1') {
        lastError = `${reason}（已刷新过一次，等待部署完成）`;
        publish('disabled');
        return;
      }
      globalThis.sessionStorage?.setItem(key, '1');
    } catch {
      // 隐私模式没有 sessionStorage：仅内存标志，本次页面生命周期内只刷新一次。
    }
    publish('disabled');
    reload();
  };

  /** 拉取服务端期望版本（旧服务端 404 时继续，兼容滚动升级）。 */
  const checkVersionManifest = async (): Promise<boolean> => {
    try {
      const response = await fetchImpl(`${apiBase}/render-clients/versions`, {
        method: 'GET',
        credentials: 'include',
        headers: headers(),
      });
      if (!response.ok) return true;
      const manifest = await json(response, ClayRenderVersionManifestResponse);
      const mismatches = collectVersionMismatches(manifest.expected);
      if (mismatches.length > 0) {
        reloadOnce(`客户端版本与服务端不一致：${mismatches.join(',')}`);
        return false;
      }
      return true;
    } catch {
      // 版本端点不可用时仍允许注册（注册端点会做权威校验）。
      return true;
    }
  };

  const ackCancel = async (taskId: string): Promise<void> => {
    if (clientId === null) return;
    await fetchImpl(`${apiBase}/render-jobs/${taskId}/cancel-ack`, {
      method: 'POST',
      credentials: 'include',
      headers: headers({ 'x-clay-render-client-id': clientId }),
      body: JSON.stringify({}),
      keepalive: true,
    }).catch(() => undefined);
  };

  const heartbeatOnce = async (): Promise<void> => {
    if (clientId === null) return;
    lastHeartbeatAt = now();
    try {
      const response = await fetchImpl(`${apiBase}/render-clients/${clientId}/heartbeat`, {
        method: 'POST',
        credentials: 'include',
        headers: headers(),
        body: JSON.stringify({
          state: busy ? 'busy' : 'idle',
          visible: isPageVisible(),
          ...(currentTaskId === null ? {} : { currentTaskId }),
        }),
        // 心跳体很小，使用 keepalive 让页面跳转/关闭时仍能刷新租约。
        keepalive: true,
      });
      if (!response.ok) {
        const payload: unknown = await response.json().catch(() => null);
        const error = readErrorPayload(payload);
        if (error.needReload) {
          reloadOnce('渲染客户端版本需要刷新');
          return;
        }
        if (response.status === 401 || response.status === 404) {
          // 客户端行被清理/登出：清空注册态，下一轮重新注册。
          clientId = null;
          enabled = false;
          publish('idle');
          return;
        }
        throw new Error(`心跳失败（HTTP ${response.status}）`);
      }
      const parsed = await json(response, ClayRenderHeartbeatResponse);
      enabled = parsed.clientRenderEnabled && !parsed.revoke;
      if (parsed.needReload === true) {
        reloadOnce('服务端要求刷新渲染客户端');
        return;
      }
      for (const taskId of parsed.canceledTaskIds ?? []) {
        canceledTasks.add(taskId);
        // 当前任务被服务端兜底/取销：终止 Worker 渲染，停止无意义的算力消耗。
        if (currentTaskId === taskId) renderer?.dispose?.();
        void ackCancel(taskId);
      }
      if (!enabled) publish('disabled');
      else if (state === 'disabled') publish('idle');
    } catch (error: unknown) {
      // 心跳失败不退出：下一轮重试；租约到期由服务端兜底。
      lastError = error instanceof Error ? error.message.slice(0, 300) : String(error);
    }
  };

  const scheduleTimers = (): void => {
    if (heartbeatTimer !== null) clearIntervalImpl(heartbeatTimer);
    if (claimTimer !== null) clearIntervalImpl(claimTimer);
    // 1s 调度粒度，按空闲/渲染中动态节流到 10s/3s；测试注入 0 时不自动运行。
    heartbeatTimer = setIntervalImpl(() => {
      const interval = busy ? CLIENT_RENDER_BUSY_HEARTBEAT_MS : CLIENT_RENDER_IDLE_HEARTBEAT_MS;
      if (now() - lastHeartbeatAt >= interval) void heartbeatOnce();
    }, 1_000);
    claimTimer = setIntervalImpl(() => void tick(), options.claimIntervalMs ?? 1_500);
  };

  const register = async (): Promise<void> => {
    const versions: ClayRenderClientVersionReport = clientVersionReport();
    const response = await fetchImpl(`${apiBase}/render-clients/register`, {
      method: 'POST',
      credentials: 'include',
      headers: headers(),
      body: JSON.stringify({
        clientKey,
        rendererVersion: CLAY_WEB_CLIENT_RENDERER_VERSION,
        platform: describeClientPlatform(globalThis.navigator?.userAgent ?? ''),
        maxConcurrent: 1,
        webgl: true,
        webgl2: true,
        visible: isPageVisible(),
        versions,
      }),
    });
    if (!response.ok) {
      const payload: unknown = await response.json().catch(() => null);
      const error = readErrorPayload(payload);
      if (error.needReload || response.status === 409) {
        reloadOnce('渲染客户端注册版本不一致');
        return;
      }
      throw new Error(`渲染客户端注册失败（HTTP ${response.status}）`);
    }
    const parsed = await json(response, ClayRenderClientRegisterResponse);
    clientId = parsed.clientId;
    enabled = parsed.clientRenderEnabled;
    if (parsed.needReload === true) {
      reloadOnce('渲染客户端注册需要刷新');
      return;
    }
    if (!enabled) {
      publish('disabled');
      return;
    }
    publish('idle');
    scheduleTimers();
    lastHeartbeatAt = now();
  };

  const claim = async (): Promise<ClayRenderClaimTask | null> => {
    if (clientId === null) return null;
    const response = await fetchImpl(`${apiBase}/render-jobs/claim`, {
      method: 'POST',
      credentials: 'include',
      headers: headers({ 'x-clay-render-client-id': clientId }),
      body: JSON.stringify({}),
    });
    if (!response.ok) {
      const payload: unknown = await response.json().catch(() => null);
      const error = readErrorPayload(payload);
      if (error.needReload) {
        reloadOnce('领取任务时版本不一致');
        return null;
      }
      throw new Error(`领取渲染任务失败（HTTP ${response.status}）`);
    }
    const parsed = await json(response, ClayRenderClaimResponse);
    return parsed.task;
  };

  const releaseTask = async (task: ClayRenderClaimTask, reason: string): Promise<void> => {
    if (clientId === null) return;
    await fetchImpl(`${apiBase}/render-jobs/${task.taskId}/release`, {
      method: 'POST',
      credentials: 'include',
      headers: headers({ 'x-clay-render-client-id': clientId }),
      body: JSON.stringify({ leaseToken: task.leaseToken, reason }),
      keepalive: true,
    }).catch(() => undefined);
  };

  const upload = async (task: ClayRenderClaimTask): Promise<void> => {
    if (clientId === null) throw new Error('客户端未注册');
    if (renderer === null) throw new Error('浏览器渲染器未就绪');
    assertClaimTaskUsable(task);
    busy = true;
    publish('rendering');
    currentTaskId = task.taskId;
    const timeoutMs = Math.max(5_000, Math.min(120_000, task.deadlineAtMs - now()));
    let timeoutHandle: ReturnType<typeof setTimeout> | null = null;
    let images: Awaited<ReturnType<ClayClientRenderer['render']>>;
    const renderOnce = (): Promise<Awaited<ReturnType<ClayClientRenderer['render']>>> =>
      Promise.race([
        (renderer as ClayClientRenderer).render(task),
        new Promise<never>((_resolve, reject) => {
          timeoutHandle = setTimeout(() => reject(new Error(`客户端渲染超时（${timeoutMs}ms）`)), timeoutMs);
        }),
      ]);
    try {
      images = await renderOnce();
    } catch (workerError: unknown) {
      // 服务端已取消/兜底：不再降级重试，交由 tick 统一确认取消。
      if (canceledTasks.has(task.taskId)) throw workerError;
      // Worker/离屏 WebGL2 在部分浏览器不可用：本会话降级到主线程共享渲染，再失败才交服务端。
      if (!usingWorker) throw workerError;
      if (timeoutHandle !== null) {
        clearTimeout(timeoutHandle);
        timeoutHandle = null;
      }
      console.warn(
        `[clay-render-daemon] Worker 渲染失败，降级主线程：${
          workerError instanceof Error ? workerError.message.slice(0, 200) : String(workerError).slice(0, 200)
        }`,
      );
      renderer?.dispose?.();
      renderer = createThreeClayClientRenderer();
      usingWorker = false;
      images = await renderOnce();
    } finally {
      if (timeoutHandle !== null) clearTimeout(timeoutHandle);
    }
    if (canceledTasks.has(task.taskId)) {
      canceled += 1;
      await ackCancel(task.taskId);
      publish('idle');
      return;
    }
    publish('uploading');
    const frame = encodeUploadFrame({
      task,
      images: [...images.values()],
      rendererVersion: CLAY_WEB_CLIENT_RENDERER_VERSION,
    });
    const response = await fetchImpl(`${apiBase}/render-jobs/${task.taskId}/complete`, {
      method: 'POST',
      credentials: 'include',
      headers: {
        'content-type': 'application/octet-stream',
        'x-clay-render-client-id': clientId,
      },
      body: frame as unknown as BodyInit,
    });
    if (!response.ok) {
      const payload: unknown = await response.json().catch(() => null);
      const error = readErrorPayload(payload);
      if (error.code === 'CLAY_RENDER_TASK_CANCELED') {
        canceled += 1;
        await ackCancel(task.taskId);
        publish('idle');
        return;
      }
      if (error.needReload) {
        reloadOnce('提交渲染结果时版本不一致');
        return;
      }
      throw new Error(`上传渲染产物失败（HTTP ${response.status}）`);
    }
    const completed = await json(response, ClayRenderCompleteResponse);
    if (completed.state !== 'validated') {
      // 服务端在提交期间已转兜底：确认取消，不把本次计为客户端完成。
      canceled += 1;
      await ackCancel(task.taskId);
      publish('idle');
      return;
    }
  };

  async function tick(): Promise<void> {
    if (!started || busy) return;
    busy = true;
    try {
      const decision = decideDaemonAction({
        webgl: options.webglAvailable?.() ?? true,
        visible: isPageVisible(),
        enabled,
        registered: clientId !== null,
        busy: false,
      });
      if (decision === 'register') {
        await register();
        return;
      }
      if (decision !== 'claim') return;
      publish('claiming');
      const task = await claim();
      if (task === null) {
        publish(enabled ? 'idle' : 'disabled');
        return;
      }
      try {
        await upload(task);
        completed += 1;
        lastError = null;
        publish('idle');
      } catch (error: unknown) {
        const message = error instanceof Error ? error.message : String(error);
        if (error instanceof ClientRenderVersionMismatchError) {
          reloadOnce(message);
          return;
        }
        if (canceledTasks.delete(task.taskId)) {
          canceled += 1;
          await ackCancel(task.taskId);
          publish('idle');
        } else {
          // 客户端渲染失败必须可诊断；记录原因并释放任务，服务端 sweeper 兜底。
          console.warn(`[clay-render-daemon] 渲染任务失败：${message.slice(0, 500)}`);
          fail(error);
          await releaseTask(task, 'render_error');
        }
      } finally {
        currentTaskId = null;
        busy = false;
      }
    } catch (error) {
      fail(error);
    } finally {
      busy = false;
    }
  }

  return {
    async start() {
      if (started) return;
      wanted = true;
      started = true;
      try {
        const webgl = options.webglAvailable?.() ?? isWebglAvailable();
        if (!webgl) {
          publish('unsupported');
          return;
        }
        if (!(await checkVersionManifest())) return;
        if (renderer === null) {
          if (supportsRenderWorker()) {
            renderer = createWorkerClayRenderer();
            usingWorker = true;
          } else {
            renderer = createThreeClayClientRenderer();
          }
        }
        await register();
        if (typeof document !== 'undefined') {
          visibilityListener = () => {
            if (!isPageVisible() && clientId !== null) void heartbeatOnce();
            if (isPageVisible() && enabled) void tick();
          };
          document.addEventListener('visibilitychange', visibilityListener);
        }
        if (clientId !== null && enabled) void tick();
      } catch (error: unknown) {
        fail(error);
        started = false;
        // 注册失败（会话尚未就绪/网络抖动）退避重试；登出时壳层会 stop 并清掉定时器。
        const authBlocked = lastError?.includes('HTTP 401') === true || lastError?.includes('HTTP 403') === true;
        if (wanted && !authBlocked && retryTimer === null) {
          retryTimer = setTimeout(() => {
            retryTimer = null;
            if (wanted && !started) void this.start();
          }, 5_000);
        }
      }
    },
    async stop() {
      wanted = false;
      started = false;
      if (retryTimer !== null) {
        clearTimeout(retryTimer);
        retryTimer = null;
      }
      if (heartbeatTimer !== null) clearIntervalImpl(heartbeatTimer);
      if (claimTimer !== null) clearIntervalImpl(claimTimer);
      heartbeatTimer = null;
      claimTimer = null;
      if (visibilityListener !== null && typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', visibilityListener);
        visibilityListener = null;
      }
      renderer?.dispose?.();
      if (clientId !== null) {
        const id = clientId;
        clientId = null;
        await fetchImpl(`${apiBase}/render-clients/${id}`, {
          method: 'DELETE',
          credentials: 'include',
          keepalive: true,
        }).catch(() => undefined);
      }
      publish('stopped');
    },
    status,
    tick,
    heartbeat: heartbeatOnce,
  };
}

/** 单例便捷入口：壳层调用一次即可（重复调用幂等）。 */
let singleton: ClientRenderDaemon | null = null;

/**
 * 启动全局客户端渲染 daemon（幂等；WebGL2 不可用/灰度关闭时静默不工作）。
 *
 * @param options 注入点（生产零参）。
 * @returns daemon 句柄。
 */
export function startClientRenderDaemon(options: ClientRenderDaemonOptions = {}): ClientRenderDaemon {
  if (singleton === null) {
    singleton = createClientRenderDaemon(options);
    void singleton.start();
  }
  return singleton;
}

/** 测试/登出时重置单例。 */
export function stopClientRenderDaemon(): Promise<void> {
  const current = singleton;
  singleton = null;
  return current === null ? Promise.resolve() : current.stop();
}
