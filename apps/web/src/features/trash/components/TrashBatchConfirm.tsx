/**
 * 回收站批量彻底删除的二次确认。
 *
 * 职责：说明不可恢复与照片清理范围，要求输入确认词「删除」后才允许提交。
 * 约束：输入不匹配时确认按钮禁用；确认词固定为「删除」（批量口径，单件使用记录名称）。
 */
import type { ReactNode } from "react";

import { matchesConfirmWord, purgeConfirmWord } from "../model";
import trashStyles from "../../../components/screens/TrashScreen.module.css";
import listsStyles from "../../../components/screens/ItemLists.module.css";

export function TrashBatchConfirm({
  count,
  input,
  onInput,
  onConfirm,
  onCancel,
  pending,
}: {
  count: number;
  input: string;
  onInput: (value: string) => void;
  onConfirm: () => void;
  onCancel: () => void;
  pending: boolean;
}): ReactNode {
  const word = purgeConfirmWord("", true);
  const matched = matchesConfirmWord(input, word);
  return (
    <section className={`${trashStyles.batchConfirmRoot} trash-batch-confirm`} role="alertdialog" aria-label="确认批量彻底删除" data-testid="trash-batch-purge-confirm">
      <p className={trashStyles.batchConfirmText}>
        将彻底删除选中的 {count} 项，删除后无法恢复，关联照片将一并清理。
      </p>
      <label className={trashStyles.batchConfirmLabel} htmlFor="trash-batch-purge-input">
        输入「{word}」确认
      </label>
      <input
        id="trash-batch-purge-input"
        className={`${trashStyles.batchConfirmInput} trash-batch-confirm__input`}
        value={input}
        onChange={(event) => onInput(event.target.value)}
        placeholder={word}
        autoComplete="off"
        data-testid="trash-batch-purge-input"
      />
      <div className="trash-batch-confirm__actions">
        <button
          type="button"
          className="btn btn--ghost btn--sm"
          onClick={onCancel}
          data-testid="trash-batch-purge-cancel"
        >
          取消
        </button>
        <button
          type="button"
          className={`btn ${listsStyles.dangerBtn} btn--sm`}
          onClick={onConfirm}
          disabled={!matched || pending}
          data-testid="trash-batch-purge-confirm-button"
        >
          {pending ? "正在删除…" : "确认彻底删除"}
        </button>
      </div>
    </section>
  );
}
