/**
 * 回收站物品行。
 *
 * 职责：物品缩略图/分类/数量、原位置与保留期、恢复与单件彻底删除确认。
 * 约束：单件彻底删除要求输入物品名称后才可提交；行点击与勾选由页面注入多选语义。
 */
import type { MouseEvent, ReactNode } from "react";
import type { ItemSummaryDTO } from "@guiwei/shared";

import { Icon } from "../../../lib/icons";
import { itemQuantityText, purgeWarning } from "../../item/model";
import { matchesConfirmWord, purgeConfirmWord, type TrashRetention } from "../model";
import { TrashRetentionMeta } from "./TrashRetentionMeta";
import listsStyles from "../../../components/screens/ItemLists.module.css";
import batchStyles from "../../../components/screens/BatchSelection.module.css";
import trashStyles from "../../../components/screens/TrashScreen.module.css";

export interface TrashItemRowProps {
  item: ItemSummaryDTO;
  retention: TrashRetention;
  /** 原位置文案（位置树解析或「原位置已不存在」）。 */
  original: string;
  selected: boolean;
  /** 写权限（当前页面仅管理角色，保留字段供禁用态复用）。 */
  disabled: boolean;
  /** 是否展开单件彻底删除确认。 */
  armed: boolean;
  /** 确认词输入。 */
  armedInput: string;
  /** 恢复/删除请求进行中。 */
  pending: boolean;
  onToggle: (event: MouseEvent<HTMLButtonElement>) => void;
  onRowClick: (event: MouseEvent<HTMLDivElement>) => void;
  onRestore: () => void;
  onArmPurge: () => void;
  onCancelPurge: () => void;
  onPurgeInput: (value: string) => void;
  onConfirmPurge: () => void;
}

export function TrashItemRow({
  item,
  retention,
  original,
  selected,
  disabled,
  armed,
  armedInput,
  pending,
  onToggle,
  onRowClick,
  onRestore,
  onArmPurge,
  onCancelPurge,
  onPurgeInput,
  onConfirmPurge,
}: TrashItemRowProps): ReactNode {
  const confirmWord = purgeConfirmWord(item.name, false);
  return (
    <div
      className={`list-row item-list-row ${batchStyles.itemListRow} ${listsStyles.rowDeleted} ${selected ? "is-selected" : ""}`}
      data-testid={`trash-row-${item.id}`}
      data-item-id={item.id}
      data-selected={selected ? "true" : undefined}
      onClick={onRowClick}
    >
      <button
        type="button"
        role="checkbox"
        aria-checked={selected}
        aria-label={`选择 ${item.name}`}
        className={`${batchStyles.select} batch-select tap-target ${selected ? "is-selected" : ""}`}
        onClick={onToggle}
        disabled={disabled}
        data-testid={`trash-select-${item.id}`}
      >
        <Icon name="check" size={13} strokeWidth={2.6} />
      </button>
      {item.photos[0]?.thumbUrl ? (
        <img className={`${listsStyles.rowThumb} item-list-row__thumb`} src={item.photos[0].thumbUrl} alt="" loading="lazy" />
      ) : (
        <span className={`${listsStyles.rowThumb} item-list-row__thumb ${listsStyles.rowThumbFallback} item-list-row__thumb--fallback`} aria-hidden="true">
          <Icon name="trash" size={18} strokeWidth={1.8} />
        </span>
      )}
      <span className="list-row__body">
        <span className="list-row__title" title={item.name}>
          {item.name}
        </span>
        <span
          className="list-row__caption"
          title={`${item.categoryPath ?? "未分类"} · ${itemQuantityText(item)}`}
        >
          {item.categoryPath ?? "未分类"} · {itemQuantityText(item)}
        </span>
        <span className={`${listsStyles.rowMeta} item-list-row__meta`}>
          {original} · {item.deletedBy ? `删除者 ${item.deletedBy.displayName}` : "删除者未知"}
        </span>
        <TrashRetentionMeta id={item.id} retention={retention} deletedAt={item.deletedAt} />
      </span>
      <span className="item-list-row__actions">
        <button
          type="button"
          className="item-lists-action"
          onClick={onRestore}
          disabled={pending}
          data-testid={`trash-restore-${item.id}`}
        >
          恢复
        </button>
        {!armed && (
          <button
            type="button"
            className={`item-lists-action ${listsStyles.actionDanger}`}
            onClick={onArmPurge}
            disabled={pending}
            data-testid={`trash-purge-${item.id}`}
          >
            彻底删除
          </button>
        )}
      </span>
      {armed && (
        <div className={`${listsStyles.trashConfirmRoot} trash-confirm`} data-testid={`trash-purge-confirm-${item.id}`}>
          <p className={listsStyles.trashConfirmText}>{purgeWarning(item)}</p>
          <label className={trashStyles.batchConfirmLabel} htmlFor={`trash-purge-input-${item.id}`}>
            输入「{confirmWord}」确认
          </label>
          <input
            id={`trash-purge-input-${item.id}`}
            className={`${trashStyles.batchConfirmInput} trash-batch-confirm__input`}
            value={armedInput}
            onChange={(event) => onPurgeInput(event.target.value)}
            placeholder={confirmWord}
            autoComplete="off"
            data-testid={`trash-purge-input-${item.id}`}
          />
          <div className="trash-confirm__actions">
            <button
              type="button"
              className="btn btn--ghost btn--sm"
              onClick={onCancelPurge}
              data-testid={`trash-purge-cancel-${item.id}`}
            >
              取消
            </button>
            <button
              type="button"
              className={`btn ${listsStyles.dangerBtn} btn--sm`}
              onClick={onConfirmPurge}
              disabled={!matchesConfirmWord(armedInput, confirmWord) || pending}
              data-testid={`trash-purge-confirm-button-${item.id}`}
            >
              {pending ? "正在删除…" : "确认彻底删除"}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
