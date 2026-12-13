/**
 * 物品详情「位置」卡：完整位置路径 + 两个内联次动作（在 3D 中查看 / 移动位置）。
 *
 * 顺序即优先级：先回答「放在哪里」，再给出与位置相关的次要动作；卡片内不允许 primary
 * （全屏唯一主操作是底部悬浮的编辑胶囊）。归位/移动入口始终可见，只读/离线/回收站时
 * 禁用并给一句可读原因，不隐藏能力。
 *
 * 文案边界：卡片只放路径与动作，不再重复状态徽标（主状态徽标唯一在身份块）或
 * 「已归位是什么意思」的解释；3D 入口只在有柜体位置时出现。
 *
 * 边界：不读位置树（由页面解析后传入 locationText），不发请求，不判定业务可用性
 * 之外的逻辑；物品数据模型不携带已删除的扩展字段。
 */
import type { ItemDTO, LocationTreeResponse } from "@guiwei/shared";

import { CardSection } from "../../../components/layout";
import { LinkButton } from "../../../components/ui";
import { Icon } from "../../../lib/icons";
import { itemDisplayStatus, itemPlacementReason } from "../display-status";
import { itemLocationText } from "../model";
import "../item-placement.css";

export interface ItemPlacementSummaryProps {
  item: ItemDTO;
  tree: LocationTreeResponse | undefined;
  canWrite: boolean;
  online: boolean;
  /** 打开归位/移动 Sheet；由页面做权限/离线反馈。 */
  onMove: () => void;
  /** 柜体 3D 深链；null 表示没有可定位的柜体位置，不渲染入口。 */
  sceneLink?: string | null;
  /** 打开 3D 场景（由页面导航）。 */
  onView3d?: () => void;
}

/** 位置卡：路径行 + 3D/移动次动作。 */
export function ItemPlacementSummary({
  item,
  tree,
  canWrite,
  online,
  onMove,
  sceneLink = null,
  onView3d,
}: ItemPlacementSummaryProps) {
  const display = itemDisplayStatus(item, tree);
  const locationText = itemLocationText(item, tree);
  const reason = itemPlacementReason(item, canWrite, online);
  const inbox = display.placement.kind === "inbox";
  const showScene = sceneLink !== null && onView3d !== undefined;

  return (
    <div
      data-testid="item-placement"
      data-state={display.key}
      data-placement={display.placement.kind}
      data-tone={display.tone}
    >
      <CardSection
        title="位置"
        testId="item-placement-card"
        density="compact"
      >
        <button
          type="button"
          className="item-placement__location"
          data-testid="item-location-card"
          onClick={onMove}
          aria-label={`当前位置：${locationText}；打开归位或移动`}
        >
          <span className="item-placement__pin" aria-hidden="true">
            <Icon name="pin" size={17} strokeWidth={2} />
          </span>
          <span className="item-placement__body">
            <span className="item-placement__caption">存放位置</span>
            <span className="item-placement__text" data-testid="item-location-text">
              {locationText}
            </span>
          </span>
          <span className="item-placement__chevron" aria-hidden="true">
            <Icon name="chevronRight" size={16} strokeWidth={2} />
          </span>
        </button>

        <div className="item-placement__actions">
          {showScene && (
            <span data-href={sceneLink}>
              <LinkButton tone="neutral" testId="item-3d-link" onClick={onView3d}>
                在 3D 中查看
              </LinkButton>
            </span>
          )}
          <LinkButton
            tone="accent"
            testId="item-move-primary"
            disabled={reason !== null}
            onClick={onMove}
          >
            {inbox ? "归位到格位或收纳盒" : "移动位置"}
          </LinkButton>
        </div>

        {reason && (
          <p className="item-placement__reason" data-testid="item-placement-reason">
            <Icon name="lock" size={12} strokeWidth={2} />
            {reason}
          </p>
        )}
      </CardSection>
    </div>
  );
}
