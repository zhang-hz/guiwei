/**
 * 开发预览浮层。
 *
 * 只在开发构建中通过动态导入挂载，生产构建不会生成该 chunk：
 * - 设备档切换器（iPhone / iPad / PC 应用）；
 * - 「概念原型」说明文案；
 * - 性能 HUD（`?perf=0` 关闭，`still=1` 截图模式不渲染）。
 *
 * 真实运行时由入口地址与设备能力决定设备档，不出现设备外框与预览浮层。
 */
import { DeviceSwitcher } from "../../platform/DeviceSwitcher";
import type { DeviceKind } from "../../platform/device";
import { PerformanceHud } from "../../perf/PerformanceHud";

export default function PreviewOverlay({
  device,
  onSwitch,
}: {
  device: DeviceKind;
  onSwitch: (next: DeviceKind) => void;
}) {
  const params = new URLSearchParams(window.location.search);
  const showHud = params.get("perf") !== "0" && params.get("still") !== "1";

  return (
    <>
      <div className="stage__caption">
        归位 GUIWEI · 概念原型 · 右上角切换 iPhone / iPad / PC 管理台
      </div>
      <DeviceSwitcher device={device} onSwitch={onSwitch} />
      {showHud && <PerformanceHud />}
    </>
  );
}
