/**
 * SettingsTabs：家庭设置页的栏目页签（手机横向滚动 / 桌面左侧竖向导轨）。
 *
 * 职责：渲染 `tablist` 结构、选中态、未保存圆点与方向键切换；栏目是**链接**，
 * 每个页签携带自己的 `?tab=` 深链，刷新/分享/新窗口打开都能恢复。
 *
 * 边界：不读取路由（href 由设置页给出）、不管理草稿与保存；同一套 DOM 在窄屏与
 * 宽屏只换布局，不产生第二套设置页签。
 * 依赖方向：react-router Link + 全局样式（styles/layout-primitives.css 的 `.settings-tabs`），
 * 不依赖其它 feature 模块。
 *
 * 关键不变量：
 * - 页签切换是「换内容」不是「进层级」：链接固定使用 `replace`，不把每个页签写进
 *   浏览器历史/返回栈（否则从设置页返回会先在页签间倒退，离开确认语义也会错）；
 * - 页签高度固定 `--touch-target`（44pt），竖向导轨宽度 200px（见 layout-primitives.css）；
 * - 选中项 `aria-selected="true"` 且 roving tabindex；方向键在组内循环并跟随导航；
 * - 深链恢复时把当前页签滚入可视区（横向页签条），避免当前项在屏幕外；
 * - 未保存状态只以圆点表达，不在页签里加描述行。
 */
import { useEffect, useRef, type KeyboardEvent } from "react";
import { Link } from "react-router-dom";

/** 单个设置栏目。 */
export interface SettingsTabItem {
  /** 稳定栏目 id；用于 `?tab=` 与测试选择器。 */
  id: string;
  /** 页签文字；保持短标签。 */
  label: string;
  /** 该栏目的地址（含 `?tab=`）；点击即导航。 */
  href: string;
}

export interface SettingsTabsProps {
  /** 栏目列表（顺序即展示顺序）。 */
  tabs: readonly SettingsTabItem[];
  /** 当前选中的栏目 id。 */
  value: string;
  /** 各栏目是否有未保存修改；有则页签标题旁显示圆点。 */
  dirty?: Readonly<Record<string, boolean>>;
  /** 页签组的无障碍名称；默认「设置栏目」。 */
  ariaLabel?: string;
  testId?: string;
}

/** 设置栏目页签组。 */
export function SettingsTabs({
  tabs,
  value,
  dirty = {},
  ariaLabel = "设置栏目",
  testId = "settings-tabs",
}: SettingsTabsProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const linksRef = useRef<Record<string, HTMLAnchorElement | null>>({});
  const activeIndex = Math.max(
    0,
    tabs.findIndex((tab) => tab.id === value),
  );

  // 深链/保存后恢复：把当前页签横向滚入可视区；竖向滚动区域不参与，避免页面跳动。
  useEffect(() => {
    const container = containerRef.current;
    const link = linksRef.current[value];
    if (!container || !link) return;
    const left = link.offsetLeft - (container.clientWidth - link.clientWidth) / 2;
    if (container.scrollWidth > container.clientWidth) {
      if (typeof container.scrollTo === "function") {
        container.scrollTo({ left: Math.max(0, left), behavior: "auto" });
      } else {
        container.scrollLeft = Math.max(0, left);
      }
    }
  }, [value]);

  /** 方向键/Home/End：移动焦点并触发目标页签的导航（链接天然支持回车激活）。 */
  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (tabs.length === 0) return;
    let nextIndex: number | null = null;
    if (event.key === "ArrowRight" || event.key === "ArrowDown") {
      nextIndex = (activeIndex + 1) % tabs.length;
    } else if (event.key === "ArrowLeft" || event.key === "ArrowUp") {
      nextIndex = (activeIndex - 1 + tabs.length) % tabs.length;
    } else if (event.key === "Home") {
      nextIndex = 0;
    } else if (event.key === "End") {
      nextIndex = tabs.length - 1;
    }
    if (nextIndex === null) return;
    event.preventDefault();
    const next = tabs[nextIndex];
    const target = next ? linksRef.current[next.id] : null;
    if (!target) return;
    target.focus();
    target.click();
  };

  return (
    <div
      ref={containerRef}
      className="settings-tabs"
      role="tablist"
      aria-label={ariaLabel}
      onKeyDown={handleKeyDown}
      data-testid={testId}
    >
      {tabs.map((tab) => {
        const active = tab.id === value;
        const hasDraft = Boolean(dirty[tab.id]);
        return (
          <Link
            key={tab.id}
            ref={(element) => {
              linksRef.current[tab.id] = element;
            }}
            to={tab.href}
            replace
            role="tab"
            id={`settings-tab-${tab.id}`}
            aria-selected={active}
            aria-controls={`settings-panel-${tab.id}`}
            tabIndex={active ? 0 : -1}
            className="settings-tabs__tab"
            data-testid={`settings-tab-${tab.id}`}
          >
            <span className="settings-tabs__label">{tab.label}</span>
            {hasDraft && (
              <span
                className="settings-tabs__dot"
                aria-label="有未保存的修改"
                title="有未保存的修改"
              />
            )}
          </Link>
        );
      })}
    </div>
  );
}
