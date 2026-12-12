import { describe, expect, it, vi } from "vitest";

import {
  activateAppUpdate,
  registerAppServiceWorker,
  shouldPromptForUpdate,
  watchServiceWorkerUpdates,
  type ServiceWorkerContainerLike,
  type ServiceWorkerLike,
  type ServiceWorkerRegistrationLike,
} from "./service-worker";

type Listener = () => void;

function createWorker() {
  const listeners = new Set<Listener>();
  let state = "installing";
  const worker: ServiceWorkerLike & { setState(next: string): void } = {
    get state() {
      return state;
    },
    postMessage: vi.fn<(message: unknown) => void>(),
    addEventListener(type, listener) {
      if (type === "statechange") listeners.add(listener);
    },
    setState(next) {
      state = next;
      for (const listener of listeners) listener();
    },
  };
  return worker;
}

function createRegistration(installing: ServiceWorkerLike | null) {
  const listeners = new Map<string, Set<Listener>>();
  const registration = {
    waiting: null as ServiceWorkerLike | null,
    installing,
    addEventListener(type: string, listener: Listener) {
      const set = listeners.get(type) ?? new Set<Listener>();
      set.add(listener);
      listeners.set(type, set);
    },
    emit(type: string) {
      for (const listener of listeners.get(type) ?? []) listener();
    },
  };
  return registration;
}

function createContainer(options: {
  controller: ServiceWorkerLike | null;
  registration: ServiceWorkerRegistrationLike;
}) {
  const listeners = new Map<string, Set<Listener>>();
  const container: ServiceWorkerContainerLike & { emit(type: string): void } = {
    controller: options.controller,
    addEventListener(type, listener) {
      const set = listeners.get(type) ?? new Set<Listener>();
      set.add(listener);
      listeners.set(type, set);
    },
    register: vi.fn(async () => options.registration),
    emit(type) {
      for (const listener of listeners.get(type) ?? []) listener();
    },
  };
  return container;
}

describe("Service Worker 更新判定", () => {
  it("首次安装不提示，只有已有 controller 且 waiting 时才提示", () => {
    expect(shouldPromptForUpdate({ hasController: false, hasWaiting: true })).toBe(false);
    expect(shouldPromptForUpdate({ hasController: true, hasWaiting: false })).toBe(false);
    expect(shouldPromptForUpdate({ hasController: true, hasWaiting: true })).toBe(true);
  });

  it("没有 waiting Worker 时不激活，调用方可直接刷新", () => {
    expect(activateAppUpdate()).toBe(false);
  });

  it("updatefound → installed 后发布更新信号并记录 waiting", () => {
    const installing = createWorker();
    const registration = createRegistration(installing);
    const controller = createWorker();
    const container = createContainer({ controller, registration });
    const onUpdateReady = vi.fn();

    const watcher = watchServiceWorkerUpdates(container, registration, { onUpdateReady });
    registration.emit("updatefound");
    expect(onUpdateReady).not.toHaveBeenCalled();

    registration.waiting = installing;
    installing.setState("installed");

    expect(onUpdateReady).toHaveBeenCalledTimes(1);
    expect(watcher.waiting).toBe(installing);
  });

  it("首次安装（无 controller）不发布提示", () => {
    const installing = createWorker();
    const registration = createRegistration(installing);
    const container = createContainer({ controller: null, registration });
    const onUpdateReady = vi.fn();

    watchServiceWorkerUpdates(container, registration, { onUpdateReady });
    registration.emit("updatefound");
    registration.waiting = installing;
    installing.setState("installed");

    expect(onUpdateReady).not.toHaveBeenCalled();
  });

  it("register 返回时 Worker 已安装完成也能补发提示", () => {
    const installing = createWorker();
    installing.setState("installed");
    const registration = createRegistration(installing);
    const container = createContainer({ controller: createWorker(), registration });
    const onUpdateReady = vi.fn();

    watchServiceWorkerUpdates(container, registration, { onUpdateReady });

    expect(onUpdateReady).toHaveBeenCalledTimes(1);
  });

  it("注册返回时已有 waiting 新版本会立即提示", () => {
    const waiting = createWorker();
    const registration = createRegistration(null);
    registration.waiting = waiting;
    const container = createContainer({ controller: createWorker(), registration });
    const onUpdateReady = vi.fn();

    const watcher = watchServiceWorkerUpdates(container, registration, { onUpdateReady });
    expect(onUpdateReady).toHaveBeenCalledTimes(1);
    expect(watcher.waiting).toBe(waiting);
  });

  it("controllerchange 通知注册层，用于刷新或复核状态", () => {
    const registration = createRegistration(null);
    const container = createContainer({ controller: createWorker(), registration });
    const onControllerChange = vi.fn();

    watchServiceWorkerUpdates(container, registration, {
      onUpdateReady: vi.fn(),
      onControllerChange,
    });
    container.emit("controllerchange");

    expect(onControllerChange).toHaveBeenCalledTimes(1);
  });

  it("注册后用户确认：发送 SKIP_WAITING，controllerchange 后刷新", async () => {
    const waiting = createWorker();
    const registration = createRegistration(null);
    registration.waiting = waiting;
    const controller = createWorker();
    const container = createContainer({ controller, registration });
    const publish = vi.fn();
    const reload = vi.fn();

    const registered = await registerAppServiceWorker({
      container,
      publishUpdateReady: publish,
      reload,
    });

    expect(registered).toBe(true);
    expect(publish).toHaveBeenCalledTimes(1);
    expect(activateAppUpdate()).toBe(true);
    expect(waiting.postMessage).toHaveBeenCalledWith({ type: "SKIP_WAITING" });
    expect(reload).not.toHaveBeenCalled();

    container.emit("controllerchange");
    expect(reload).toHaveBeenCalledTimes(1);
  });
});
