/**
 * 多端 E2E 视口/DPR/触控单一事实源（task-92）。
 *
 * 权威依据：`apps/web/src/platform/device.ts` 的判定（<700 phone；coarse/standalone 且 ≥700 tablet；
 * !coarse 且 ≥1100 desktop；其余 tablet）与 `docs/architecture/implementation/frontend.md` 平台章节。
 * 关键约束：iPad 横屏 1194×834 的宽度已 ≥1100，必须保留 `hasTouch:true`（coarse pointer），
 * 否则真实设备判定会落到 desktop；E2E 若显式传 `?device=` 则壳层被固定，另设断点用例关闭显式档。
 *
 * 视口固定为真实设备逻辑分辨率（不是把 DPR 折算到 CSS 像素）：
 * - iPhone 390×844 @3x（iPhone 14/15 逻辑分辨率）与 iPhone 430×932 @3x（Pro Max 档），触控、移动；
 * - iPad 竖 834×1194 @2x、横 1194×834 @2x，触控、移动；
 * - PC 1440×900 @1x，无触控、非移动。
 */

/** 设备档 key。 */
export const DEVICE_KEYS = ['iphone', 'iphone-large', 'ipad-portrait', 'ipad-landscape', 'pc'];

/** 设备档 → 浏览器上下文参数（可直接展开到 openPage/newContext）。 */
export const DEVICE_MATRIX = Object.freeze({
  iphone: Object.freeze({
    label: 'iPhone',
    device: 'iphone',
    profile: 'phone',
    viewport: Object.freeze({ width: 390, height: 844 }),
    deviceScaleFactor: 3,
    isMobile: true,
    hasTouch: true,
  }),
  'iphone-large': Object.freeze({
    label: 'iPhone 大屏',
    device: 'iphone',
    profile: 'phone',
    viewport: Object.freeze({ width: 430, height: 932 }),
    deviceScaleFactor: 3,
    isMobile: true,
    hasTouch: true,
  }),
  'ipad-portrait': Object.freeze({
    label: 'iPad 竖屏',
    device: 'ipad-portrait',
    profile: 'tablet-portrait',
    viewport: Object.freeze({ width: 834, height: 1194 }),
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
  }),
  'ipad-landscape': Object.freeze({
    label: 'iPad 横屏',
    device: 'ipad-landscape',
    profile: 'tablet-landscape',
    viewport: Object.freeze({ width: 1194, height: 834 }),
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
  }),
  pc: Object.freeze({
    label: 'PC',
    device: 'desktop',
    profile: 'desktop',
    viewport: Object.freeze({ width: 1440, height: 900 }),
    deviceScaleFactor: 1,
    isMobile: false,
    hasTouch: false,
  }),
});

/** 生成上下文参数：视口/DPR/触控/mobile + reducedMotion。 */
export function canonicalContext(key, extra = {}) {
  const profile = DEVICE_MATRIX[key];
  if (profile === undefined) throw new Error(`未知设备档：${key}`);
  return {
    viewport: { ...profile.viewport },
    deviceScaleFactor: profile.deviceScaleFactor,
    isMobile: profile.isMobile,
    hasTouch: profile.hasTouch,
    reducedMotion: 'reduce',
    ...extra,
  };
}

/** 断点探测上下文：不显式传 device 参数，按视口/指针真实判定壳层。 */
export function boundaryContext(width, height, { touch }) {
  return {
    viewport: { width, height },
    deviceScaleFactor: touch ? 2 : 1,
    isMobile: touch,
    hasTouch: touch,
    reducedMotion: 'reduce',
  };
}

/** 截图名前缀：按设备命名。 */
export function deviceShot(key, name) {
  return `${key}-${name}.png`;
}

/**
 * 校验当前页面的视口/DPR/触控与设备档一致，并校验壳层 `data-device`。
 *
 * @param page Playwright page。
 * @param key 设备矩阵 key。
 * @param checker 检查器（提供 check）。
 * @param options.prefix 断言前缀；options.expectedDevice 期望壳层（默认矩阵 device）。
 */
export async function assertCanonicalViewport(page, key, checker, options = {}) {
  const profile = DEVICE_MATRIX[key];
  if (profile === undefined) throw new Error(`未知设备档：${key}`);
  const prefix = options.prefix ?? key;
  const expectedDevice = options.expectedDevice ?? profile.device;
  const metrics = await page.evaluate(() => ({
    width: window.innerWidth,
    height: window.innerHeight,
    dpr: window.devicePixelRatio,
    touchPoints: navigator.maxTouchPoints,
    coarse: window.matchMedia('(pointer: coarse)').matches,
    device: document.querySelector('.app[data-device]')?.getAttribute('data-device') ?? null,
  }));
  checker.check(
    `${prefix}：视口 ${profile.viewport.width}×${profile.viewport.height}`,
    metrics.width === profile.viewport.width && metrics.height === profile.viewport.height,
    `${metrics.width}×${metrics.height}`,
  );
  checker.check(`${prefix}：DPR ${profile.deviceScaleFactor}`, metrics.dpr === profile.deviceScaleFactor, `dpr=${metrics.dpr}`);
  checker.check(
    `${prefix}：触控特性与设备一致（coarse/maxTouchPoints）`,
    profile.hasTouch ? metrics.coarse || metrics.touchPoints > 0 : !metrics.coarse && metrics.touchPoints === 0,
    `coarse=${String(metrics.coarse)} touchPoints=${metrics.touchPoints}`,
  );
  if (options.skipDevice !== true) {
    checker.check(`${prefix}：壳层 data-device=${expectedDevice}`, metrics.device === expectedDevice, String(metrics.device));
  }
}
