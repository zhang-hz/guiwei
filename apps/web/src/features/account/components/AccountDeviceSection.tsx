/**
 * 账号页「登录设备」区块：设备分组 + 会话行 + 单会话登出 + 批量登出入口。
 *
 * 职责：渲染已分组的会话（当前设备组置顶）、提供每台设备/每个会话的登出触发点，
 * 以及空态/反馈；确认层与 mutation 由页面持有（本组件只触发回调）。
 *
 * 边界：不发起网络请求、不做确认弹层、不计算分组（由 `features/account/model` 提供）。
 * 依赖方向：components/layout + AccountPanels 模块样式 + 同域 model 类型。
 *
 * 关键不变量：
 * - 当前设备永远第一个设备组的第一行，且标注「当前设备」；
 * - 同一设备多个会话时每行必须能区分（会话创建时间 + 登录方式 + 最近活跃）；
 * - 0 台其他设备时不渲染批量登出入口；离线时禁用并给出原因。
 */
import { ListRow } from "../../../components/layout";
import { Button, LinkButton } from "../../../components/ui";
import { Icon, type IconName } from "../../../lib/icons";
import panelStyles from "../../../components/screens/AccountPanels.module.css";
import type { AccountFeedback, DeviceGroup } from "../model";

/** 设备类型 → 行首图标（语义图标，不承载状态）。 */
const DEVICE_ICON: Record<DeviceGroup["deviceKind"], IconName> = {
  phone: "faceid",
  tablet: "grid",
  desktop: "grid",
  unknown: "grid",
};

/** 设备行内反馈（就近展示，长页滚动后仍与触发点同区）。 */
function InlineFeedback({ feedback }: { feedback: AccountFeedback | null }) {
  if (!feedback) return null;
  return (
    <div
      className={`inline-feedback inline-feedback--${feedback.tone}`}
      role={feedback.tone === "error" ? "alert" : "status"}
      data-testid="account-feedback"
      data-tone={feedback.tone}
    >
      <Icon name={feedback.tone === "error" ? "shield" : "check"} size={14} strokeWidth={2} />
      <span>{feedback.text}</span>
    </div>
  );
}

/** 登录设备区块属性。 */
export interface AccountDeviceSectionProps {
  /** 已分组排序的设备组。 */
  groups: DeviceGroup[];
  /** 当前设备之外的会话数。 */
  otherCount: number;
  /** 总数（含当前会话）。 */
  totalCount: number;
  /** 登出 mutation 进行中：禁用行内与批量动作，防重复。 */
  pending: boolean;
  /** 离线：写操作禁用并解释。 */
  offline: boolean;
  /** 区块内反馈。 */
  feedback: AccountFeedback | null;
  /** 请求登出单个会话（页面负责确认）。 */
  onRevokeSession: (sessionId: string, deviceName: string) => void;
  /** 请求登出其他所有设备（页面负责确认）。 */
  onRevokeOthers: () => void;
  /** 会话读取失败/为空时的重试。 */
  onRetry: () => void;
  /** 是否处于失败态。 */
  failed?: boolean;
}

/**
 * 渲染登录设备区块。
 *
 * @param props 见 {@link AccountDeviceSectionProps}。
 * @returns 设备分组列表 + 批量登出入口；无会话时给可重试的空态。
 */
export function AccountDeviceSection({
  groups,
  otherCount,
  totalCount,
  pending,
  offline,
  feedback,
  onRevokeSession,
  onRevokeOthers,
  onRetry,
  failed = false,
}: AccountDeviceSectionProps) {
  const deviceCount = groups.length;
  return (
    <div className={panelStyles.deviceSection} data-tone="sessions">
      {failed ? (
        <div className={panelStyles.empty}>
          <span className={panelStyles.emptyTitle}>登录设备读取失败</span>
          <span className={panelStyles.emptyText}>没有拿到最新的设备列表，重试不会影响当前登录。</span>
          <Button variant="secondary" size="sm" onClick={onRetry}>
            重试读取
          </Button>
        </div>
      ) : groups.length === 0 ? (
        <div className={panelStyles.empty}>
          <span className={panelStyles.emptyTitle}>没有读取到登录设备</span>
          <span className={panelStyles.emptyText}>当前会话仍在，刷新后可重新查看设备列表。</span>
          <Button variant="secondary" size="sm" onClick={onRetry}>
            重新读取
          </Button>
        </div>
      ) : (
        <>
          <p className={panelStyles.sectionCaption}>
            {deviceCount} 台设备、{totalCount} 个会话；当前设备排在最前。
          </p>
          {groups.map((group) => (
            <section className={panelStyles.deviceGroup} key={group.key}>
              <div className={panelStyles.deviceGroupHead}>
                <span className={panelStyles.deviceIcon} aria-hidden="true">
                  <Icon name={DEVICE_ICON[group.deviceKind]} size={16} strokeWidth={2} />
                </span>
                <span className={panelStyles.deviceName}>{group.deviceName}</span>
                {group.current && (
                  <span className={panelStyles.deviceCurrent}>当前设备</span>
                )}
                <span className={panelStyles.deviceMeta}>
                  {group.sessions.length > 1 ? `${group.sessions.length} 个会话` : "1 个会话"}
                </span>
              </div>
              <div className={panelStyles.rows}>
                {group.sessions.map((session) => (
                  <ListRow
                    key={session.id}
                    title={session.current ? "当前设备" : "登录会话"}
                    caption={`${session.authMethodLabel} · 最近活跃 ${session.lastActiveLabel} · 创建于 ${session.createdAtLabel}${
                      session.expiresAtLabel !== "时间未知"
                        ? ` · ${session.expiresAtLabel}到期`
                        : ""
                    }`}
                    trailing={
                      session.current ? undefined : (
                        <LinkButton
                          tone="danger"
                          disabled={pending || offline}
                          ariaLabel={
                            offline
                              ? "当前离线，登出设备需要联网"
                              : `登出 ${group.deviceName} 的这个会话`
                          }
                          onClick={() => onRevokeSession(session.id, group.deviceName)}
                        >
                          登出
                        </LinkButton>
                      )
                    }
                  />
                ))}
              </div>
            </section>
          ))}
          {otherCount > 0 ? (
            <div className={panelStyles.sectionActions}>
              <LinkButton
                tone="danger"
                disabled={pending || offline}
                ariaLabel={
                  offline
                    ? "当前离线，登出其他设备需要联网"
                    : `登出其他 ${otherCount} 个会话`
                }
                onClick={onRevokeOthers}
                testId="account-revoke-others"
              >
                登出其他所有设备
              </LinkButton>
              <span className={panelStyles.sectionHint}>
                保留当前设备，其他 {otherCount} 个会话需要重新登录。
              </span>
            </div>
          ) : (
            <p className={panelStyles.sectionHint}>没有其它设备登录本账号。</p>
          )}
        </>
      )}
      <InlineFeedback feedback={feedback} />
    </div>
  );
}
