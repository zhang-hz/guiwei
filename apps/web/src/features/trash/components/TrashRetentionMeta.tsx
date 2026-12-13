/**
 * 回收站行的保留期信息：剩余天数（≤7 天警示色）+ 删除时间/到期策略。
 *
 * 职责：统一物品/柜子/收纳盒行的保留期呈现与 testid；不计算业务状态，只消费纯函数结果。
 */
import type { ReactNode } from "react";

import { trashDaysText, trashTimingText, type TrashRetention } from "../model";
import styles from "../../../components/screens/TrashScreen.module.css";

export function TrashRetentionMeta({
  id,
  retention,
  deletedAt,
}: {
  /** 记录 id（用于稳定 testid）。 */
  id: string;
  retention: TrashRetention;
  deletedAt: string | null;
}): ReactNode {
  const days = trashDaysText(retention);
  return (
    <span className={`${styles.rowMeta} trash-row-meta`} data-testid={`trash-meta-${id}`}>
      {days && (
        <span
          className={`${styles.daysRoot}${retention.warning ? ` ${styles.daysWarning} trash-days--warning` : ""}`}
          data-testid={`trash-days-${id}`}
          data-warning={retention.warning ? "true" : undefined}
        >
          {days}
        </span>
      )}
      <span className={styles.original}>{trashTimingText(retention, deletedAt)}</span>
    </span>
  );
}
