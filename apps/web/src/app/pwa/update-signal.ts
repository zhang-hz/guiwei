/**
 * PWA 版本更新信号。
 *
 * 定位：Service Worker 注册层检测到新版本可用时调用 {@link publishAppUpdateReady}，
 * 壳层据此显示「有新版本，刷新后生效」提示。提示只由用户确认后刷新，不静默强制刷新，
 * 避免丢失正在编辑的草稿。
 *
 * 边界：本模块不注册 Service Worker、不缓存资源；构建产物与更新检测策略属于部署与
 * Service Worker 层，壳层只消费「有新版本」这一事实。
 */
type UpdateListener = (version: number) => void;

let readyVersion = 0;
const listeners = new Set<UpdateListener>();

/** 发布「有新版本可用」信号；重复发布递增版本号，已被用户稍后处理的提示会再次出现。 */
export function publishAppUpdateReady(): void {
  readyVersion += 1;
  for (const listener of listeners) listener(readyVersion);
}

/** 订阅更新信号；返回取消订阅函数，组件卸载时必须调用。 */
export function subscribeAppUpdate(listener: UpdateListener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** 当前待处理的更新版本号；0 表示没有待处理更新。 */
export function getAppUpdateVersion(): number {
  return readyVersion;
}
