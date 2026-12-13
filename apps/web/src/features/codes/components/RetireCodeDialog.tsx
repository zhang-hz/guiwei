/**
 * RetireCodeDialog：停用标签并换新码（危险确认 + 原因选择）。
 *
 * 语义：停用立即生效、旧标签失效（请取下销毁）、实体得到全新编码；不可撤销。
 * 实现为 UI 组合动作（退役 → 补发 → 打开新标签预览），任一步失败就地重试。
 */
import { useState } from "react";

import type { LabelEntityType } from "@guiwei/shared";

import { ConfirmDialog } from "../../../components/layout/ConfirmDialog";
import { describeLabelError } from "../model";
import { useRetireAndIssueMutation, type RetireAndIssueResult } from "../mutations";
import styles from "./codes.module.css";

/** 停用原因（API 仅接受三种）。 */
type RetireReason = "label_lost" | "label_damaged" | "manual";

const REASON_OPTIONS: ReadonlyArray<{ value: RetireReason; label: string }> = [
  { value: "label_lost", label: "标签丢失了" },
  { value: "label_damaged", label: "标签损坏、扫不出来" },
  { value: "manual", label: "想换一张新标签" },
];

export interface RetireCodeDialogProps {
  open: boolean;
  onClose: () => void;
  codeId: string;
  entityType: LabelEntityType;
  entityId: string;
  entityName: string;
  /** 换码成功回调（打开新标签预览、刷新实体行）。 */
  onDone: (result: RetireAndIssueResult) => void;
}

/** 渲染停用换码确认层。 */
export function RetireCodeDialog({
  open,
  onClose,
  codeId,
  entityType,
  entityId,
  entityName,
  onDone,
}: RetireCodeDialogProps) {
  const [reason, setReason] = useState<RetireReason>("label_lost");
  const retire = useRetireAndIssueMutation(codeId, { entityType, entityId });
  const error = retire.error ? describeLabelError(retire.error) : null;

  const confirm = async () => {
    const result = await retire.mutateAsync({ reason });
    onDone(result);
    onClose();
  };

  return (
    <ConfirmDialog
      open={open}
      title={`停用「${entityName}」的标签并换新码？`}
      description={
        <div className={styles.retireBody}>
          <p>旧标签会立即失效，请取下销毁；{entityName}会得到全新编码；不能撤销。</p>
          <fieldset className={styles.reasonGroup}>
            <legend>停用原因</legend>
            {REASON_OPTIONS.map((option) => (
              <label key={option.value} className={styles.reasonOption}>
                <input
                  type="radio"
                  name="retire-reason"
                  value={option.value}
                  checked={reason === option.value}
                  onChange={() => setReason(option.value)}
                  data-testid={`retire-reason-${option.value}`}
                />
                <span>{option.label}</span>
              </label>
            ))}
          </fieldset>
        </div>
      }
      confirmLabel="停用并换新码"
      tone="danger"
      pending={retire.isPending}
      error={error ? `${error.title}${error.description ? ` ${error.description}` : ""}` : undefined}
      onConfirm={confirm}
      onCancel={onClose}
      testId="retire-code"
    />
  );
}
