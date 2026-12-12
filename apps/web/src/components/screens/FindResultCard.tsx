/**
 * 找物结果卡（命中行 + 行内唯一动作）。
 *
 * 职责：把一条检索命中渲染为共享列表行（ListRow）：缩略图/图标兜底、名称与分类、
 * 位置路径、相关度元信息，以及行内唯一动作「带我去」。整行点击进入物品详情。
 *
 * 边界：不做检索、不拼接位置路径或深链（服务端 `pathText`/`deepLink` 原样使用）；
 * 不判断只读权限（只读时页面不提供「带我去」，行仍可进详情）。
 *
 * 依赖方向：components → `components/layout/ListRow`、lib/icons；不导入数据层。
 *
 * 关键不变量：
 * - 行根固定 `data-testid="find-result-<itemId>"`，动作 testid 保持既有锚点不变；
 * - 行内只有「带我去」一个动作；「查看」由整行点击承担，「生成模型」收进物品详情，
 *   不在结果行堆叠第三个动作（0.8.7 规格 §9.7）；
 * - 位置行保留单行省略，完整位置文案由 `pathText` 提供。
 */
import type { KeyboardEvent, MouseEvent } from "react";
import type { SearchHit } from "@guiwei/shared";

import { Icon } from "../../lib/icons";
import { ListRow } from "../layout";

import styles from "./FindResultCard.module.css";

/** 命中卡受控属性。 */
export interface FindResultCardProps {
  /** 服务端命中项（位置/深链/缩略图均来自服务端）。 */
  hit: SearchHit;
  /** 打开物品详情（整行点击）。 */
  onOpen: () => void;
  /** 带我去（柜体定位）；命中没有可用站内深链时为 null。 */
  onLocate: (() => void) | null;
  /** 缩略图 URL；为空时渲染图标兜底。 */
  thumbUrl: string | null;
  /** 相关度展示文案。 */
  scoreLabel: string;
  /** 匹配原因文案。 */
  reasonLabel: string;
}

/**
 * 渲染一条找物命中。
 *
 * @param props 见 {@link FindResultCardProps}。
 * @returns 共享 ListRow 行；整行可点击进详情，行内唯一动作是「带我去」。
 */
export function FindResultCard({
  hit,
  onOpen,
  onLocate,
  thumbUrl,
  scoreLabel,
  reasonLabel,
}: FindResultCardProps) {
  const openFromRow = (event: MouseEvent<HTMLDivElement>) => {
    // 「带我去」是行内独立动作：不触发行点击。
    if ((event.target as HTMLElement).closest("[data-find-action]") !== null) return;
    onOpen();
  };

  const openFromKey = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "Enter" && event.key !== " ") return;
    event.preventDefault();
    onOpen();
  };

  return (
    <ListRow
      testId={`find-result-${hit.itemId}`}
      onClick={openFromRow}
      onKeyDown={openFromKey}
      role="button"
      tabIndex={0}
      aria-label={`查看「${hit.name}」详情`}
      leading={
        thumbUrl ? (
          <img className={styles.thumb} src={thumbUrl} alt="" loading="lazy" decoding="async" />
        ) : (
          <span className={`${styles.thumb} ${styles.thumbFallback}`} aria-hidden="true">
            <Icon name="box" size={26} strokeWidth={1.6} />
          </span>
        )
      }
      trailing={
        onLocate !== null ? (
          <button
            type="button"
            className={`btn btn--tint btn--sm ${styles.go}`}
            data-find-action="locate"
            onClick={(event) => {
              event.stopPropagation();
              onLocate();
            }}
            data-testid={`find-result-deeplink-${hit.itemId}`}
          >
            <Icon name="move" size={13} strokeWidth={2} />
            带我去
          </button>
        ) : undefined
      }
    >
      <span className={styles.name} data-testid={`find-result-name-${hit.itemId}`}>
        {hit.name}
        <span className={styles.category}>{hit.category ?? "未分类"}</span>
      </span>
      <span className={styles.loc} data-testid={`find-result-location-${hit.itemId}`}>
        <Icon name="pin" size={12} strokeWidth={2} />
        {hit.location.pathText}
      </span>
      <span className={styles.meta}>
        相关度 {scoreLabel} · {reasonLabel}
      </span>
    </ListRow>
  );
}
