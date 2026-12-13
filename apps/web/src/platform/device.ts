/**
 * 设备档与端形态的唯一判定来源。
 *
 * - 设备档是「运行载体」：iPhone、iPad 横屏、iPad 竖屏、PC；
 * - 端形态是「交互范式」：phone / tablet-portrait / tablet-landscape / desktop，
 *   用于选择导航壳层（底栏 / 顶部标签栏 / 侧边栏 / 桌面工作台）。
 *
 * 判定优先级：显式 `?device=` → 本会话记住的预览档 → 真实设备推断。
 * URL 只承载设备档；真实设备由 pointer、standalone 与视口宽高比推断。
 */
export type DeviceKind = "iphone" | "ipad-landscape" | "ipad-portrait" | "desktop";
export type DeviceProfile = "phone" | "tablet-portrait" | "tablet-landscape" | "desktop";

/**
 * 设备判定只需要的最小窗口结构。
 *
 * 抽成可注入参数的目的：断点（699/700/1099/1100）与指针能力必须在无浏览器环境下
 * 也能被单元测试覆盖；判定函数本身仍只读取这些标准字段，不引入第二套设备模型。
 */
export interface DeviceDetectWindow {
  innerWidth: number;
  innerHeight: number;
  matchMedia?: (query: string) => { matches: boolean } | null;
}

/** 读取 matchMedia 结果；API 缺失或查询抛错时按「不匹配」处理。 */
function mediaMatches(windowLike: DeviceDetectWindow, query: string): boolean {
  try {
    return windowLike.matchMedia?.(query)?.matches === true;
  } catch {
    return false;
  }
}

/** 默认窗口来源：浏览器环境取 `window`，SSR/单元测试为 null。 */
function detectWindow(): DeviceDetectWindow | null {
  return typeof window === "undefined" ? null : (window as DeviceDetectWindow);
}

/** 可选设备档清单：开发预览切换与参数解析共用同一份取值，避免两处枚举漂移。 */
export const DEVICE_LABELS: { value: DeviceKind; label: string }[] = [
  { value: "iphone", label: "iPhone" },
  { value: "ipad-landscape", label: "iPad 横屏" },
  { value: "ipad-portrait", label: "iPad 竖屏" },
  { value: "desktop", label: "PC 应用" },
];

const DEVICE_KINDS: readonly DeviceKind[] = DEVICE_LABELS.map((option) => option.value);

/**
 * 解析 `?device=` 参数；`ipad` 是历史链接的兼容写法，按横屏处理。
 * 无法识别时返回 `null`，由默认判定接管，避免未知取值把壳层锁死。
 */
export function deviceKindFromParam(param: string | null): DeviceKind | null {
  if (param === null) return null;
  if (DEVICE_KINDS.includes(param as DeviceKind)) return param as DeviceKind;
  if (param === "ipad") return "ipad-landscape";
  return null;
}

/**
 * 真实平板判定：粗指针（触屏）或已安装到主屏，且宽度达到平板级别。
 * 桌面设备预览默认仍是 iPhone 外框，避免桌面浏览器被误判成 iPad 布局。
 */
export function detectTabletKind(
  windowLike: DeviceDetectWindow | null = detectWindow(),
): DeviceKind | null {
  if (!windowLike) return null;
  if (windowLike.innerWidth < 700) return null;
  const coarse = mediaMatches(windowLike, "(pointer: coarse)");
  const standalone = mediaMatches(windowLike, "(display-mode: standalone)");
  if (!coarse && !standalone) return null;
  return windowLike.innerWidth > windowLike.innerHeight ? "ipad-landscape" : "ipad-portrait";
}

/** 设备档 → 端形态；壳层选择只读这一处映射，不在组件里散落设备判断。 */
export function profileForDevice(kind: DeviceKind): DeviceProfile {
  if (kind === "iphone") return "phone";
  if (kind === "desktop") return "desktop";
  return kind === "ipad-landscape" ? "tablet-landscape" : "tablet-portrait";
}

/**
 * 默认入口判定（按访问环境区分端）：
 * - 手机/窄屏 → iPhone；
 * - 触屏平板或已安装 → iPad（按宽高比横/竖屏）；
 * - 桌面浏览器（宽 ≥1100 且精细指针）→ PC 应用，而不是手机预览框。
 */
export function detectDefaultDevice(
  windowLike: DeviceDetectWindow | null = detectWindow(),
): DeviceKind {
  if (!windowLike) return "iphone";
  const width = windowLike.innerWidth;
  const coarse = mediaMatches(windowLike, "(pointer: coarse)");
  const standalone = mediaMatches(windowLike, "(display-mode: standalone)");
  if ((coarse || standalone) && width >= 700) {
    return width > windowLike.innerHeight ? "ipad-landscape" : "ipad-portrait";
  }
  if (!coarse && width >= 1100) return "desktop";
  return "iphone";
}

/**
 * 启动时解析设备档与「是否已被显式固定」。
 *
 * `pinned=true` 表示设备档来自 URL 参数或本会话记住的预览档：
 * 此时窗口尺寸变化（旋转、Stage Manager）不得改写端形态，否则用户显式选择的
 * 预览档会被下一次 resize 覆盖。真实设备推断的结果不固定，允许横竖屏自适应。
 */
export function resolveInitialDevice(
  search: string = typeof window === "undefined" ? "" : window.location.search,
  stored: DeviceKind | null = readPreviewDevice(),
): { kind: DeviceKind; pinned: boolean } {
  const fromQuery = deviceKindFromParam(new URLSearchParams(search).get("device"));
  if (fromQuery) return { kind: fromQuery, pinned: true };
  if (stored) return { kind: stored, pinned: true };
  return { kind: detectDefaultDevice(), pinned: false };
}

/** 已安装为独立 Web App 的判定来源。 */
export type InstalledDisplaySource = "display-mode" | "navigator-standalone" | "none";

/** 安装态判定只需要的最小窗口结构（测试可注入 fake）。 */
export interface InstalledDisplayWindow {
  matchMedia?: (query: string) => { matches: boolean } | null;
  navigator?: { standalone?: boolean };
}

/**
 * 判定是否以独立 Web App 打开。
 *
 * - PWA 标准信号：`matchMedia('(display-mode: standalone)')`；
 * - iOS Safari 在早期版本只暴露 `navigator.standalone`，两条都要读；
 * - 任一读取抛错（隐私模式/旧浏览器）都按未安装处理，安装页仍展示引导。
 */
export function resolveInstalledDisplay(
  windowLike: InstalledDisplayWindow | null | undefined = typeof window === "undefined"
    ? null
    : (window as InstalledDisplayWindow),
): InstalledDisplaySource {
  if (!windowLike) return "none";
  try {
    if (windowLike.matchMedia?.("(display-mode: standalone)")?.matches) return "display-mode";
  } catch {
    // matchMedia 不可用或查询非法时继续尝试 iOS 信号。
  }
  try {
    if (windowLike.navigator?.standalone === true) return "navigator-standalone";
  } catch {
    // navigator 不可读时保持未安装。
  }
  return "none";
}

/**
 * 是否已安装为主屏应用（`display-mode: standalone` 或 iOS `navigator.standalone`）。
 * 已安装时浏览器 chrome 不可见，模拟状态栏与 Home 指示条由 CSS 隐藏。
 */
export function isStandaloneDisplay(): boolean {
  return resolveInstalledDisplay() !== "none";
}

const PREVIEW_KEY = "guiwei.preview-device";

/**
 * 记住当前预览档，保证从 PC 管理台或入口重定向进入共享页面时仍保持同一壳层；
 * 存储不可用（隐私模式）时静默忽略，URL 参数仍可显式指定设备档。
 */
export function storePreviewDevice(kind: DeviceKind): void {
  try {
    window.sessionStorage.setItem(PREVIEW_KEY, kind);
  } catch {
    // 存储被禁用时不影响渲染；设备档由 URL 或真实设备判定决定。
  }
}

/** 读取本会话记住的预览档；没有记录或记录非法时返回 `null`。 */
export function readPreviewDevice(): DeviceKind | null {
  try {
    const value = window.sessionStorage.getItem(PREVIEW_KEY);
    if (value !== null && DEVICE_KINDS.includes(value as DeviceKind)) {
      return value as DeviceKind;
    }
  } catch {
    // 存储被禁用时视为未记录。
  }
  return null;
}
