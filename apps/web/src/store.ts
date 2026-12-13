import { create } from "zustand";
import { persist } from "zustand/middleware";
import type {
  Cabinet,
  Container,
  ContrastLevel,
  GlassLevel,
  Item,
  ItemStatus,
  Mood,
  StackPlacement,
} from "./data/model";
import { CABINETS, CONTAINERS, ITEMS } from "./data/mock";
import { adjustStockTo, restockStock, takeFromStock } from "./core/stock";

/** 轻提示语气：成功表示用户动作已生效；错误只作短提示，持久信息必须落通知中心/行内。 */
export type ToastTone = "success" | "error";

/**
 * 轻提示生命周期（毫秒）。
 *
 * 通道约定 2.6–3.6s：成功 2.6s 足够读完“结果+下一步”，失败 3.6s 留出辨认原因的
 * 时间；两者都不进入历史，失败的可处理信息由通知中心/任务卡持久承载。
 */
export const TOAST_DURATION_MS: Readonly<Record<ToastTone, number>> = {
  success: 2600,
  error: 3600,
};

/** 轻提示可选参数；调用方只传语气，时长默认按通道约定。 */
export interface ToastOptions {
  /** 语气；默认 success（现有调用点保留“已生效”语义）。 */
  tone?: ToastTone;
  /** 覆盖默认生命周期（毫秒）；长文案可略延长，但不得超过 3600。 */
  durationMs?: number;
}

interface ToastState {
  id: number;
  text: string;
  tone: ToastTone;
}

interface NewContainerInput {
  cabinetId: string;
  cellKey: string;
  parentContainerId?: string;
  kind: Container["kind"];
  name: string;
  color: string;
  compartments?: Container["compartments"];
  placement?: StackPlacement;
  stackIndex?: number;
}

interface AppStore {
  mood: Mood;
  glassLevel: GlassLevel;
  reduceMotion: boolean;
  contrast: ContrastLevel;
  aiEnabled: boolean;
  doorsOpen: boolean;
  selectedCell: string | null;
  selectedCabinetId: string | null;
  focusedItemId: string | null;
  items: Item[];
  cabinets: Cabinet[];
  containers: Container[];
  favorites: Record<string, boolean>;
  toast: ToastState | null;
  setMood: (mood: Mood) => void;
  setGlassLevel: (level: GlassLevel) => void;
  /** 设置对比度档（本机偏好，持久化在 guiwei-prototype；不同步给其他成员）。 */
  setContrast: (contrast: ContrastLevel) => void;
  toggleAi: () => void;
  setDoorsOpen: (open: boolean) => void;
  toggleDoors: () => void;
  setSelectedCell: (key: string | null) => void;
  setFocusedItemId: (id: string | null) => void;
  addItem: (item: Item) => void;
  updateItem: (id: string, patch: Partial<Item>) => void;
  removeItem: (id: string) => void;
  splitItem: (id: string) => number;
  takeItem: (id: string, amount: number, note?: string) => number;
  restockItem: (id: string, amount: number, note?: string) => number;
  adjustStock: (id: string, remaining: number, note?: string) => void;
  setItemStatus: (id: string, status: ItemStatus) => void;
  addCabinet: (cabinet: Cabinet) => void;
  updateCabinet: (cabinet: Cabinet) => void;
  removeCabinet: (id: string) => void;
  duplicateCabinet: (id: string) => string | null;
  addContainer: (input: NewContainerInput) => string;
  updateContainer: (id: string, patch: Partial<Container>) => void;
  removeContainer: (id: string) => void;
  toggleFavorite: (id: string) => void;
  showToast: (text: string, options?: ToastOptions) => void;
  clearToast: () => void;
}

let toastTimer: ReturnType<typeof setTimeout> | null = null;
let toastSeq = 0;
let idSeq = 0;

const nextId = (prefix: string) => {
  idSeq += 1;
  return `${prefix}-${Date.now().toString(36)}-${idSeq}`;
};

const CN_NUMERALS = ["①", "②", "③", "④", "⑤", "⑥", "⑦", "⑧", "⑨", "⑩"];

export const useApp = create<AppStore>()(
  persist(
    (set, get) => ({
      mood: "porcelain",
      glassLevel: "full",
      reduceMotion: false,
      contrast: "standard",
      aiEnabled: true,
      doorsOpen: true,
      selectedCell: null,
      selectedCabinetId: null,
      focusedItemId: null,
      items: ITEMS,
      cabinets: CABINETS,
      containers: CONTAINERS,
      favorites: { "item-40": true },
      toast: null,

      setMood: (mood) => set({ mood }),
      setGlassLevel: (glassLevel) => set({ glassLevel }),
      setContrast: (contrast) => set({ contrast }),
      toggleAi: () => set({ aiEnabled: !get().aiEnabled }),
      setDoorsOpen: (doorsOpen) => set({ doorsOpen }),
      toggleDoors: () => set({ doorsOpen: !get().doorsOpen }),
      setSelectedCell: (selectedCell) => set({ selectedCell }),
      setFocusedItemId: (focusedItemId) => set({ focusedItemId }),

      addItem: (item) => set({ items: [item, ...get().items] }),
      updateItem: (id, patch) =>
        set({
          items: get().items.map((item) => (item.id === id ? { ...item, ...patch } : item)),
        }),
      removeItem: (id) =>
        set({ items: get().items.filter((item) => item.id !== id) }),

      takeItem: (id, amount, note) => {
        const item = get().items.find((entry) => entry.id === id);
        if (!item) return 0;
        const change = takeFromStock(item, amount, { note, by: "林太" });
        if (!change) return 0;
        set({
          items: get().items.map((entry) => (entry.id === id ? change.item : entry)),
        });
        return change.amount;
      },

      restockItem: (id, amount, note) => {
        const item = get().items.find((entry) => entry.id === id);
        if (!item) return 0;
        const change = restockStock(item, amount, { note, by: "林太" });
        if (!change) return 0;
        set({
          items: get().items.map((entry) => (entry.id === id ? change.item : entry)),
        });
        return change.amount;
      },

      adjustStock: (id, value, note) => {
        const item = get().items.find((entry) => entry.id === id);
        if (!item) return;
        const change = adjustStockTo(item, value, { note, by: "林太" });
        if (!change) return;
        set({
          items: get().items.map((entry) => (entry.id === id ? change.item : entry)),
        });
      },

      setItemStatus: (id, status) =>
        set({
          items: get().items.map((item) =>
            item.id === id
              ? { ...item, status, lastUsed: status === "stored" ? "刚刚归位" : item.lastUsed }
              : item,
          ),
        }),

      splitItem: (id) => {
        const item = get().items.find((entry) => entry.id === id);
        if (!item || item.quantity <= 1) return 0;
        const count = Math.min(99, Math.round(item.quantity));
        const copies: Item[] = Array.from({ length: count }).map((_, index) => ({
          ...item,
          id: `${item.id}-split-${index}-${Date.now().toString(36)}`,
          name: `${item.name} ${CN_NUMERALS[index] ?? `${index + 1}`}`,
          quantity: 1,
          tags: [...item.tags, "集合拆分"],
        }));
        set({
          items: get().items.flatMap((entry) => (entry.id === id ? copies : [entry])),
        });
        return count;
      },

      addCabinet: (cabinet) => set({ cabinets: [...get().cabinets, cabinet] }),
      updateCabinet: (cabinet) =>
        set({
          cabinets: get().cabinets.map((entry) =>
            entry.id === cabinet.id ? cabinet : entry,
          ),
        }),
      removeCabinet: (id) =>
        set({
          cabinets: get().cabinets.filter((cabinet) => cabinet.id !== id),
          items: get().items.filter((item) => item.cabinetId !== id),
          containers: get().containers.filter((container) => container.cabinetId !== id),
        }),
      duplicateCabinet: (id) => {
        const source = get().cabinets.find((cabinet) => cabinet.id === id);
        if (!source) return null;
        const copy: Cabinet = {
          ...source,
          id: nextId("cab"),
          name: `${source.name} 副本`,
          structure: {
            ...source.structure,
            version: source.structure.version + 1,
            sections: source.structure.sections.map((section) => ({
              ...section,
              rows: section.rows.map((row) => ({ ...row })),
            })),
          },
        };
        set({ cabinets: [...get().cabinets, copy] });
        return copy.id;
      },

      addContainer: (input) => {
        const container: Container = {
          id: nextId("con"),
          cabinetId: input.cabinetId,
          cellKey: input.cellKey,
          parentContainerId: input.parentContainerId,
          kind: input.kind,
          name: input.name,
          color: input.color,
          compartments: input.compartments,
          placement: input.placement,
          stackIndex: input.stackIndex,
        };
        set({ containers: [...get().containers, container] });
        return container.id;
      },
      updateContainer: (id, patch) =>
        set({
          containers: get().containers.map((container) =>
            container.id === id ? { ...container, ...patch } : container,
          ),
        }),
      removeContainer: (id) => {
        const containers = get().containers;
        const removed = new Set<string>([id]);
        let changed = true;
        while (changed) {
          changed = false;
          for (const container of containers) {
            if (
              container.parentContainerId &&
              removed.has(container.parentContainerId) &&
              !removed.has(container.id)
            ) {
              removed.add(container.id);
              changed = true;
            }
          }
        }
        set({
          containers: containers.filter((container) => !removed.has(container.id)),
          items: get().items.map((item) =>
            item.containerId && removed.has(item.containerId)
              ? { ...item, containerId: undefined }
              : item,
          ),
        });
      },

      toggleFavorite: (id) =>
        set({ favorites: { ...get().favorites, [id]: !get().favorites[id] } }),
      showToast: (text, options) => {
        toastSeq += 1;
        const id = toastSeq;
        const tone = options?.tone ?? "success";
        const duration = options?.durationMs ?? TOAST_DURATION_MS[tone];
        if (toastTimer) clearTimeout(toastTimer);
        set({ toast: { id, text, tone } });
        toastTimer = setTimeout(() => {
          if (get().toast?.id === id) set({ toast: null });
        }, duration);
      },
      clearToast: () => {
        if (toastTimer) clearTimeout(toastTimer);
        set({ toast: null });
      },
    }),
    {
      name: "guiwei-prototype",
      partialize: (state) => ({
        mood: state.mood,
        glassLevel: state.glassLevel,
        contrast: state.contrast,
        aiEnabled: state.aiEnabled,
        favorites: state.favorites,
      }),
    },
  ),
);

export function useItem(id: string | undefined): Item | undefined {
  const items = useApp((s) => s.items);
  return id ? items.find((i) => i.id === id) : undefined;
}
