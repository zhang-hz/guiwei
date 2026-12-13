/**
 * 对比度档选择：本机无障碍显示偏好。
 *
 * 职责：把 `标准 / 增强` 两档映射到客户端 store 的 `contrast`，由外观桥写到
 * `html[data-contrast]`，只改语义 token 映射（`--label-*`、`--accent*`、状态色），
 * 不改布局、材质、字体与信息架构。
 *
 * 边界：
 * - 不写家庭共享设置：对比度是「这个人这台设备能不能看清」的偏好，不能替家人决定；
 *   因此不进入 `family.settings.appearance`，也不参与设置页的脏标记/保存条；
 * - 与管理员权限无关：非管理员同样可以在自己设备上切换到增强档；
 * - 不使用禁用态表达权限：本控件没有权限门槛。
 *
 * 依赖方向：features/family/components → 共享布局/字段组件 + 客户端 store。
 * 被家庭设置「外观与材质」栏与管理台设置-外观复用，是同一偏好的两个入口。
 */
import { useApp } from "../../../store";
import { Segmented } from "../../../components/Overlays";
import { SettingsRow } from "../../../components/layout";

/** 两档对比度的用户可读文案；值必须与 `ContrastLevel` 一致。 */
const CONTRAST_OPTIONS = [
  { value: "standard", label: "标准" },
  { value: "enhanced", label: "增强" },
] as const;

/**
 * 渲染对比度设置行。
 *
 * @param props.testIdPrefix Segmented 选项 testid 前缀（不同入口使用不同前缀，便于回归定位）。
 * @returns 一行 SettingsRow；控件是本机偏好，切换后立即生效并持久化。
 */
export function ContrastControl({
  testIdPrefix = "appearance-contrast",
}: {
  testIdPrefix?: string;
}) {
  const contrast = useApp((state) => state.contrast);
  const setContrast = useApp((state) => state.setContrast);
  return (
    <SettingsRow
      label="对比度"
      description="标准档满足 AA；增强档让文字与动作再深一档。只影响本设备，不同步给家人。"
      control={
        <Segmented
          options={[...CONTRAST_OPTIONS]}
          value={contrast}
          testIdPrefix={testIdPrefix}
          ariaLabel="对比度"
          onChange={(value) => setContrast(value)}
        />
      }
    />
  );
}
