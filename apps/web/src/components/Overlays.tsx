/**
 * 全局浮层与轻提示组件：成功/失败 Toast、服务端警告轻提示与滑杆控件。
 *
 * 职责：Toast 消费 store 单槽结果提示；WarningsToast 只订阅警告总线的「全局作用域」，
 * 按警告码同屏去重、逐条自动消失；模态打开期间两者都不渲染（规格 §6.1）。
 *
 * 边界：标签/柜体/模型等功能区警告不在本模块展示——它们由对应页面消费响应体行内提示，
 * 作用域判断的唯一来源是 `data/http/warning-scope`；本模块不按 code 自行决定展示范围。
 *
 * 依赖方向：本模块 → data/http（警告总线）、store、lib 与共享布局组件；
 * 禁止依赖具体页面或 feature。
 */
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { AnimatePresence, motion } from "motion/react";
import type { WarningCodeValue } from "@guiwei/shared/error-codes";
import { Icon } from "../lib/icons";
import { subscribeGlobalWarnings, type ApiWarning } from "../data/http/warnings-bus";
import { EASE_OUT_POINTS, MOTION_SECONDS } from "../lib/motion";
import { useApp } from "../store";
import {
  getModalOverlayCount,
  subscribeModalOverlayCount,
} from "./overlay/use-modal-overlay";

/**
 * 当前是否有模态浮层（Sheet/Dialog）打开。
 *
 * 规格 §6.1：全局 Toast 不得显示在已打开的模态之上；模态内的失败反馈改行内 Banner。
 * 通过模态浮层栈订阅同步，不依赖页面 DOM 或 CSS `:has`。
 *
 * @returns 任一模态打开时为 true。
 */
function useModalOverlayOpen(): boolean {
  return useSyncExternalStore(
    subscribeModalOverlayCount,
    () => getModalOverlayCount() > 0,
    () => false,
  );
}

/** Segmented 的实现已迁到 components/layout/Segmented，这里保留兼容出口。 */
export { Segmented, type SegmentedOption } from "./layout/Segmented";
/** Switch 的实现已迁到 components/fields/Switch，这里保留兼容出口。 */
export { Switch, type SwitchProps } from "./fields/Switch";

export function Toast() {
  const toast = useApp((s) => s.toast);
  const modalOpen = useModalOverlayOpen();
  const failed = toast?.tone === "error";
  return (
    /*
     * 定位与动画分层：外层容器负责「水平居中 + 底部避让」，内层 motion 只做
     * 透明度与 ≤8px 位移。动画库会把 transform 写成内联样式，因此居中绝不能
     * 再由 CSS transform 承担（否则会被内联 transform 覆盖，提示从中线向右溢出）。
     */
    <div className="toast-host" data-testid="toast-host" data-suppressed={modalOpen ? "1" : undefined}>
      <AnimatePresence>
        {toast && !modalOpen && (
          <motion.div
            key={toast.id}
            className="toast glass glass--thick glass--bar"
            data-tone={toast.tone ?? "success"}
            role={failed ? "alert" : "status"}
            aria-live={failed ? "assertive" : "polite"}
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 4 }}
            transition={{ duration: MOTION_SECONDS.fade, ease: EASE_OUT_POINTS }}
          >
            <span className="toast__check" aria-hidden="true">
              <Icon name={failed ? "shield" : "check"} size={14} strokeWidth={2.6} />
            </span>
            <span>{toast.text}</span>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

/** 警告轻提示展示时长（毫秒）：足够读完一条软约束提示，又不长期占用屏幕。 */
const WARNING_TOAST_TTL_MS = 5_000;

/** 同屏最多保留的警告条数；超出时丢弃最早一条，避免小屏被提示占满。 */
const WARNING_TOAST_LIMIT = 3;

/**
 * 警告码 → 中文短文案。
 *
 * 用 `Readonly<Record<WarningCodeValue, string>>` 约束覆盖全部已登记警告码：
 * 共享契约新增警告码时这里会编译失败，强制补齐用户可读文案，而不是把 code 直接展示给用户。
 * 当前只有 `global` 作用域的码会到达本组件；功能区码的文案由对应页面内联展示。
 */
const WARNING_COPY: Readonly<Record<WarningCodeValue, string>> = {
  CAPACITY_CHANGE: "容量配置已变化，占用展示已更新",
  STACK_STABILITY: "叠放可能不稳，请检查上层高度",
  READABILITY: "层数或容器偏多，查看可能不便",
  MODEL_FALLBACK_PREVIOUS: "模型版本不可用，已回退到上一版本",
  CATALOG_DEGRADED: "商品目录暂不可用，已改为手动填写",
  AI_DEGRADED: "AI 暂不可用，已降级为基础能力",
  LABEL_TEXT_TRUNCATED: "部分文字太长，标签上会截断显示",
  LABEL_TEXT_HIDDEN: "空的字段不会印在标签上",
  LABEL_FONT_TOO_SMALL: "字号偏小，打印后可能看不清",
  LABEL_FAMILY_NAME_VISIBLE: "家庭名会印在标签上",
};

/** 只认映射表自有键，避免 `toString` 等原型属性被误当成已知警告码。 */
function hasWarningCopy(code: string): boolean {
  return Object.hasOwn(WARNING_COPY, code);
}

/** 未知码优先使用服务端 message，再退回原始 code；不吞掉服务端补充说明。 */
function warningText(warning: ApiWarning): string {
  const copy = (WARNING_COPY as Readonly<Record<string, string | undefined>>)[warning.code];
  if (hasWarningCopy(warning.code) && copy) return copy;
  const message = typeof warning.message === "string" ? warning.message.trim() : "";
  return message.length > 0 ? message : warning.code;
}

/**
 * 同屏去重键：已知警告码按 code（同一类提示只留一条）；
 * 未知码没有稳定文案，按 code + message 区分，避免不同提示互相覆盖。
 */
function warningKey(warning: ApiWarning): string {
  if (hasWarningCopy(warning.code)) return warning.code;
  return `${warning.code}::${warning.message ?? ""}`;
}

/**
 * 全局警告轻提示宿主。
 *
 * 只订阅警告总线的全局作用域：按警告码同屏去重、逐条 5s 自动消失、最多同时 3 条；
 * 标签（截断/字号）、柜体（容量/叠放/可读性）与模型回退等警告不会出现在这里，
 * 它们在各自功能区的行内提示中展示（作用域见 `data/http/warning-scope`）。
 * 整个提示层 `pointer-events: none`，不阻断页面操作。默认绝对定位，宿主必须位于 `.app` 内部；
 * 设备壳之外的页面（PC 管理台）传 `fixed` 以视口定位，避免长页面滚动后提示落到页面底部。
 */
export function WarningsToast({ fixed = false }: { fixed?: boolean }) {
  const modalOpen = useModalOverlayOpen();
  const activeToast = useApp((state) => state.toast);
  const [items, setItems] = useState<{ key: string; text: string }[]>([]);
  const timersRef = useRef(new Map<string, ReturnType<typeof setTimeout>>());

  useEffect(
    () =>
      subscribeGlobalWarnings((batch) => {
        setItems((current) => {
          const next = [...current];
          for (const warning of batch.warnings) {
            const key = warningKey(warning);
            if (next.some((item) => item.key === key)) continue;
            next.push({ key, text: warningText(warning) });
          }
          // 同一批可能同时带来多条警告；超出上限时保留最新的几条。
          return next.length > WARNING_TOAST_LIMIT ? next.slice(-WARNING_TOAST_LIMIT) : next;
        });
      }),
    [],
  );

  // 每条提示独立计时；按 key 记录，重复发布不会重置计时器，移除后立即清理避免泄漏。
  useEffect(() => {
    const timers = timersRef.current;
    for (const item of items) {
      if (timers.has(item.key)) continue;
      timers.set(
        item.key,
        setTimeout(() => {
          timers.delete(item.key);
          setItems((current) => current.filter((entry) => entry.key !== item.key));
        }, WARNING_TOAST_TTL_MS),
      );
    }
    for (const [key, timer] of timers) {
      if (!items.some((item) => item.key === key)) {
        clearTimeout(timer);
        timers.delete(key);
      }
    }
  }, [items]);

  // 卸载时清理全部计时器；订阅由上方 effect 自行取消。
  useEffect(() => {
    const timers = timersRef.current;
    return () => {
      for (const timer of timers.values()) clearTimeout(timer);
      timers.clear();
    };
  }, []);

  // 模态打开期间同样不渲染：警告提示也不能压在 Sheet/Dialog 上（§6.1）。
  if (items.length === 0 || modalOpen) return null;

  return (
    <div
      className="toast-host toast-host--stack"
      data-testid="warning-toasts"
      data-fixed={fixed ? "1" : "0"}
      aria-live="polite"
      aria-atomic="false"
      style={{
        bottom: activeToast
          ? "calc(var(--toast-bottom-offset, calc(96px + env(safe-area-inset-bottom))) + 56px)"
          : "var(--toast-bottom-offset, calc(96px + env(safe-area-inset-bottom)))",
      }}
    >
      {items.map((item) => (
        <div
          key={item.key}
          className="toast toast--stacked glass glass--thick glass--bar"
          data-warning-key={item.key}
        >
          <span className="toast__check" aria-hidden="true">
            <Icon name="bell" size={13} strokeWidth={2.2} />
          </span>
          <span>{item.text}</span>
        </div>
      ))}
    </div>
  );
}

export function Slider({
  value,
  onChange,
  min = 0,
  max = 100,
  step = 1,
  testId,
  ariaLabel = "滑杆",
}: {
  value: number;
  onChange: (value: number) => void;
  min?: number;
  max?: number;
  step?: number;
  /** 稳定选择器（qa 断言与组件测试用）。 */
  testId?: string;
  /** 无障碍名称；默认「滑杆」。 */
  ariaLabel?: string;
}) {
  const pct = ((value - min) / (max - min)) * 100;
  return (
    <input
      className="slider"
      type="range"
      min={min}
      max={max}
      step={step}
      value={value}
      style={{ ["--pct" as string]: `${pct}%` }}
      onChange={(event) => onChange(Number(event.target.value))}
      aria-label={ariaLabel}
      data-testid={testId}
    />
  );
}
