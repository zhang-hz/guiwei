/**
 * 柜子结构迁移摘要（Sheet 内容）。
 *
 * 只展示服务端 `migration` 报告里的数字与软约束提示；不推算件数、不自动把物品塞进第一个格位。
 * 结构提示（容量变化/叠放稳定/可读性）绑定本次结构结果，在本 Sheet 内联展示，不进入全局提示。
 * 关闭/查看柜子由调用方决定去向（保存后由编辑页导航到柜体 3D）。
 *
 * 视觉：在 `components/surfaces/cabinet/CabinetMigrationSummary.module.css`。
 */
import type { StructureApplyResponse } from "@guiwei/shared";

import { Icon } from "../../lib/icons";
import { Button } from "../../components/ui";
import { cabinetMigrationView } from "./migration";
import styles from "../../components/surfaces/cabinet/CabinetMigrationSummary.module.css";

export interface CabinetMigrationSummaryProps {
  migration: StructureApplyResponse["migration"];
  /** 去待归位收件箱处理（`/inbox`）。 */
  onGoInbox: () => void;
  /** 查看柜子 3D（离开摘要）。 */
  onOpenCabinet: () => void;
}

/** 迁移摘要主体；标题/关闭按钮由外层 Sheet 提供。 */
export function CabinetMigrationSummary({
  migration,
  onGoInbox,
  onOpenCabinet,
}: CabinetMigrationSummaryProps) {
  const view = cabinetMigrationView(migration);

  return (
    <div
      className={styles.root}
      data-testid="cabinet-migration-summary"
      data-inbox-total={view.inboxTotal}
      data-relocated-items={view.relocatedItemCount ?? "unknown"}
    >
      <div className={styles.badge}>
        <Icon name="check" size={13} strokeWidth={2.6} />
        结构已保存
      </div>
      <p className={styles.headline} data-testid="cabinet-migration-headline">
        {view.headline}
      </p>

      <div className={styles.stats}>
        {view.stats.map((stat) => (
          <div className={styles.stat} key={stat.key} data-stat={stat.key}>
            <span className={styles.statValue}>{stat.value}</span>
            <span className={styles.statLabel}>{stat.label}</span>
          </div>
        ))}
      </div>

      {view.inboxTotal > 0 && (
        <p className={styles.caption} data-testid="cabinet-migration-inbox-caption">
          进入待归位的物品与收纳盒需要你逐个确认位置。
        </p>
      )}

      {view.warnings.length > 0 && (
        /*
         * 结构软约束（容量变化/叠放稳定/可读性）只在本结构结果 Sheet 内联展示：
         * 它们与本次结构变更绑定，不属于全局提示；不阻断已成功的保存。
         */
        <ul className={styles.warnings} data-testid="cabinet-migration-warnings">
          {view.warnings.map((text) => (
            <li className={styles.warning} key={text}>
              <Icon name="bell" size={13} strokeWidth={2} />
              {text}
            </li>
          ))}
        </ul>
      )}

      {view.degradedNote && (
        <p className={styles.note} data-testid="cabinet-migration-note">
          {view.degradedNote}
        </p>
      )}

      <div className={styles.actions}>
        <Button
          variant="primary"
          block
          onClick={onGoInbox}
          testId="cabinet-migration-inbox"
        >
          <Icon name="box" size={16} strokeWidth={2} />
          去待归位处理
          {view.inboxTotal > 0 && (
            <span className={styles.count}>{view.inboxTotal}</span>
          )}
        </Button>
        <Button variant="ghost" block onClick={onOpenCabinet} testId="cabinet-migration-open">
          查看柜子
        </Button>
      </div>
    </div>
  );
}
