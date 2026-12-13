/**
 * FormOutline：长表单的吸顶分组大纲。
 *
 * 职责：
 * - 把当前表单的分组标题排成一行横向可滚动的大纲，滚动时吸在滚动视口顶部；
 * - 按滚动位置高亮当前分组（scroll spy），点击分组把该分组滚到吸顶大纲下方；
 * - 吸顶高度写入 `--form-outline-h`（44pt），分组原语的 `scroll-margin-top` 读取它，
 *   因此锚点、错误定位与用户点击都不会把标题藏在吸顶条下面。
 *
 * 边界：
 * - 只做导航，不承载字段/校验/保存；不读取 feature 数据；
 * - 只服务滚动容器为 `[data-scroll-root]` 的页面（ScreenScaffold 唯一滚动视口）；
 *   找不到滚动容器时退化为静态行（不报错、不吸顶）；
 * - 不写页面 gutter/安全区：左右留白由页面内容列承担。
 *
 * 依赖方向：components/layout → lib/use-reduced-motion；不依赖页面/feature。
 *
 * 关键不变量：
 * - 大纲高度恒为 44pt（--form-outline-h），与 FieldGroup 的 scroll-margin-top 对齐；
 * - 分项命中区不另开视觉盒：分项撑满 44pt 行高，视觉与可点区域同一（HIG ≥44pt）；
 * - 高亮只由「分组顶边越过大纲底边」决定，滚动过程中最多一个分组处于当前态；
 * - 点击滚动使用平滑行为（reduce motion 时立即跳转），不改变焦点顺序之外的表单状态。
 */
import { useEffect, useRef, useState } from "react";

import { usePrefersReducedMotion } from "../../lib/use-reduced-motion";

import styles from "./FormOutline.module.css";

/** 大纲中的一个分组：id 必须与 FieldGroup 的 id 一致。 */
export interface FormOutlineItem {
  /** 分组锚点 id。 */
  id: string;
  /** 大纲文案（2–4 字，例如「基本信息」）。 */
  label: string;
}

export interface FormOutlineProps {
  /** 分组列表，顺序即阅读顺序。 */
  items: readonly FormOutlineItem[];
  /** 根节点 testid。 */
  testId?: string;
  /** 单个大纲项的 testid；默认 `${testId}-item-<index>`。 */
  itemTestId?: (item: FormOutlineItem, index: number) => string;
}

/** 大纲吸顶高度（px）；与 CSS 的 --form-outline-h 保持一致。 */
const OUTLINE_HEIGHT = 44;

/**
 * 渲染吸顶分组大纲。
 *
 * @param props 见 {@link FormOutlineProps}。
 * @returns `<nav aria-label="表单分组">`；分组元素不存在时该项仍显示但点击不滚动。
 */
export function FormOutline({ items, testId = "form-outline", itemTestId }: FormOutlineProps) {
  const rootRef = useRef<HTMLElement | null>(null);
  const [activeId, setActiveId] = useState(items[0]?.id ?? "");
  const reducedMotion = usePrefersReducedMotion();

  useEffect(() => {
    const root = rootRef.current;
    const scroller = root?.closest<HTMLElement>("[data-scroll-root]") ?? null;
    if (!scroller || items.length === 0) return;
    let frame = 0;
    const update = () => {
      frame = 0;
      const threshold = scroller.getBoundingClientRect().top + OUTLINE_HEIGHT + 8;
      let current = items[0]?.id ?? "";
      for (const item of items) {
        const element = document.getElementById(item.id);
        if (!element) continue;
        if (element.getBoundingClientRect().top <= threshold) current = item.id;
        else break;
      }
      setActiveId(current);
    };
    const schedule = () => {
      if (frame !== 0) return;
      frame = window.requestAnimationFrame(update);
    };
    update();
    scroller.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", schedule);
    return () => {
      if (frame !== 0) window.cancelAnimationFrame(frame);
      scroller.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", schedule);
    };
  }, [items]);

  // 当前分组滚进大纲可视区：长表单滚到「备注」时，大纲也要把高亮项带到中间，
  // 否则用户看到的始终是最左侧的「照片」。只滚动大纲自身，不影响页面滚动。
  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const tab = root.querySelector<HTMLElement>(`[data-outline-id="${activeId}"]`);
    if (!tab) return;
    const left = Math.max(0, tab.offsetLeft - (root.clientWidth - tab.clientWidth) / 2);
    // 只滚动大纲自身，不带动整页；测试环境（jsdom）没有 Element.scrollTo，退化为直接改滚动偏移。
    if (typeof root.scrollTo === "function") {
      root.scrollTo({ left, behavior: reducedMotion ? "auto" : "smooth" });
    } else {
      root.scrollLeft = left;
    }
  }, [activeId, reducedMotion]);

  const jump = (id: string) => {
    const scroller = rootRef.current?.closest<HTMLElement>("[data-scroll-root]") ?? null;
    const target = document.getElementById(id);
    if (!scroller || !target) return;
    const top =
      target.getBoundingClientRect().top -
      scroller.getBoundingClientRect().top +
      scroller.scrollTop -
      OUTLINE_HEIGHT -
      8;
    scroller.scrollTo({ top: Math.max(0, top), behavior: reducedMotion ? "auto" : "smooth" });
  };

  return (
    <nav ref={rootRef} className={styles.root} aria-label="表单分组" data-testid={testId}>
      {items.map((item, index) => (
        <button
          key={item.id}
          type="button"
          className={styles.tab}
          aria-current={activeId === item.id ? "true" : undefined}
          data-outline-id={item.id}
          data-testid={itemTestId ? itemTestId(item, index) : `${testId}-item-${index}`}
          onClick={() => jump(item.id)}
        >
          {item.label}
        </button>
      ))}
    </nav>
  );
}
