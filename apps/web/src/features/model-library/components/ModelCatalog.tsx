/**
 * 模型目录卡片与网格（系统/家庭同构）：一模型一卡，整卡进入详情。
 *
 * 职责：渲染目录读投影 `ModelCatalogItem`；卡片只表达「名称 + 封面 + 作用域 + 已发布状态 +
 * 分类只读 Tag + 更新时间 + 最多 2 个只读标签（多出收成 +N）」，整卡是唯一命中面。分类是单一
 * 元数据、用 Tag 组件呈现并与 tags 分层（不同行）；更新时间保持 caption 文案层。网格栅格由
 * `ModelLibrary.module.css` 的 `catalogGrid` 承担，卡片私有视觉在 `ModelCard.module.css`。
 *
 * 边界：不发起请求、不做分页、不出现写操作；不复用共享 `MediaCard`——目录卡需要 4:3 媒体槽、
 * 两行标题、单行标签与等高栅格，`MediaCard` 的 1:1 缩略卡几何无法在不改共享组件的前提下满足。
 * 卡片内不出现可点 Chip：分类/标签是只读 Tag，筛选入口在页面筛选栏与详情内。
 *
 * 依赖方向：`components/layout`（Badge/Chip）、`lib/icons`、本 feature 的两个 Module CSS 与
 * 视图模型；禁止依赖页面/管理台壳层。
 *
 * 关键不变量：
 * - 整卡可点且可键盘操作（Enter/Space 等价于点击），卡片内部无第二个可交互元素；
 * - 作用域只出现一次；状态只由状态 Badge 表达，不借用作用域或标签位；
 * - 标签最多 2 个 + “+N”，单行不换行；无封面时渲染图标占位，不渲染图片。
 */
import type { ModelCatalogItem } from "@guiwei/shared";

import { Badge, Chip } from "../../../components/layout";
import { Icon } from "../../../lib/icons";
import cardStyles from "./ModelCard.module.css";
import styles from "./ModelLibrary.module.css";
import {
  MODEL_STATE_LABELS,
  SCOPE_LABELS,
  formatModelTime,
  modelStateTone,
  scopeTone,
  visibleModelTags,
} from "../view-model";

/** 卡片正面最多展示的标签数；其余收进只读 “+N”。 */
const VISIBLE_TAG_LIMIT = 2;

/** 目录卡片属性。 */
export interface ModelCatalogTileProps {
  /** 目录项（当前已发布版本）。 */
  readonly item: ModelCatalogItem;
  /** 打开详情（整卡点击/键盘激活）。 */
  readonly onOpen: (modelId: string) => void;
  /** 卡片 testid 前缀（缺省 `model-card`）。 */
  readonly testIdPrefix?: string;
}

/**
 * 目录卡片：一张卡片代表一个已发布模型。
 *
 * @param props 见 {@link ModelCatalogTileProps}。
 * @returns 可点卡片；内部只有只读 Badge/Chip，不存在第二个可交互元素。
 */
export function ModelCatalogTile({ item, onOpen, testIdPrefix = "model-card" }: ModelCatalogTileProps) {
  const updated = formatModelTime(item.updatedAt);
  const availableTags = visibleModelTags(item.category, item.tags, item.scope);
  const visibleTags = availableTags.slice(0, VISIBLE_TAG_LIMIT);
  const hiddenTagCount = availableTags.length - visibleTags.length;
  const cardTestId = `${testIdPrefix}-${item.id}`;
  /** 整卡激活：鼠标点击与键盘 Enter/Space 走同一入口。 */
  const open = () => onOpen(item.id);
  return (
    <div
      className={cardStyles.card}
      role="button"
      tabIndex={0}
      aria-label={`查看模型：${item.name}，${SCOPE_LABELS[item.scope]}，${MODEL_STATE_LABELS.published}`}
      data-testid={cardTestId}
      data-scope={item.scope}
      onClick={open}
      onKeyDown={(event) => {
        if (event.key !== "Enter" && event.key !== " ") return;
        event.preventDefault();
        open();
      }}
    >
      <span className={cardStyles.media}>
        {item.coverUrl === null ? (
          <span className={cardStyles.mediaFallback} aria-hidden="true">
            <Icon name="cube" size={28} strokeWidth={1.8} />
          </span>
        ) : (
          <img
            className={cardStyles.mediaImage}
            src={item.coverUrl}
            alt=""
            loading="lazy"
            decoding="async"
          />
        )}
        <span className={cardStyles.badges}>
          <Badge tone={scopeTone(item.scope)}>{SCOPE_LABELS[item.scope]}</Badge>
          <Badge tone={modelStateTone("published")} dot>
            {MODEL_STATE_LABELS.published}
          </Badge>
        </span>
      </span>
      <span className={cardStyles.body}>
        <span className={`${cardStyles.title} u-clamp-2`} title={item.name}>
          {item.name}
        </span>
        <span className={cardStyles.meta}>
          {item.category === null ? (
            <span className={cardStyles.metaMuted}>未分类</span>
          ) : (
            <Chip
              readOnly
              title={item.category}
              testId={`${testIdPrefix}-category-${item.id}`}
            >
              {item.category}
            </Chip>
          )}
          {updated !== "" && (
            <span className={`${cardStyles.metaTime} u-clamp-1`} title={`更新 ${updated}`}>
              更新 {updated}
            </span>
          )}
        </span>
        <span className={cardStyles.tags}>
          {visibleTags.map((tag, index) => (
            <Chip
              key={tag}
              readOnly
              title={tag}
              testId={`${testIdPrefix}-tag-${item.id}-${index}`}
            >
              {tag}
            </Chip>
          ))}
          {hiddenTagCount > 0 && (
            <Chip readOnly testId={`${testIdPrefix}-tag-more-${item.id}`}>
              {`+${hiddenTagCount}`}
            </Chip>
          )}
        </span>
      </span>
    </div>
  );
}

/** 目录网格属性。 */
export interface ModelCatalogGridProps {
  readonly items: readonly ModelCatalogItem[];
  readonly onOpen: (modelId: string) => void;
  /** 卡片 testid 前缀（缺省 `model-card`）。 */
  readonly cardTestIdPrefix?: string;
}

/**
 * 目录网格：等高卡片栅格；空集合由调用方渲染空态。
 *
 * @param props 见 {@link ModelCatalogGridProps}。
 * @returns 栅格容器与全部卡片。
 */
export function ModelCatalogGrid({
  items,
  onOpen,
  cardTestIdPrefix = "model-card",
}: ModelCatalogGridProps) {
  return (
    <div className={styles.catalogGrid} data-testid="model-catalog-grid">
      {items.map((item) => (
        <ModelCatalogTile
          key={item.id}
          item={item}
          onOpen={onOpen}
          testIdPrefix={cardTestIdPrefix}
        />
      ))}
    </div>
  );
}
