/**
 * ScreenScaffold：页面唯一允许的根结构。
 *
 * 它把「顶部安全区、导航、工具栏、唯一滚动视口」变成固定网格行，页面只填写每行内容：
 * - 导航/页头不会随内容滚走（D2 同类问题的统一解法）；
 * - 滚动只发生在 `.screen__body[data-scroll-root]`，路由滚动恢复与审计有稳定锚点；
 * - 底部不留固定操作条/条带：所有底部动作（悬浮主操作或批量/表单操作组）都渲染在
 *   安全区之上的浮动坞里，坞容器透明、只有控件有视觉；内容末端按实测坞高让位。
 *   页面不得再声明 pinned 操作行；底部安全区不占布局行——滚动视口铺到视口真实底边，
 *   内容在滚动中穿过 Home 指示条区域，静止时由内容末端 padding 让最后一块内容停在
 *   安全区之上（与 tab 页浮动 chrome 的行为统一）。仅不滚动的沉浸页保留安全区行。
 *
 * 页面不得自行声明 `position: fixed` 的顶部/底部层，也不得写 padding-top 魔数。
 */
import { useRef, type ReactNode, type RefObject, type UIEvent } from "react";

import { Icon } from "../../lib/icons";
import { useIsomorphicLayoutEffect, useShellChrome, type SurfaceTone } from "./shell-chrome";

export type ScaffoldKind = "tab" | "pushed" | "auth" | "immersive";
export type ScaffoldMeasure = "read" | "form" | "page" | "none";
/**
 * @deprecated 导航行高度已收敛为全局唯一契约（`--nav-row-h`：44pt 内容槽 + 上下固定
 * 避让），不存在按页面切换的 regular/roomy 两套顶部基线。该类型只为兼容尚未清理的
 * 页面调用保留，传入 `navSize` 不产生视觉差异，页面迁移完成后删除。
 */
export type ScaffoldNavSize = "regular" | "roomy";

export interface ScreenScaffoldProps {
  /** 页面类型；由路由表推导，页面不得自行改写成其它类型。 */
  kind?: ScaffoldKind;
  /** 导航标题与副标题（kind=pushed/auth 时渲染）。 */
  title?: string;
  subtitle?: string;
  /** 返回动作；不传则不渲染返回按钮。 */
  onBack?: () => void;
  /** 导航右侧动作（1–2 个 44×44 控件）。 */
  navRight?: ReactNode;
  /**
   * @deprecated 所有 pushed 页导航行统一使用全局 `--nav-row-h`：44pt 内容槽 +
   * 上下固定避让，标题与副标题必须在内容槽内，不得把行撑高。该 prop 仅为兼容尚未
   * 清理的页面调用保留，传入不产生视觉差异。
   */
  navSize?: ScaffoldNavSize;
  /**
   * 固定页头行（tab 页需要常驻页头时使用，例如家庭页的大标题）。
   * 与 title/onBack 的导航行互斥，二者都占用网格第 2 行。
   */
  header?: ReactNode;
  /** 导航之下、滚动区之上的固定工具行（筛选、搜索、分段）。 */
  toolbar?: ReactNode;
  /**
   * 浮动操作组（批量选择条、表单提交等）：与 `actionDock` 渲染在同一个透明浮动坞内，
   * 不占网格行、不画通栏背景/分隔线。两者同时传入时 `actionDock` 优先（页面只应传一个）。
   */
  actionBar?: ReactNode;
  /**
   * 悬浮操作入口（胶囊/圆形动作）：绝对定位浮在安全区上方（底边距 --dock-gap），
   * 不占脚手架网格行、不画通栏背景/分隔线；只有内部控件有视觉。
   * 与 actionBar 同属浮动坞，actionDock 优先；滚动内容按坞实测高度让出末端空间。
   */
  actionDock?: ReactNode;
  /** 非 ready 页面态；提供时替代 children 渲染。 */
  state?: ReactNode | null;
  /** 滚动容器引用；需要命令式滚动或「回到顶部」时使用。 */
  scrollRef?: RefObject<HTMLDivElement | null>;
  /** 滚动状态变化（导航/固定页头滚动玻璃的显隐）；页面不自行监听滚动改壳层。 */
  onScrolledChange?: (scrolled: boolean) => void;
  /** 内容列宽度上限；默认 --measure-page。 */
  measure?: ScaffoldMeasure;
  /**
   * 页面表面基调：`paper` 是常规页面（默认），`camera` / `scan` 会让壳层切换
   * `.app-bg`、页面外底色（系统顶部取色元素的颜色来源）与 Home 指示条。
   * 这是页面改壳层视觉的唯一入口；页面不得再写 `.app:has(...)` 或直接改 `.app-bg`。
   */
  surface?: SurfaceTone;
  className?: string;
  bodyClassName?: string;
  testId?: string;
  children: ReactNode;
}

export function ScreenScaffold({
  kind = "pushed",
  title,
  subtitle,
  onBack,
  navRight,
  header,
  toolbar,
  actionBar,
  actionDock,
  state = null,
  scrollRef,
  onScrolledChange,
  measure = "page",
  surface = "paper",
  className = "",
  bodyClassName = "",
  testId,
  children,
}: ScreenScaffoldProps) {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const dockRef = useRef<HTMLDivElement | null>(null);
  const lastScrolledRef = useRef(false);
  const shellChrome = useShellChrome();
  const showsNav = !header && Boolean(title || onBack || navRight);
  /*
   * 底部只有一条规则：所有动作都进安全区之上的浮动坞。
   * actionBar（批量条/表单提交组）与 actionDock（单胶囊主操作）只是坞内内容不同，
   * 不再有 pinned 网格操作行；同一页面只应传其中一个，actionDock 优先。
   */
  const hasFloatingActions = Boolean(actionDock || actionBar);
  const showsActions = hasFloatingActions && state === null;
  const floatingActions = actionDock ?? actionBar;
  /*
   * 顶部滚动玻璃只挂在「有固定顶部行」的脚手架上：导航行、固定页头行与工具行
   * （第 2、3 行）决定材质覆盖范围；沉浸页没有滚动，不渲染。
   */
  const hasTopChrome = showsNav || Boolean(header) || Boolean(toolbar);

  // 只登记非默认基调：paper 不占用状态栈，页面切回普通页时壳层自动回落到路由默认表面。
  useIsomorphicLayoutEffect(() => {
    if (surface === "paper") return;
    return shellChrome.claimSurface(surface);
  }, [shellChrome, surface]);

  // 底部操作行占用屏幕最后一行：登记给壳层，任务胶囊/Toast 等全局浮层据此避让主操作。
  useIsomorphicLayoutEffect(() => {
    if (!showsActions) return;
    return shellChrome.claimActions();
  }, [shellChrome, showsActions]);

  /*
   * 悬浮操作坞不占网格行，内容末端要让出「坞高 + 坞间距 + 固定呼吸」才能滚到坞之上。
   * 坞高必须实测：表单坞会多出一行状态说明（离线/只读/未保存），说明换行时固定按钮高度
   * 会遮住最后一块内容。高度写入 `.screen` 的 --screen-dock-h，由 shell.css 消费；
   * 页面不写固定 px，也不按页面名加变体。
   */
  useIsomorphicLayoutEffect(() => {
    const root = rootRef.current;
    const dock = dockRef.current;
    if (!root) return;
    if (!dock) {
      root.style.removeProperty("--screen-dock-h");
      return;
    }
    const apply = () => {
      root.style.setProperty("--screen-dock-h", `${Math.ceil(dock.getBoundingClientRect().height)}px`);
    };
    apply();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(apply);
    observer.observe(dock);
    return () => observer.disconnect();
  }, [showsActions]);

  const bindScrollBody = (node: HTMLDivElement | null) => {
    if (scrollRef) scrollRef.current = node;
  };

  const handleScroll = (event: UIEvent<HTMLDivElement>) => {
    const scrolled = event.currentTarget.scrollTop > 2;
    if (scrolled === lastScrolledRef.current) return;
    lastScrolledRef.current = scrolled;
    if (rootRef.current) rootRef.current.dataset.scrolled = scrolled ? "1" : "0";
    onScrolledChange?.(scrolled);
  };

  return (
    <div
      ref={rootRef}
      className={`screen screen--${kind} ${className}`.trim()}
      data-scaffold={kind}
      data-nav={showsNav ? "1" : "0"}
      data-dock={showsActions ? "1" : undefined}
      data-scrolled="0"
      data-testid={testId}
    >
      <div className="screen__safe-top" aria-hidden="true" />

      {/*
       * 顶部滚动玻璃：两层材质（先绘制的轻模糊底 + 其上的重模糊与填充）只做视觉，
       * 不占网格行高、不吃指针事件。材质从导航行顶开始，越过固定行下边界后继续
       * 在滚动视口顶端渐隐，因此被裁切的内容不会在行底露出直边。
       */}
      {hasTopChrome && kind !== "immersive" && (
        <>
          <div className="screen__scroll-fade" aria-hidden="true" />
          <div className="screen__chrome-glass" aria-hidden="true">
            <div className="screen__chrome-glass-blur" aria-hidden="true" />
          </div>
        </>
      )}

      {showsNav && (
        <div className="screen__nav" data-scaffold-nav>
          <div className="screen__nav-leading">
            {onBack && (
              <button
                type="button"
                className="nav-circle glass glass-interactive"
                onClick={onBack}
                aria-label="返回"
              >
                <Icon name="chevronLeft" size={21} strokeWidth={2.1} />
              </button>
            )}
          </div>
          <div className="screen__nav-titles">
            {title && <div className="screen__nav-title">{title}</div>}
            {subtitle && <div className="screen__nav-subtitle">{subtitle}</div>}
          </div>
          <div className="screen__nav-right">{navRight}</div>
        </div>
      )}

      {header && (
        <div className="screen__header" data-scaffold-header>
          <div className={`page-column page-column--${measure}`}>{header}</div>
        </div>
      )}

      {toolbar && <div className="screen__toolbar">{toolbar}</div>}

      <div
        className={`screen__body ${bodyClassName}`.trim()}
        data-scroll-root
        ref={bindScrollBody}
        onScroll={handleScroll}
      >
        <div className={`page-column page-column--${measure}`}>{state ?? children}</div>
      </div>

      {/* 底部安全区占位只在不滚动的沉浸页参与布局；滚动脚手架把它并入内容末端 padding。 */}
      <div className="screen__safe-bottom" aria-hidden="true" />

      {/* 浮动坞不占网格行：浮在安全区上方，容器透明；内容按实测坞高让位。 */}
      {showsActions && (
        <div className="screen__dock" ref={dockRef} data-testid="screen-dock" data-measure={measure}>
          {floatingActions}
        </div>
      )}
    </div>
  );
}
