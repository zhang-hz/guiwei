import { usePlatformNavigate } from "./usePlatformNavigate";
import { DEVICE_LABELS, type DeviceKind } from "./device";

/**
 * 开发预览的设备切换器与 PC 管理台入口。
 *
 * 只在开发构建的预览浮层中挂载（由 `app/dev` 动态引入），生产包不含本组件；
 * 真实运行时的设备档由入口地址与设备能力判定，不渲染设备外框与切换器。
 * 进入管理台属于跨壳层跳转，必须走 `usePlatformNavigate` 固定桌面档。
 */
export function DeviceSwitcher({
  device,
  onSwitch,
}: {
  device: DeviceKind;
  onSwitch: (next: DeviceKind) => void;
}) {
  const platformNavigate = usePlatformNavigate();
  return (
    <div className="device-switch" role="group" aria-label="设备预览">
      {DEVICE_LABELS.map((option) => (
        <button
          key={option.value}
          onClick={() => onSwitch(option.value)}
          aria-pressed={device === option.value}
        >
          {option.label}
        </button>
      ))}
      <button
        className="device-switch__pc"
        onClick={() => platformNavigate("/admin")}
        title="在 PC 管理台中进行批量整理"
      >
        PC 管理台
      </button>
    </div>
  );
}
