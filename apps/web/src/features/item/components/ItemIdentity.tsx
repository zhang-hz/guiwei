/**
 * 物品详情身份块：照片图集 + 名称 + 元信息（主状态徽标/数量/分类/单位）+ 收藏。
 *
 * 职责：把「这是哪件东西、现在什么状态」放在首屏唯一位置；主状态徽标全屏只此一枚，
 * 生命周期文本值由下方状态卡承担（两处语义不同：徽标是结论，状态卡是生命周期事实）。
 *
 * 主媒体槽：照片与 3D 模型共用同一位置，由共享 `Segmented` 切换（`ItemMediaSwitch`）；
 * 有照片时默认看照片，没有照片时默认看模型。主媒体是展示区：只显示当前媒体与只读状态，
 * 「使用推荐/绑定/更换/颜色/大小/朝向」等设置全部在页面管理区的「模型管理」Sheet。
 *
 * 边界：
 * - 照片的所有动作（放大/长按管理/设主图/删除/重拍/添加）仍由 `ItemPhotoGallery` 承担，
 *   本组件只负责图集在身份块中的位置，不复制照片写逻辑；
 * - 3D 模型渲染与只读推荐展示由调用方传入的 `modelMedia` 节点承担，本组件不查询模型数据，
 *   也不接受任何模型设置回调；
 * - 不承载位置、库存、历史；这些是下方分区；
 * - 收藏是状态切换（不是页面动作），放身份块而不是导航右侧。
 */
import type { HTMLAttributes, ReactNode } from "react";
import type { ItemDTO, LocationTreeResponse } from "@guiwei/shared";

import { Badge, type BadgeTone } from "../../../components/layout";
import { Button } from "../../../components/ui";
import { Icon } from "../../../lib/icons";
import { itemDisplayStatus, type ItemStatusTone } from "../display-status";
import type { ItemFeedback } from "./ItemPhotoGallery";
import { ItemPhotoGallery } from "./ItemPhotoGallery";
import { ItemMediaSwitch } from "./ItemMediaSwitch";
import styles from "../../../components/screens/ItemDetail.module.css";

/** 状态色调 → 共享徽标色调。 */
const BADGE_TONE: Record<ItemStatusTone, BadgeTone> = {
  ok: "success",
  warn: "warning",
  danger: "danger",
  muted: "muted",
  accent: "accent",
};

/** 分类文案：去掉选项来源后缀（来源用分组表达，不写进值）。 */
function categoryText(item: ItemDTO): string | null {
  const path = item.categoryPath?.replace(/[（(]系统[）)]\s*$/u, "").trim() ?? "";
  return path.length > 0 ? path : null;
}

export interface ItemIdentityProps {
  item: ItemDTO;
  /** 位置树（主状态徽标需要位置派生：待归位/已归位）。 */
  tree: LocationTreeResponse | undefined;
  canWrite: boolean;
  online: boolean;
  onFeedback: (feedback: ItemFeedback) => void;
  /** 收藏状态切换；入口始终可见，离线/回收站禁用并给原因。 */
  onToggleFavorite: () => void;
  favoriteDisabled: boolean;
  favoriteReason: string | null;
  /**
   * 长按（移动端）/ 页面右键（桌面）上下文菜单的指针事件。
   *
   * 绑定在身份块根而不是整页：照片主图自身 `stopPropagation` 并承担长按管理照片，
   * 因此主图长按不会同时打开物品菜单；身份块其余区域恢复基线的长按入口。
   */
  longPressHandlers?: Pick<
    HTMLAttributes<HTMLElement>,
    "onPointerDown" | "onPointerUp" | "onPointerMove" | "onPointerLeave" | "onPointerCancel"
  >;
  /**
   * 主媒体槽里的 3D 模型视图（与照片同槽，由 `ItemMediaSwitch` 切换）。
   * 必填：物品详情的模型展示必须与照片共用同一媒体位，不再单独放模型预览大卡。
   */
  modelMedia: ReactNode;
}

/** 渲染物品身份块。 */
export function ItemIdentity({
  item,
  tree,
  canWrite,
  online,
  onFeedback,
  onToggleFavorite,
  favoriteDisabled,
  favoriteReason,
  longPressHandlers,
  modelMedia,
}: ItemIdentityProps) {
  const display = itemDisplayStatus(item, tree);
  const category = categoryText(item);
  const quantityText = item.quantity > 1 ? `×${item.quantity}` : null;

  return (
    <section className="item-identity" data-testid="item-identity" {...longPressHandlers}>
      <div className="item-identity__media">
        <ItemMediaSwitch
          key={item.id}
          photo={<ItemPhotoGallery item={item} canWrite={canWrite} online={online} onFeedback={onFeedback} />}
          model={modelMedia}
          defaultMode={item.photos.length > 0 ? "photo" : "model"}
        />
      </div>

      <div className="item-identity__body">
        <div className="item-title-row">
          <h1 className={`${styles.title} item-title`} data-testid="item-title">
            {item.name}
          </h1>
          {quantityText && (
            <span className={`${styles.qty} item-qty`} data-testid="item-qty">
              {quantityText}
            </span>
          )}
        </div>

        <div className="item-identity__meta">
          <Badge tone={BADGE_TONE[display.tone]} testId="item-identity-status">
            {display.label}
          </Badge>
          {quantityText && (
            <span className={`${styles.metaItem} item-identity__meta-item`}>
              <span className={`${styles.metaLabel} item-identity__meta-label`}>数量</span>
              {quantityText}
            </span>
          )}
          {category && (
            <span className={`${styles.metaItem} item-identity__meta-item`}>
              <span className={`${styles.metaLabel} item-identity__meta-label`}>分类</span>
              {category}
            </span>
          )}
          <span className={`${styles.metaItem} item-identity__meta-item`}>
            <span className={`${styles.metaLabel} item-identity__meta-label`}>单位</span>
            {item.unit}
          </span>

          <Button
            variant="ghost"
            size="sm"
            icon="star"
            ariaPressed={item.isFavorite}
            disabled={favoriteDisabled}
            title={favoriteReason ?? (item.isFavorite ? "取消收藏" : "加入收藏")}
            onClick={onToggleFavorite}
            testId="item-favorite-toggle"
          >
            {item.isFavorite ? "已收藏" : "收藏"}
          </Button>
        </div>

        {item.tags.length > 0 && (
          <div className={`${styles.metaTags} item-identity__tags`} data-testid="item-identity-tags">
            <Icon name="tag" size={14} strokeWidth={1.9} />
            {item.tags.map((tag) => (
              <span key={tag.id} className="chip">
                {tag.name ?? tag.id}
              </span>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}
