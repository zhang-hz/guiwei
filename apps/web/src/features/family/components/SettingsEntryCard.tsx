/**
 * 设置入口卡：`/family` 尾部的三条导航行（家庭设置 / 我的账号 / 安装到主屏）。
 *
 * 职责：只渲染导航入口；不展开设置表单、不复制账号安全状态。
 * 边界：不读取查询，不做权限判断——每个入口自己的页面负责权限与只读解释。
 * 依赖方向：共享路由 Link + 图标；家庭页只编排位置。
 */
import { Link } from "react-router-dom";

import { Icon, type IconName } from "../../../lib/icons";

/** 单条设置入口的展示内容。 */
interface SettingsEntry {
  key: string;
  to: string;
  icon: IconName;
  title: string;
  caption: string;
}

const ENTRIES: readonly SettingsEntry[] = [
  {
    key: "settings",
    to: "/family/settings",
    icon: "sliders",
    title: "家庭设置",
    caption: "家庭资料、外观、AI 与数据",
  },
  {
    key: "account",
    to: "/account",
    icon: "lock",
    title: "账号与安全",
    caption: "用户名、密码、Passkey、登录设备",
  },
  {
    key: "install",
    to: "/install",
    icon: "share",
    title: "安装到主屏",
    caption: "把归位添加到主屏幕，像原生应用一样使用",
  },
];

/** 设置入口卡。 */
export function SettingsEntryCard() {
  return (
    <section
      className="list-group family-settings-entry"
      aria-label="设置入口"
      data-testid="family-settings-entry"
    >
      {ENTRIES.map((entry) => (
        <Link
          key={entry.key}
          className="list-row list-row--tap"
          to={entry.to}
          data-testid={`family-entry-${entry.key}`}
        >
          <span className="list-row__icon">
            <Icon name={entry.icon} size={17} strokeWidth={1.9} />
          </span>
          <span className="list-row__body">
            <span className="list-row__title">{entry.title}</span>
            <span className="list-row__caption u-wrap">{entry.caption}</span>
          </span>
          <span className="list-row__chevron">
            <Icon name="chevronRight" size={16} strokeWidth={2} />
          </span>
        </Link>
      ))}
    </section>
  );
}
