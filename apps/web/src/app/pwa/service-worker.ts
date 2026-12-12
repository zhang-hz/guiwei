/**
 * Service Worker 注册与更新信号接线（仅生产入口调用）。
 *
 * 行为：
 * - 注册 `/sw.js`（作用域 `/`）；
 * - 首次安装（尚无 controller）不提示更新；已有 controller 且新 Worker 进入 waiting 时，
 *   调用 {@link publishAppUpdateReady} 让壳层出现「有新版本」提示；
 * - 用户确认后 `activateAppUpdate()` 向 waiting Worker 发送 `SKIP_WAITING`，
 *   `controllerchange` 到达后刷新页面；
 * - 所有监听都可注入 fake，状态判定在浏览器之外可测。
 *
 * 边界：本模块不缓存资源（策略在 `public/sw.js`）；DEV 入口不调用注册函数，
 * 避免开发热更新与 Service Worker 缓存互相干扰。
 */
import { publishAppUpdateReady } from "./update-signal";

/** 最小 Service Worker 接口（真实对象结构兼容，测试可注入 fake）。 */
export interface ServiceWorkerLike {
  readonly state?: string;
  postMessage(message: unknown): void;
  addEventListener(type: string, listener: () => void): void;
}

/** 最小注册对象接口。 */
export interface ServiceWorkerRegistrationLike {
  readonly waiting: ServiceWorkerLike | null;
  readonly installing: ServiceWorkerLike | null;
  addEventListener(type: string, listener: () => void): void;
}

/** 最小容器接口。 */
export interface ServiceWorkerContainerLike {
  readonly controller: ServiceWorkerLike | null;
  addEventListener(type: string, listener: () => void): void;
  register(
    scriptUrl: string,
    options?: { scope?: string },
  ): Promise<ServiceWorkerRegistrationLike>;
}

/** 更新监听回调。 */
export interface UpdateWatchHandlers {
  /** 有新版本可用（已有旧版本在控制页面）。 */
  onUpdateReady: () => void;
  /** controller 变化；注册层用它刷新或继续等待用户确认。 */
  onControllerChange?: () => void;
}

/** 监听句柄。 */
export interface UpdateWatcher {
  /** 当前等待激活的新 Worker；没有则为 null。 */
  readonly waiting: ServiceWorkerLike | null;
  /** 主动检查一次注册状态（如从后台返回时）。 */
  check(): void;
}

/**
 * 判断是否应提示更新：必须已有旧版本在控制页面，且存在等待激活的新 Worker。
 * 首次安装（无 controller）不提示，避免新装用户看到无意义的“有新版本”。
 */
export function shouldPromptForUpdate(input: {
  hasController: boolean;
  hasWaiting: boolean;
}): boolean {
  return input.hasController && input.hasWaiting;
}

/** 监听注册对象的更新事件；返回可查询 waiting 的句柄。 */
export function watchServiceWorkerUpdates(
  container: ServiceWorkerContainerLike,
  registration: ServiceWorkerRegistrationLike,
  handlers: UpdateWatchHandlers,
): UpdateWatcher {
  let waiting: ServiceWorkerLike | null = null;

  const markReady = (): void => {
    const candidate = registration.waiting ?? registration.installing;
    if (!candidate) return;
    if (!shouldPromptForUpdate({ hasController: container.controller !== null, hasWaiting: true })) {
      return;
    }
    waiting = candidate;
    handlers.onUpdateReady();
  };

  registration.addEventListener("updatefound", () => {
    const installing = registration.installing;
    if (!installing) return;
    attachInstalling(installing);
  });

  /** 已挂过状态监听的 Worker；updatefound 与注册返回可能指向同一个对象。 */
  const tracked = new Set<ServiceWorkerLike>();

  /** 监听安装中 Worker 的状态；安装完成才进入“可提示”判定。 */
  function attachInstalling(installing: ServiceWorkerLike): void {
    if (tracked.has(installing)) return;
    tracked.add(installing);
    installing.addEventListener("statechange", () => {
      if (installing.state === "installed") markReady();
    });
  }
  // register() 返回前 updatefound 可能已触发；对当前 installing 补挂监听，避免漏掉更新。
  if (registration.installing) {
    attachInstalling(registration.installing);
    if (registration.installing.state === "installed") markReady();
  }
  container.addEventListener("controllerchange", () => {
    handlers.onControllerChange?.();
  });

  // 注册返回时可能已有等待中的新版本（例如页面在后台停留期间下载完成）。
  if (registration.waiting && container.controller !== null) {
    waiting = registration.waiting;
    handlers.onUpdateReady();
  }

  return {
    get waiting() {
      return waiting;
    },
    check: markReady,
  };
}

/** 已注册的更新句柄；由 `registerAppServiceWorker` 写入。 */
let activeUpdate: { readonly waiting: ServiceWorkerLike | null; readonly reload: () => void } | null =
  null;
let reloadRequested = false;

/** 获取默认 Service Worker 容器；不支持时返回 null。 */
function defaultContainer(): ServiceWorkerContainerLike | null {
  if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) return null;
  return navigator.serviceWorker as unknown as ServiceWorkerContainerLike;
}

export interface RegisterServiceWorkerOptions {
  container?: ServiceWorkerContainerLike | null;
  scriptUrl?: string;
  /** 发现新版本时的发布函数，默认写更新信号。 */
  publishUpdateReady?: () => void;
  /** 新版本接管后的刷新动作，默认整页刷新。 */
  reload?: () => void;
  /** 注册失败回调；默认开发期 warn，避免污染 console error 门禁。 */
  onError?: (error: unknown) => void;
}

/**
 * 注册 Service Worker 并接线更新提示。
 *
 * @returns 是否完成注册（不支持/失败时为 false）。
 */
export async function registerAppServiceWorker(
  options: RegisterServiceWorkerOptions = {},
): Promise<boolean> {
  const container = options.container === undefined ? defaultContainer() : options.container;
  if (!container) return false;
  const publish = options.publishUpdateReady ?? publishAppUpdateReady;
  const reload =
    options.reload ??
    (() => {
      window.location.reload();
    });
  const onError =
    options.onError ??
    ((error: unknown) => {
      console.warn("[pwa] Service Worker 注册失败", error);
    });

  reloadRequested = false;
  let watcher: UpdateWatcher | null = null;
  try {
    const registration = await container.register(options.scriptUrl ?? "/sw.js", { scope: "/" });
    watcher = watchServiceWorkerUpdates(container, registration, {
      onUpdateReady: publish,
      onControllerChange: () => {
        if (reloadRequested) {
          reload();
          return;
        }
        // 非用户触发的接管（如浏览器恢复）也刷新提示状态，避免 waiting 已消失还显示旧提示。
        watcher?.check();
      },
    });
    activeUpdate = {
      get waiting() {
        return watcher?.waiting ?? null;
      },
      reload,
    };
    return true;
  } catch (error) {
    onError(error);
    return false;
  }
}

/**
 * 用户确认更新：向 waiting Worker 发送 `SKIP_WAITING`，controllerchange 后刷新。
 *
 * @returns true 表示已请求 Worker 激活；false 表示没有可激活的 waiting Worker，
 * 调用方可直接刷新页面。
 */
export function activateAppUpdate(): boolean {
  const update = activeUpdate;
  if (!update || !update.waiting) return false;
  reloadRequested = true;
  update.waiting.postMessage({ type: "SKIP_WAITING" });
  return true;
}
