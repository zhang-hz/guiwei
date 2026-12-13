import type { Cabinet, Container, Item } from "../data/model";

/**
 * 3D 柜体快照缓存。
 *
 * 目的：打开柜体页时先显示上一张真实 3D 渲染快照，掩盖首次 3D 编译/上传耗时；
 * 实景首帧完成后由 Canvas 接管，不改变 DPR、MSAA、阴影或几何质量。
 *
 * 数据只保存在内存和当前标签页的 sessionStorage，不写入服务器。
 */
const STORAGE_PREFIX = "guiwei.scene-poster.v1:";
const memory = new Map<string, string>();
const listeners = new Set<() => void>();
const MAX_ENTRIES = 12;

function hash(value: string): string {
  let hashValue = 0x811c9dc5;
  for (let index = 0; index < value.length; index += 1) {
    hashValue ^= value.charCodeAt(index);
    hashValue = Math.imul(hashValue, 0x01000193);
  }
  return (hashValue >>> 0).toString(36);
}

export interface ScenePosterInput {
  cabinet: Cabinet;
  items: Item[];
  containers: Container[];
  mood: string;
  doorsOpen: boolean;
  viewport: string;
}

function signature(input: ScenePosterInput): string {
  return JSON.stringify({
    cabinet: [
      input.cabinet.id,
      input.cabinet.name,
      input.cabinet.template,
      input.cabinet.dimsCm,
      input.cabinet.structure,
    ],
    items: input.items.map((item) => [
      item.id,
      item.cellKey,
      item.containerId ?? "",
      item.color,
      item.size,
      item.rotationY,
      item.modelScale,
      item.status,
    ]),
    containers: input.containers.map((container) => [
      container.id,
      container.cellKey,
      container.parentContainerId ?? "",
      container.kind,
      container.color,
      container.compartments,
      container.placement,
    ]),
    mood: input.mood,
    doorsOpen: input.doorsOpen,
    viewport: input.viewport,
  });
}

export function scenePosterKey(input: ScenePosterInput): string {
  return STORAGE_PREFIX + hash(signature(input));
}

export function sceneViewportKey(): string {
  const app = document.querySelector<HTMLElement>(".app");
  const rect = app?.getBoundingClientRect();
  const width = Math.round(rect?.width || window.innerWidth);
  const height = Math.round(rect?.height || window.innerHeight);
  return `${width}x${height}`;
}

export function getScenePoster(key: string | null | undefined): string | null {
  if (!key) return null;
  const cached = memory.get(key);
  if (cached) return cached;
  try {
    const stored = window.sessionStorage.getItem(key);
    if (stored) {
      memory.set(key, stored);
      return stored;
    }
  } catch {
    // Safari 隐私模式或存储配额耗尽时只使用内存缓存。
  }
  return null;
}

export function setScenePoster(key: string, dataUrl: string): void {
  memory.set(key, dataUrl);
  if (memory.size > MAX_ENTRIES) {
    const oldest = memory.keys().next().value;
    if (oldest) memory.delete(oldest);
  }
  try {
    window.sessionStorage.setItem(key, dataUrl);
  } catch {
    // 存储失败不影响实时 3D。
  }
  for (const listener of listeners) listener();
}

export function subscribeScenePosters(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
