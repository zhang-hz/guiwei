/**
 * PWA 安装引导的平台判定与步骤文案（纯函数）。
 *
 * 职责：按浏览器 UA 选择 iOS Safari / Android Chrome / 桌面浏览器的安装步骤，
 * 页面只渲染结果；未知环境给通用「浏览器菜单」引导，不假装是 Safari。
 *
 * 边界：不做安装态判定（见 `platform/device` 的 `resolveInstalledDisplay`）、
 * 不读 store、不触发安装；步骤只描述当前平台真实存在的浏览器入口。
 *
 * 依赖方向：无业务依赖，`screens/Install` 消费。
 */

/** 安装引导平台。 */
export type InstallPlatform = "ios" | "android" | "desktop" | "browser";

/** 单步安装引导。 */
export interface InstallStep {
  /** 稳定键（React key 与测试选择器用）。 */
  key: string;
  /** 步骤标题（动词开头）。 */
  title: string;
  /** 补充说明。 */
  caption: string;
}

/**
 * 按 UA 判定安装引导平台。
 *
 * @param userAgent `navigator.userAgent`（SSR/测试可为空）。
 * @returns iOS / Android / 桌面 / 未知浏览器；空 UA 归为未知浏览器。
 */
export function detectInstallPlatform(userAgent: string | null | undefined): InstallPlatform {
  const ua = userAgent ?? "";
  if (/iPad|iPhone|iPod/u.test(ua)) return "ios";
  if (/Android/u.test(ua)) return "android";
  if (/Windows|Macintosh|Linux|CrOS/u.test(ua)) return "desktop";
  return "browser";
}

/**
 * 生成当前平台的安装步骤。
 *
 * @param platform {@link detectInstallPlatform} 的结果。
 * @returns 三步安装说明；桌面浏览器给出地址栏安装入口，不要求「添加到主屏幕」。
 */
export function installSteps(platform: InstallPlatform): readonly InstallStep[] {
  switch (platform) {
    case "ios":
      return [
        { key: "open", title: "用 Safari 打开本页", caption: "iOS 只能从 Safari 添加到主屏幕。" },
        {
          key: "share",
          title: "点底部的「分享」按钮",
          caption: "就是工具栏中间的方框加向上箭头。",
        },
        {
          key: "add",
          title: "选择「添加到主屏幕」",
          caption: "确认名称后，主屏幕上会出现「归位」的图标。",
        },
      ];
    case "android":
      return [
        { key: "open", title: "用 Chrome 打开本页", caption: "Android 上 Chrome 支持安装到主屏。" },
        { key: "menu", title: "点右上角的「⋮」菜单", caption: "在菜单里找安装入口。" },
        {
          key: "install",
          title: "选择「安装应用」或「添加到主屏幕」",
          caption: "不同 Chrome 版本文案略有差别，含义相同。",
        },
      ];
    case "desktop":
      return [
        {
          key: "open",
          title: "用 Chrome / Edge 打开本页",
          caption: "桌面浏览器支持把归位安装成独立窗口。",
        },
        {
          key: "address",
          title: "点地址栏右侧的安装图标",
          caption: "图标形如显示器加箭头；也可以用浏览器菜单里的「安装归位」。",
        },
        {
          key: "confirm",
          title: "确认安装",
          caption: "安装后从桌面/开始菜单打开；不装也可以继续在浏览器里使用。",
        },
      ];
    case "browser":
      return [
        { key: "open", title: "用当前浏览器打开本页", caption: "不同浏览器的安装入口位置不同。" },
        { key: "menu", title: "打开浏览器菜单", caption: "找「安装应用」或「添加到主屏幕」。" },
        { key: "confirm", title: "确认安装", caption: "找不到入口时，继续在浏览器中使用即可。" },
      ];
  }
}

/**
 * 安装引导平台名称（用于页面副标题与标题）。
 *
 * @param platform 平台。
 * @returns 可读名称。
 */
export function installPlatformLabel(platform: InstallPlatform): string {
  switch (platform) {
    case "ios":
      return "iPhone / iPad";
    case "android":
      return "Android";
    case "desktop":
      return "桌面浏览器";
    case "browser":
      return "当前浏览器";
  }
}
