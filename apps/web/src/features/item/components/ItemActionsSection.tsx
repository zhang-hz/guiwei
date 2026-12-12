/**
 * 物品详情操作区：常规操作 + 独立危险组。
 *
 * 职责：收敛「完整编辑、标记待归位、拆分集合」等次级动作，并把「移入回收站 /
 * 恢复」放进独立危险分组；快速编辑由全屏唯一主操作（底部悬浮胶囊）与上下文菜单承担，
 * 本区不重复声明同一「编辑物品」入口（同一动作只保留一个首屏主入口）。
 * 危险操作只触发页面的 ConfirmFlow，不在组件内自建确认状态。
 *
 * 边界：
 * - 不执行写操作：所有 handler 由页面提供（快速编辑 Sheet、完整编辑路由、拆分 Sheet、
 *   移入回收站确认层、恢复 mutation）；
 * - 不隐藏只读/离线/回收站不可用的入口：禁用并给一句原因（不删能力）；
 * - 不与底部悬浮主操作重复声明 primary：这里的行都是次级文字行。
 */
import type { ItemDTO } from "@guiwei/shared";

import { CardSection } from "../../../components/layout";
import { Icon, type IconName } from "../../../lib/icons";
import "../item-actions.css";

/** 操作行定义：图标、标题、说明、禁用原因与回调。 */
interface ActionRow {
  key: string;
  testId: string;
  icon: IconName;
  title: string;
  caption: string;
  disabled: boolean;
  reason: string | null;
  onClick: () => void;
}

export interface ItemActionsSectionProps {
  item: ItemDTO;
  canWrite: boolean;
  online: boolean;
  /** 是否处于回收站态。 */
  deleted: boolean;
  /** 打开完整编辑页（照片、规格、模型）。 */
  onEditFull: () => void;
  /** 标记待归位（清空位置）。 */
  onMarkInbox: () => void;
  /** 打开拆分集合 Sheet。 */
  onSplit: () => void;
  /** 已拆分占用的数量上限判断（由页面 `canSplit` 传入）。 */
  canSplitItem: boolean;
  /** 是否已经在待归位（避免重复操作）。 */
  inbox: boolean;
}

/** 渲染单个操作行。 */
function ActionRowView({ row }: { row: ActionRow }) {
  return (
    <button
      type="button"
      className="list-row list-row--tap"
      data-testid={row.testId}
      disabled={row.disabled}
      title={row.reason ?? undefined}
      onClick={row.onClick}
    >
      <span className="list-row__icon" aria-hidden="true">
        <Icon name={row.icon} size={16} strokeWidth={1.9} />
      </span>
      <span className="list-row__body">
        <span className="list-row__title">{row.title}</span>
        <span className="list-row__caption">{row.reason ?? row.caption}</span>
      </span>
      {!row.disabled && (
        <span className="list-row__chevron" aria-hidden="true">
          <Icon name="chevronRight" size={15} strokeWidth={2} />
        </span>
      )}
    </button>
  );
}

/** 物品操作区 + 危险组。 */
export function ItemActionsSection({
  item,
  canWrite,
  online,
  deleted,
  onEditFull,
  onMarkInbox,
  onSplit,
  canSplitItem,
  inbox,
}: ItemActionsSectionProps) {
  const writeReason = !online
    ? "当前离线，联网后才能修改"
    : !canWrite
      ? "你是只读成员，不能修改物品"
      : deleted
        ? "物品在回收站，恢复后才能操作"
        : null;
  const rows: ActionRow[] = [
    {
      key: "edit-page",
      testId: "item-action-edit-page",
      icon: "sliders",
      title: "完整编辑",
      caption: "在编辑页修改照片、规格与模型",
      disabled: writeReason !== null,
      reason: writeReason,
      onClick: onEditFull,
    },
    {
      key: "inbox",
      testId: "item-action-inbox",
      icon: "pin",
      title: inbox ? "已在待归位" : "标记待归位",
      caption: inbox ? "这件物品已经在待归位" : "清空位置，稍后再整理",
      disabled: writeReason !== null || inbox,
      reason: writeReason ?? (inbox ? "已经在待归位，无需重复操作" : null),
      onClick: onMarkInbox,
    },
    {
      key: "split",
      testId: "item-action-split",
      icon: "layers",
      title: "拆分集合",
      caption: `把一组 ${item.quantity} 件拆出单独记录`,
      disabled: writeReason !== null || !canSplitItem,
      reason:
        writeReason ??
        (!canSplitItem ? "库存型或单件物品不能拆分" : null),
      onClick: onSplit,
    },
  ];
  return (
    <>
      <CardSection title="操作" testId="item-actions-section" density="compact" variant="plain">
        <div className="list-group item-actions" data-testid="item-actions">
          {rows.map((row) => (
            <ActionRowView key={row.key} row={row} />
          ))}
        </div>
        {!canWrite && (
          <p className="permission-notice" data-testid="item-permission-notice">
            <Icon name="lock" size={13} strokeWidth={2} />
            你是只读成员，可以收藏但不能编辑、移动或删除物品。
          </p>
        )}
      </CardSection>

    </>
  );
}


export interface ItemDangerSectionProps {
  canWrite: boolean;
  online: boolean;
  deleted: boolean;
  onRequestDelete: () => void;
  onRestore: () => void;
  restoring: boolean;
}

/** 危险操作组：独立卡片表面 + 危险色行；确认层由页面 ConfirmFlow 承担。 */
export function ItemDangerSection({
  canWrite,
  online,
  deleted,
  onRequestDelete,
  onRestore,
  restoring,
}: ItemDangerSectionProps) {
  const writeReason = !online
    ? "当前离线，联网后才能删除"
    : !canWrite
      ? "你是只读成员，不能删除物品"
      : null;
  return (
    <CardSection title="危险操作" testId="item-danger-section" density="compact" variant="plain">
      <div className="list-group item-actions item-action--danger">
          {deleted ? (
            <button
              type="button"
              className="list-row list-row--tap"
              data-testid="item-action-restore"
              disabled={!online || !canWrite || restoring}
              onClick={onRestore}
            >
              <span className="list-row__icon" aria-hidden="true">
                <Icon name="history" size={16} strokeWidth={1.9} />
              </span>
              <span className="list-row__body">
                <span className="list-row__title">{restoring ? "正在恢复…" : "从回收站恢复"}</span>
                <span className="list-row__caption">
                  {!online
                    ? "当前离线，联网后才能恢复"
                    : !canWrite
                      ? "你是只读成员，不能恢复物品"
                      : "恢复到物品列表"}
                </span>
              </span>
            </button>
          ) : (
            <button
              type="button"
              className="list-row list-row--tap"
              data-testid="item-action-delete"
              disabled={writeReason !== null}
              title={writeReason ?? "移入回收站后 30 天内可恢复"}
              onClick={onRequestDelete}
            >
              <span className="list-row__icon" aria-hidden="true">
                <Icon name="trash" size={16} strokeWidth={1.9} />
              </span>
              <span className="list-row__body">
                <span className="list-row__title">移入回收站</span>
                <span className="list-row__caption">
                  {writeReason ?? "删除后 30 天内可恢复"}
                </span>
              </span>
            </button>
          )}
        </div>
    </CardSection>
  );
}
