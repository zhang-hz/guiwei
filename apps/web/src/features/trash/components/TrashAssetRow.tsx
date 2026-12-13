/**
 * 回收站柜子/收纳盒行。
 *
 * 职责：柜子只提供恢复；收纳盒提供恢复与单件彻底删除（输入名称确认）。
 * 约束：柜子彻底删除为 P1 边界，不渲染入口；行点击与勾选由页面注入多选语义。
 */
import type { MouseEvent, ReactNode } from "react";
import type { CabinetDTO, ContainerDTO } from "@guiwei/shared";

import { Icon } from "../../../lib/icons";
import { matchesConfirmWord, type TrashRetention } from "../model";
import { TrashRetentionMeta } from "./TrashRetentionMeta";
import listsStyles from "../../../components/screens/ItemLists.module.css";
import batchStyles from "../../../components/screens/BatchSelection.module.css";
import trashStyles from "../../../components/screens/TrashScreen.module.css";

export type TrashAsset = CabinetDTO | ContainerDTO;

export interface TrashAssetRowProps {
  kind: "cabinet" | "container";
  record: TrashAsset;
  retention: TrashRetention;
  /** 原位置文案（房间名 / 柜体格位）。 */
  original: string;
  selected: boolean;
  disabled: boolean;
  armed: boolean;
  armedInput: string;
  pending: boolean;
  onToggle: (event: MouseEvent<HTMLButtonElement>) => void;
  onRowClick: (event: MouseEvent<HTMLDivElement>) => void;
  onRestore: () => void;
  onArmPurge: () => void;
  onCancelPurge: () => void;
  onPurgeInput: (value: string) => void;
  onConfirmPurge: () => void;
}

export function TrashAssetRow({
  kind,
  record,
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
}: TrashAssetRowProps): ReactNode {
  const name = record.name;
  const testPrefix = kind === "cabinet" ? "trash-cabinet-row" : "trash-container-row";
  return (
    <div
      className={`list-row item-list-row ${batchStyles.itemListRow} ${listsStyles.rowDeleted} ${selected ? "is-selected" : ""}`}
      data-testid={`${testPrefix}-${record.id}`}
      data-item-id={record.id}
      data-selected={selected ? "true" : undefined}
      onClick={onRowClick}
    >
      <button
        type="button"
        role="checkbox"
        aria-checked={selected}
        aria-label={`选择 ${name}`}
        className={`${batchStyles.select} batch-select tap-target ${selected ? "is-selected" : ""}`}
        onClick={onToggle}
        disabled={disabled}
        data-testid={`trash-select-${record.id}`}
      >
        <Icon name="check" size={13} strokeWidth={2.6} />
      </button>
      <span className={`${listsStyles.rowThumb} item-list-row__thumb ${listsStyles.rowThumbFallback} item-list-row__thumb--fallback`} aria-hidden="true">
        <Icon name={kind === "cabinet" ? "box" : "layers"} size={18} strokeWidth={1.8} />
      </span>
      <span className="list-row__body">
        <span className="list-row__title">{name}</span>
        <span className={`${listsStyles.rowMeta} item-list-row__meta`}>{original}</span>
        <TrashRetentionMeta id={record.id} retention={retention} deletedAt={record.deletedAt} />
      </span>
      <span className="item-list-row__actions">
        <button
          type="button"
          className="item-lists-action"
          onClick={onRestore}
          disabled={pending}
          data-testid={kind === "cabinet" ? `trash-cabinet-restore-${record.id}` : `trash-container-restore-${record.id}`}
        >
          恢复
        </button>
        {kind === "container" && !armed && (
          <button
            type="button"
            className={`item-lists-action ${listsStyles.actionDanger}`}
            onClick={onArmPurge}
            disabled={pending}
            data-testid={`trash-container-purge-${record.id}`}
          >
            彻底删除
          </button>
        )}
      </span>
      {kind === "container" && armed && (
        <div className={`${listsStyles.trashConfirmRoot} trash-confirm`} data-testid={`trash-container-purge-confirm-${record.id}`}>
          <p className={listsStyles.trashConfirmText}>
            彻底删除收纳盒「{name}」后不可恢复，关联照片将一并清理。
          </p>
          <label className={trashStyles.batchConfirmLabel} htmlFor={`trash-container-purge-input-${record.id}`}>
            输入「{name}」确认
          </label>
          <input
            id={`trash-container-purge-input-${record.id}`}
            className={`${trashStyles.batchConfirmInput} trash-batch-confirm__input`}
            value={armedInput}
            onChange={(event) => onPurgeInput(event.target.value)}
            placeholder={name}
            autoComplete="off"
            data-testid={`trash-container-purge-input-${record.id}`}
          />
          <div className="trash-confirm__actions">
            <button
              type="button"
              className="btn btn--ghost btn--sm"
              onClick={onCancelPurge}
              data-testid={`trash-container-purge-cancel-${record.id}`}
            >
              取消
            </button>
            <button
              type="button"
              className={`btn ${listsStyles.dangerBtn} btn--sm`}
              onClick={onConfirmPurge}
              disabled={!matchesConfirmWord(armedInput, name) || pending}
              data-testid={`trash-container-purge-confirm-button-${record.id}`}
            >
              {pending ? "正在删除…" : "确认彻底删除"}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
