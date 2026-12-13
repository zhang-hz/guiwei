/**
 * 安装引导页 `/install`（PWA 安装说明）。
 *
 * 布局约束：
 * - 页面根是 ScreenScaffold 的 pushed 变体：导航行固定，正文只在 `[data-scroll-root]` 内滚动；
 * - 主操作由脚手架的 `actionBar` 行承载（pinned），内容再长也不会把「我知道了」推到屏幕外；
 * - 内容列限宽 `measure="form"`，PC 上步骤与按钮不会横跨整屏；
 * - 已安装态只替换正文，操作行与页面标题保持同一套结构。
 *
 * 安装态判定是纯函数（`platform/device` 的 resolveInstalledDisplay），本页只做展示。
 */
import { ActionBar, ScreenScaffold, SetupGuide } from "../components/layout";
import { Icon } from "../lib/icons";
import installPanels from "../components/screens/InstallPanels.module.css";
import { usePlatformBack } from "../platform/usePlatformNavigate";
import { useInstalledDisplay } from "../platform/useInstalledDisplay";
import { useApp } from "../store";
import {
  detectInstallPlatform,
  installPlatformLabel,
  installSteps,
  type InstallPlatform,
} from "../platform/install-guidance";

/** 未安装：按当前平台给出的三步引导（iOS Safari / Android Chrome / 桌面浏览器）。 */
function InstallGuide({ platform }: { platform: InstallPlatform }) {
  return (
    <>
      <div className={installPanels.phone}>
        <div className={installPanels.phoneBar} />
        <div className={installPanels.phoneScreen}>
          <div className={installPanels.phoneApp}>
            <div className={installPanels.phoneIcon}>归</div>
            <span>归位</span>
          </div>
          <div className={installPanels.phoneShare}>
            <Icon name="share" size={22} strokeWidth={1.9} />
            <span className={installPanels.phoneTooltip}>Safari 分享按钮</span>
          </div>
        </div>
      </div>

      <SetupGuide
        ariaLabel={`安装步骤（${installPlatformLabel(platform)}）`}
        testId="install-steps"
        steps={installSteps(platform).map((step, index) => ({
          key: step.key,
          index: index + 1,
          title: step.title,
          caption: step.caption,
        }))}
      />
    </>
  );
}

/** 已安装：一次性确认，不再要求重复走分享流程。 */
function InstalledPanel() {
  return (
    <div className={installPanels.installed} role="status" data-testid="install-installed">
      <span className={installPanels.installedGlyph}>
        <Icon name="check" size={22} strokeWidth={2.4} />
      </span>
      <div>
        <div className={installPanels.installedTitle}>已添加到主屏幕</div>
        <p className={installPanels.installedCaption}>
          现在从主屏幕上的「归位」图标打开，就是全屏运行、登录态独立的版本；
          需要更新时重新安装即可覆盖引导。
        </p>
      </div>
    </div>
  );
}

export function InstallScreen() {
  const goBack = usePlatformBack();
  const showToast = useApp((state) => state.showToast);
  const installSource = useInstalledDisplay();
  const installed = installSource !== "none";
  // 读 window.navigator：测试与 SSR 可注入 window；直接读全局 navigator 会绕过替身。
  const platform = detectInstallPlatform(
    typeof window === "undefined" ? null : window.navigator?.userAgent,
  );

  return (
    <ScreenScaffold
      kind="pushed"
      measure="form"
      title="安装到主屏幕"
      subtitle={
        installed
          ? "已经在主屏幕上"
          : `获得全屏、独立运行的原生体验 · ${installPlatformLabel(platform)}`
      }
      onBack={() => goBack()}
      testId="install-screen"
      actionBar={
        <div className="page-column page-column--form">
          <ActionBar
            variant="pinned"
            testId="install-cta"
            primary={{
              label: installed ? "继续使用" : "稍后再说",
              onClick: () => showToast(installed ? "已在主屏幕运行" : "已了解安装步骤"),
            }}
          />
        </div>
      }
    >
      <div className="install-page" data-installed={installed} data-install-source={installSource}>
        {installed ? <InstalledPanel /> : <InstallGuide platform={platform} />}

        <div className={installPanels.benefits}>
          <div className={installPanels.benefit}>
            <Icon name="cube" size={18} strokeWidth={1.8} />
            全屏无浏览器栏，3D 更沉浸
          </div>
          <div className={installPanels.benefit}>
            <Icon name="bell" size={18} strokeWidth={1.8} />
            到期与补货提醒在站内「提醒中心」查看，不发送系统推送
          </div>
          <div className={installPanels.benefit}>
            <Icon name="shield" size={18} strokeWidth={1.8} />
            与 Safari 标签页独立，登录态独立
          </div>
        </div>

        <div className={installPanels.note}>
          提示：PWA 无需 App Store，也不需要下载安装包；但无法获得原生的触觉反馈与后台上传能力。
        </div>
      </div>
    </ScreenScaffold>
  );
}
