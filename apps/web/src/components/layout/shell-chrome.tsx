/**
 * 壳层 chrome 状态：页面与浮层把「需要壳层配合的状态」显式交给 AppShell。
 *
 * 解决的问题：页面 CSS 过去用 `.app:has(.scan-screen)` / `.app:has(.sheet)`
 * 从内容结构反推壳层状态，既绑定 DOM，又让壳层无法独立演进。现在由这里登记状态，
 * `DeviceShell` 输出到 `.app[data-*]`，框架 CSS 只读属性：
 * - `data-surface="paper|camera|scan"`：页面表面基调（壳层背景、页面外底色、
 *   系统顶部取色元素、Home 指示条）；`paper` 是常规页面默认值，深色取景表面由页面声明；
 * - `data-sheet-open="0|1"`：任一 Sheet 打开（浮层打开时暂停 HUD、隐藏 chrome）；
 * - `data-chrome-state="visible|hidden"` / `data-fab-state="visible|hidden"`：底部 chrome 可见性；
 * - `data-actions="0|1"`：当前页面是否有底部操作行（全局浮层据此避让，不遮挡主操作）。
 *
 * 登记语义：
 * - surface 用「后登记者生效」的栈：路由切换期间新旧脚手架可能短暂并存，最后挂载的页面优先；
 * - sheet 用计数：嵌套或连续打开多层浮层时，关闭其中一层不会提前恢复 chrome；
 * - 没有 Provider 的渲染（组件单测、SSR）拿到空实现，不报错，也不改变页面结构。
 */
import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";

/**
 * SSR / 组件单测没有 DOM 时退回 useEffect：避免 useLayoutEffect 在服务端渲染告警。
 * 浏览器端用 layout effect，保证首帧绘制前壳层状态已经生效。
 */
export const useIsomorphicLayoutEffect =
  typeof window === "undefined" ? useEffect : useLayoutEffect;

export type SurfaceTone = "paper" | "camera" | "scan";

export interface ShellChromeSnapshot {
  surface: SurfaceTone;
  sheetOpen: boolean;
  /** 当前页面是否渲染了底部操作行（主操作会占用视口底部）。 */
  actionsOpen: boolean;
}

export interface ShellChromeApi {
  /** 页面声明当前表面基调；返回注销函数，由脚手架卸载时调用。 */
  claimSurface(tone: Exclude<SurfaceTone, "paper">): () => void;
  /** 浮层声明自身处于打开状态；返回注销函数。 */
  claimSheetOpen(): () => void;
  /** 页面声明底部操作行存在；返回注销函数，供全局浮层避让主操作。 */
  claimActions(): () => void;
}

const NOOP_API: ShellChromeApi = {
  claimSurface: () => () => undefined,
  claimSheetOpen: () => () => undefined,
  claimActions: () => () => undefined,
};

const DEFAULT_STATE: ShellChromeSnapshot = { surface: "paper", sheetOpen: false, actionsOpen: false };

const ShellChromeApiContext = createContext<ShellChromeApi>(NOOP_API);
const ShellChromeStateContext = createContext<ShellChromeSnapshot>(DEFAULT_STATE);

interface SurfaceClaim {
  id: number;
  tone: Exclude<SurfaceTone, "paper">;
}

export function ShellChromeProvider({ children }: { children: ReactNode }) {
  const [surfaces, setSurfaces] = useState<SurfaceClaim[]>([]);
  const [sheetCount, setSheetCount] = useState(0);
  const [actionCount, setActionCount] = useState(0);
  const nextIdRef = useRef(1);

  const api = useMemo<ShellChromeApi>(
    () => ({
      claimSurface(tone) {
        const id = nextIdRef.current;
        nextIdRef.current += 1;
        setSurfaces((claims) => [...claims, { id, tone }]);
        return () => setSurfaces((claims) => claims.filter((claim) => claim.id !== id));
      },
      claimSheetOpen() {
        setSheetCount((count) => count + 1);
        let released = false;
        return () => {
          if (released) return;
          released = true;
          setSheetCount((count) => Math.max(0, count - 1));
        };
      },
      claimActions() {
        setActionCount((count) => count + 1);
        let released = false;
        return () => {
          if (released) return;
          released = true;
          setActionCount((count) => Math.max(0, count - 1));
        };
      },
    }),
    [],
  );

  const surface: SurfaceTone =
    surfaces.length > 0 ? surfaces[surfaces.length - 1]!.tone : DEFAULT_STATE.surface;
  const state = useMemo<ShellChromeSnapshot>(
    () => ({ surface, sheetOpen: sheetCount > 0, actionsOpen: actionCount > 0 }),
    [surface, sheetCount, actionCount],
  );

  return (
    <ShellChromeApiContext.Provider value={api}>
      <ShellChromeStateContext.Provider value={state}>{children}</ShellChromeStateContext.Provider>
    </ShellChromeApiContext.Provider>
  );
}

/** 发布端（页面/浮层）使用；Provider 外返回空实现。 */
export function useShellChrome(): ShellChromeApi {
  return useContext(ShellChromeApiContext);
}

/** 消费端（AppShell）使用；Provider 外始终是默认值。 */
export function useShellChromeState(): ShellChromeSnapshot {
  return useContext(ShellChromeStateContext);
}
